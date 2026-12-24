import fs from 'node:fs';
import path from 'node:path';
import type { CliCommand, CliCtx } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { askLine, watch } from '../cli-terminal.js';
import { COPY, DIRTY, NOT_REPO, specFromLines } from '../parallel-plain.js';

const SHOWN = 20;
const NO_COMMIT = 'This git project has no saved version yet. Save once in git, then run this again.';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The run as `GET /api/parallel` lists it: what the end of the command needs. */
interface RunView {
  id: string; phase?: string; ended: boolean;
  tasks: Array<{ name: string; sessionId: string }>;
  job?: { words?: string; merged: string[]; notMerged: Array<{ name: string; why: string }>; capped?: Record<string, string> };
}
const runOf = async (host: Host, id: string) => (await host.call<{ runs: RunView[] }>('GET', '/api/parallel')).json.runs?.find((r) => r.id === id);

/** The words of a run with the fence on: each line is true in the code that runs (the app form says the same). */
const wordsFor = (check: string | undefined, install: string | undefined): string[] => [
  check === undefined
    ? `${COPY} No check was found, so when the tasks are done, press Merge to bring their changes back.`
    : `${COPY} When a task finishes and your check (${check}) passes, its changes are kept. When all are done, Reins puts them back into your project, or asks you to press Merge.`,
  ...(install ? [`Each copy first runs ${install} to get what your check needs.`] : []),
  'Tasks may read and edit files in their own copy and run tests, lint and type checks. Anything else is refused, and the task carries on without it.',
];

/** Presses Merge. True when it was refused for good (the words are printed); a landing that is not done yet is not a refusal. */
async function press(host: Host, c: CliCtx, id: string): Promise<boolean> {
  const m = await host.call<{ error?: string }>('POST', `/api/parallel/${id}/merge`, {});
  if (m.status === 200 || m.json?.error?.includes('not landed yet')) return false;
  c.err(m.json?.error ?? 'Reins could not merge.');
  return true;
}

/**
 * Follows the run itself, not its chats: a fix turn restarts a task that went idle, so the chats going idle is not the end. The end is the run's phase:
 * done, failed, or still `running` with every task ended (twice in a row: the fix turn or the landing starts a moment after the idle row) = it waits for Merge.
 */
async function follow(host: Host, c: CliCtx, id: string, merging: boolean, signal: AbortSignal, stopped: () => boolean): Promise<number> {
  let still = 0;
  const told = new Set<string>();
  while (!signal.aborted) {
    await sleep(1000);
    const run = await runOf(host, id);
    if (!run) { c.err('The run is gone.'); return 1; }
    // No chat started this run: the note a chat would get is printed here, once per copy.
    for (const [task, note] of Object.entries(run.job?.capped ?? {})) if (!told.has(task + note)) { told.add(task + note); c.out(note); }
    const words = run.job?.words ? `\n${run.job.words}` : '';
    if (run.phase === 'done') {
      c.out(`Done.${run.job?.merged.length ? ` Merged: ${run.job.merged.join(', ')}.` : ''}${run.job?.notMerged.length ? ` Not merged: ${run.job.notMerged.map((x) => `${x.name} (${x.why})`).join(', ')}.` : ''}`);
      // a task that changed nothing is fine, and so is a run the person stopped here; one that failed, or did not land, is not a success
      return !stopped() && run.job?.notMerged.some((x) => x.why !== 'no changes') ? 1 : 0;
    }
    if (run.phase === 'failed' || run.phase === 'interrupted') { c.out(`The run ${run.phase}.${words}`); return 1; }
    still = run.phase === 'running' && run.ended && run.tasks.length > 0 ? still + 1 : 0;
    if (still < 2) continue;
    if (merging) {
      // a merge asked for a moment too early ("a finished task has not landed yet"): press it again
      still = 0;
      const failed = await press(host, c, id);
      if (failed) return 1;
      continue;
    }
    const answer = await askLine(c, 'Merge now? [y / n]');
    if (answer === null) { c.out(`Press Merge in the app, or run reins parallel again with --merge ${id}.`); return 0; }
    if (answer.toLowerCase() !== 'y') { c.out(`Not merged. To merge later: reins parallel --merge ${id}`); return 0; }
    merging = true;
    still = 0;
    if (await press(host, c, id)) return 1;
  }
  return 130;
}

/** Ctrl-C: the process's SIGINT unless the caller passes its own (tests). */
const interrupts = (c: CliCtx) => c.io.onInterrupt ?? ((h: () => void) => { process.on('SIGINT', h); return () => { process.off('SIGINT', h); }; });
const STOPPING = 'Stopping the tasks. Press Ctrl-C again to leave; they still stop.';

/**
 * Waits for the run's setup, then follows it to its end, with Ctrl-C armed from the start: the first press stops the run, the second leaves (130; the tasks still stop).
 * merging merges with no question. since prints every task's rows from that time on (a fix turn restarts a task that went idle, so they keep printing until the run ends).
 */
export async function followRun(host: Host, c: CliCtx, id: string, o: { merging?: boolean; since?: number; interrupts?: (h: () => void) => () => void } = {}): Promise<number> {
  const over = new AbortController();
  let presses = 0;
  let leave: (code: number) => void = () => {};
  const gone = new Promise<number>((resolve) => { leave = resolve; });
  const off = (o.interrupts ?? interrupts(c))(() => {
    if (++presses > 1) { leave(130); return; }
    void host.call('POST', `/api/parallel/${id}/stop`, {}).catch(() => undefined);
    c.out(STOPPING);
  });
  let printing: Promise<void> = Promise.resolve();
  const going = async (): Promise<number> => {
    // the sessions are made by the setup job: wait for them (or for its failure)
    let run = await runOf(host, id);
    while (run && run.tasks.length === 0 && run.phase !== 'failed' && !over.signal.aborted) { await sleep(250); run = await runOf(host, id); }
    if (run && run.tasks.length === 0 && run.phase === 'failed') { c.err(run.job?.words || 'The run could not be set up.'); return 1; }
    if (run && o.since !== undefined) {
      const names = new Map(run.tasks.map((t) => [t.sessionId, t.name]));
      printing = (async () => {
        for (let from = o.since!; !over.signal.aborted; from = Date.now()) {
          const w = await watch(host, c, [...names.keys()], { since: from, label: (sid) => `[${names.get(sid)}] `, signal: over.signal });
          if (w.last === 'lost') return;   // the next look at the run says so
        }
      })();
    }
    return follow(host, c, id, o.merging === true, over.signal, () => presses > 0);
  };
  try {
    return await Promise.race([going(), gone]);
  } finally {
    over.abort();
    off();
    await printing;
  }
}

export const command: CliCommand = {
  name: 'parallel',
  usage: [
    '  reins parallel <tasks.txt>       (one task per line, each in its own copy of this git project)',
    '    --cap <usd>  the dollar limit of all tasks together (default: no limit)',
    '  reins parallel --merge <run id>  (merge a run that waited for you)',
    '  reins parallel --rerun <run id> <task>  (run one task that did not land again; a task number or name)',
    '    --hint <text>  tell the task what to do differently',
  ],
  order: 20,
  booleans: ['yes'],
  values: ['cap', 'merge', 'rerun', 'hint'],
  async run(c) {
    const cap = c.flags.cap === undefined ? undefined : Number(c.flags.cap);   // no flag: no cap; '' (no value) is 0
    if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) {
      c.err('--cap needs a dollar amount over 0, like --cap 5.');
      return 1;
    }
    const mergeId = c.flags.merge;
    const rerunId = c.flags.rerun;
    if (rerunId !== undefined) {
      if (rerunId === true || !rerunId || !c.pos[0]) { c.err('Give the run id and the task, like --rerun 1a2b3c4d5e6f 2 (a task number or name).'); return 1; }
      const host = await connect(c, { start: true });
      if (host === 'none' || host === 'dead') return 1;
      try {
        const since = Date.now();
        const r = await host.call<{ error?: string }>('POST', `/api/parallel/${rerunId}/rerun`, { task: c.pos.join(' '), ...(typeof c.flags.hint === 'string' && c.flags.hint ? { hint: c.flags.hint } : {}) });
        if (r.status !== 200) { c.err(r.json?.error ?? 'Reins could not run that task again.'); return 1; }
        c.out('Running the task again.');
        const code = await followRun(host, c, rerunId, { since });
        await host.release();
        return code;
      } finally {
        await host.close();
      }
    }
    if (mergeId === undefined && !c.pos[0]) return c.usage();
    if (mergeId !== undefined && (mergeId === true || !mergeId)) {
      c.err('Give the run id after --merge, like --merge 1a2b3c4d5e6f.');
      return 1;
    }
    let text = '';
    if (mergeId === undefined) {
      try { text = fs.readFileSync(path.resolve(c.cwd, c.pos[0]!), 'utf8'); } catch { c.err(`Cannot read ${c.pos[0]}.`); return 1; }
      if (!text.split('\n').some((l) => l.trim())) { c.err(`${c.pos[0]} has no tasks.`); return 1; }
    }
    const host = await connect(c, { start: true });
    if (host === 'none' || host === 'dead') return 1;
    try {
      if (typeof mergeId === 'string') {
        if (await press(host, c, mergeId)) return 1;
        c.out('Merging.');
        const code = await followRun(host, c, mergeId, { merging: true });
        await host.release();
        return code;
      }
      // The first preview names the check and the install command the run will use; the second spec carries them.
      let check: string | undefined;
      let install: string | undefined;
      for (let tried = 0; ; tried++) {
        const p = await host.call<{ notRepo?: true; noCommit?: true; error?: string; check?: string; install?: string; dirty?: string[] }>('POST', '/api/parallel/preview', { cwd: c.cwd, spec: specFromLines(text, { ...(cap !== undefined ? { capUsd: cap } : {}), fence: true }) });
        if (p.status !== 200) { c.err(p.json?.error ?? 'Reins could not read that.'); return 1; }
        if (p.json.notRepo) { c.err(NOT_REPO); return 1; }
        if (p.json.noCommit) { c.err(NO_COMMIT); return 1; }
        check = p.json.check;
        install = p.json.install;
        const dirty = p.json.dirty ?? [];
        if (dirty.length === 0) break;
        c.out(DIRTY);
        for (const f of dirty.slice(0, SHOWN)) c.out(`  ${f}`);
        if (dirty.length > SHOWN) c.out(`and ${dirty.length - SHOWN} more`);
        const answer = tried === 0 ? await askLine(c, 'Save them in git now? [y / n]') : null;
        if (answer?.toLowerCase() !== 'y') return 1;
        const saved = await host.call<{ error?: string }>('POST', '/api/parallel/save', { cwd: c.cwd, files: dirty });
        if (saved.status !== 200) { c.err(saved.json?.error ?? 'Reins could not save them.'); return 1; }
      }
      const spec = specFromLines(text, { ...(check !== undefined ? { check } : {}), ...(install !== undefined ? { install } : {}), ...(cap !== undefined ? { capUsd: cap } : {}), fence: true });
      for (const w of wordsFor(check, install)) c.out(w);
      const since = Date.now();
      const started = await host.call<{ id: string; error?: string }>('POST', '/api/parallel/start', { cwd: c.cwd, spec });
      if (started.status !== 200) { c.err(started.json?.error ?? 'Reins could not start the run.'); return 1; }
      const id = started.json.id;
      const code = await followRun(host, c, id, { since });
      await host.release();
      return code;
    } finally {
      await host.close();
    }
  },
};
