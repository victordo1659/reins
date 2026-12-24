import fs from 'node:fs';
import path from 'node:path';
import type { CliCommand, CliCtx } from '../cli-command.js';
import { connect, LOST } from '../cli-host.js';
import { steerFrom, watch } from '../cli-terminal.js';
import { resolveSlash, type Palette } from '../palette.js';
import { followRun } from './parallel.js';

const YES_WORDS = '--yes: Reins says yes to reading and editing files in this folder and to a short list of check commands (npx vitest run, node --test, npx eslint, npm run lint, npm run typecheck, git status, diff and log). Anything else is refused and the AI carries on without it.';
const SAVING = 'Stopping. Reins is saving the undo point first.';
const REVIEWING = 'Reviewing for skills and memory. Ctrl-C to skip.';
const NO_POINT ='The last job may have no undo point.';

/** Ctrl-C: the process's SIGINT unless the caller passes its own (tests). */
const interrupts = (c: CliCtx) => c.io.onInterrupt ?? ((h: () => void) => { process.on('SIGINT', h); return () => { process.off('SIGINT', h); }; });

export const command: CliCommand = {
  name: 'ask',
  usage: [
    '  reins "<prompt>"                 (one job in this folder, in the terminal; reins ask "<prompt>" does the same)',
    '    --yes        say yes to file edits here and to a short list of check commands; refuse the rest',
    '    --cap <usd>  this chat\'s dollar limit (default: Settings > Limits)',
    '    --file <path>  attach a file (an image, a PDF, any file); repeat it for more',
    '    --engine <id>  the provider for this chat (default: the one in Settings)',
    '    --model <id>   the model for this chat (default: the last one used here)',
    '    --effort <level>  the reasoning level for this chat',
    '    --prompt-file <path>  read the prompt from a file instead of the command line',
    '    --goal [text]  a goal the AI works toward until a judge says done (no text: the prompt is the goal)',
    '    --auto     turns auto-approve on for every chat until you turn it off (not with --yes)',
    '    --no-review  skip the review for skills and memory after the answer',
    '    --            ends the flags: reins ask -- "-y hello" sends "-y hello"',
  ],
  order: 10,
  booleans: ['yes', 'auto', 'no-review'],
  values: ['cap', 'engine', 'model', 'effort', 'prompt-file', 'goal'],
  lists: ['file'],
  async run(c) {
    // `--goal "<text>" "<prompt>"` sets the goal; `--goal` alone (last, or the only words are its value) makes the prompt the goal
    const goalFlag = typeof c.flags.goal === 'string' ? c.flags.goal.trim() : undefined;
    // `--prompt-file <path>`: the words come from a file, so they are not in this process's command line (a `pkill -f` by the AI would find them there).
    const promptFile = typeof c.flags['prompt-file'] === 'string' ? c.flags['prompt-file'] : undefined;
    let fromFile = '';
    if (promptFile !== undefined) {
      if (c.pos.length) {
        c.err('--prompt-file and words on the command line cannot go together. Pick one.');
        return 1;
      }
      try { fromFile = fs.readFileSync(path.resolve(c.cwd, promptFile), 'utf8').trim(); } catch {
        c.err(`--prompt-file ${promptFile}: Reins cannot read that file.`);
        return 1;
      }
    }
    const prompt = c.pos.join(' ').trim() || fromFile || goalFlag || '';
    if (!prompt) return c.usage();
    const goal = goalFlag === undefined ? undefined : goalFlag || prompt;
    // Every file is read before anything starts: a missing one stops the job here.
    const attach: Array<{ name: string; bytes: Buffer }> = [];
    for (const f of c.lists?.file ?? []) {
      const file = path.resolve(c.cwd, f);
      try { attach.push({ name: path.basename(file), bytes: fs.readFileSync(file) }); } catch {
        c.err(`--file ${f}: Reins cannot read that file.`);
        return 1;
      }
    }
    const cap = c.flags.cap === undefined ? undefined : Number(c.flags.cap);   // '' (no value) is 0
    if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) {
      c.err('--cap needs a dollar amount over 0, like --cap 5.');
      return 1;
    }
    if (c.flags.auto === true && c.flags.yes === true) {
      c.err('--auto and --yes cannot go together: --auto lets every tool run, --yes keeps to a short list. Pick one.');
      return 1;
    }
    const named: Record<string, string> = {};
    const { engine, model, effort } = c.flags;
    for (const [k, v] of Object.entries({ engine, model, effort })) {
      if (v === undefined) continue;
      if (typeof v !== 'string' || !v.trim()) {
        c.err(`--${k} needs a value.`);
        return 1;
      }
      named[k] = v.trim();
    }
    if (c.flags.auto === true) c.err('--auto: auto-approve is now on for every chat until you turn it off.');
    c.out(`Reins: working in ${c.cwd}`);
    const host = await connect(c, { start: true });
    if (host === 'none' || host === 'dead') return 1;

    // Ctrl-C, counted per phase: while the job runs (and while it asks), then while an own host waits to close.
    let phase: 'job' | 'bg' | 'review' | 'release' = 'job';
    let bgLive = async () => {};   // stops the chat's live background items
    let presses = 0;
    let stopAsked = false;
    let sid = '';
    let leave: (code: number) => void = () => {};
    const gone = new Promise<number>((resolve) => { leave = resolve; });
    let code = 0;
    const onKey = () => {
      presses++;
      if (phase === 'bg') { stopAsked = true; void bgLive().catch(() => undefined).then(() => leave(130)); return; }   // the items stop first, so none of them wakes the chat
      if (phase === 'review') { leave(code); return; }   // the review is skipped: the answer is already given
      if (phase === 'release') {
        if (presses === 1) { c.out(SAVING); void host.close().then(() => leave(code)); } else { c.out(NO_POINT); process.exit(130); }
        return;
      }
      stopAsked = true;
      if (presses === 1) {
        // the second Ctrl-C may close the server under this request: its failure is not news
        if (sid) void host.call('POST', `/api/sessions/${sid}/card`, { kind: 'stop', text: '' }).catch(() => undefined);
        c.out(host.own ? 'Stopping the job. Press Ctrl-C again to close Reins.' : 'Stopping the job. Press Ctrl-C again to leave; the job still stops and keeps its undo point.');
      } else if (presses === 2) {
        if (host.own) { c.out(SAVING); void host.close().then(() => leave(130)); } else void host.close().then(() => leave(130));
      } else if (host.own) {
        c.out(NO_POINT);
        process.exit(130);
      }
    };
    let off = interrupts(c)(onKey);
    const ended = new AbortController();
    try {
      // `/help` is read from the palette and printed here: no chat is made for it.
      if (prompt.startsWith('/') && !c.argv.includes('--')) {
        const pal = await host.call<Palette>('GET', `/api/palette?cwd=${encodeURIComponent(c.cwd)}`);
        const slash = pal.status === 200 ? resolveSlash(prompt, pal.json.items) : undefined;
        if (slash && 'item' in slash && slash.item.open === 'help') {
          for (const i of pal.json.items) c.out(`${i.chip === 'tags' ? '#' : '/'}${i.name}  ${i.line}  [${i.category}]`);
          for (const s of pal.json.shadowed) c.out(`${s.name}  [${s.category}]  hidden by the ${s.by} of the same name`);
          for (const q of pal.json.problems) c.out(`${q.mod ? `${q.mod}: ` : ''}${q.name}  ${q.problem}`);
          return 0;
        }
      }
      const media: Array<{ sha: string; name: string }> = [];
      for (const a of attach) {
        const up = await host.call<{ sha?: string; error?: string }>('POST', '/api/media', a.bytes, { 'x-name': encodeURIComponent(a.name) });
        if (up.status !== 200 || !up.json?.sha) {
          c.err(up.json?.error ?? `Reins could not take ${a.name}.`);
          return 1;
        }
        media.push({ sha: up.json.sha, name: a.name });
      }
      const made = await host.call<{ id: string; error?: string }>('POST', '/api/sessions', { cwd: c.cwd, sameAsLast: true, title: prompt.slice(0, 60), ...named, ...(named.model || named.effort ? { strict: true } : {}), ...(c.flags.auto === true ? { autoApprove: true } : {}) });
      if (made.status !== 200) {
        c.err(made.json?.error ?? 'Reins could not start a chat here.');
        return 1;
      }
      sid = made.json.id;
      await host.call('POST', `/api/sessions/${sid}/review`, c.flags['no-review'] === true ? { off: true } : { hold: true });   // ask starts the review itself, below
      if (cap !== undefined || c.flags.yes === true) {
        const set = await host.call<{ error?: string }>('POST', `/api/sessions/${sid}/settings`, { ...(cap !== undefined ? { capUsd: cap } : {}), ...(c.flags.yes === true ? { approve: 'fence' } : {}) });
        if (set.status !== 200) {
          c.err(set.json?.error ?? 'Reins could not set that.');
          return 1;
        }
        if (c.flags.yes === true) c.out(YES_WORDS);
      }
      if (goal !== undefined) {
        const g = await host.call<{ error?: string }>('POST', `/api/sessions/${sid}/goal`, { text: goal, send: false });   // send false: the prompt below is the one turn
        if (g.status !== 200) {
          c.err(g.json?.error ?? 'Reins could not set the goal.');
          return 1;
        }
      }
      const since = Date.now();
      const watching = watch(host, c, [sid], { since, signal: ended.signal });
      const sent = await host.call<{ error?: string }>('POST', `/api/sessions/${sid}/message`, { text: prompt, ...(media.length ? { media } : {}) });
      if (sent.status !== 200) {
        c.err(sent.json?.error ?? 'Reins could not send that.');
        return 1;
      }
      // A line typed while the AI works is a steer, the same card the app sends. Ctrl-C (above) stops it.
      const stopSteer = steerFrom(c, (text) => {
        if (phase !== 'job' || stopAsked) return;
        void host.call<{ error?: string }>('POST', `/api/sessions/${sid}/card`, { kind: 'steer', text })
          .then((r) => c.out(r.status === 200 ? 'Sent.' : r.json?.error ?? 'Reins could not send that.'), () => undefined);
      });
      ended.signal.addEventListener('abort', stopSteer, { once: true });
      const result = await Promise.race([watching, gone]);
      if (typeof result === 'number') return result;
      if (result.last === 'lost') throw new Error(LOST);
      code = stopAsked ? 130 : result.last === 'turn_ended' ? 0 : 1;
      // A run the agent started (a note row with its id): follow it to its end before release. Its own Ctrl-C replaces this one's, so one press stops the run and nothing else fires.
      const run = result.runs.at(-1);
      if (run && !stopAsked) {
        off();
        const state = await host.call<{ autoApprove?: boolean }>('GET', '/api/state');
        const merging = state.json.autoApprove === true;   // no question under auto-approve
        code = (await followRun(host, c, run, { merging, since, interrupts: interrupts(c) })) || code;
        off = interrupts(c)(onKey);
      }
      // W33 D3: background items that live (or a wake that is on its way) keep the chat going: print each wake turn's answer until none is left. A dev server never ends: Ctrl-C.
      if (!stopAsked) {
        type Bg = { items: Array<{ id: string; state: string }>; waking?: boolean };
        const look = async () => {
          const r = await host.call<Bg>('GET', `/api/background?session=${sid}`);
          const live = r.status === 200 ? r.json.items.filter((i) => i.state === 'running') : [];
          return { live, more: live.length > 0 || (r.status === 200 && r.json.waking === true) };
        };
        let told = false;
        for (;;) {
          // The next watch starts before the look, so a wake turn that begins in between is not missed.
          const stop = new AbortController();
          const turn = watch(host, c, [sid], { since: Date.now(), signal: stop.signal });
          const now = await look();
          if (!now.more) { stop.abort(); await turn; break; }
          if (!told) { told = true; c.out(`Waiting for ${now.live.length} background job(s). Press Ctrl-C to stop them and exit.`); }
          phase = 'bg';
          bgLive = async () => { for (const i of (await look()).live) await host.call('POST', `/api/background/${i.id}/stop`, {}); };
          let done: Awaited<typeof turn> | number | undefined;
          while (done === undefined) {
            done = await Promise.race([turn, gone, new Promise<undefined>((r) => setTimeout(() => r(undefined), 1000))]);
            if (done === undefined && !(await look()).more) { stop.abort(); await turn; break; }
          }
          if (typeof done === 'number') return done;
          if (done === undefined) break;
          if (done.last === 'lost') throw new Error(LOST);
        }
        phase = 'job';
      }
      // The review of the chat for skills and memory (started by the server when due): the answer is printed, so wait for it here before the exit.
      if (!stopAsked && c.flags['no-review'] !== true) {
        phase = 'review';
        presses = 0;
        const due = await host.call<{ running?: boolean }>('POST', `/api/sessions/${sid}/review`, {});
        if (due.json?.running) {
          c.out(REVIEWING);
          const waited = await Promise.race([host.call('POST', `/api/sessions/${sid}/review`, { wait: true }), gone]);
          if (typeof waited === 'number') return waited;
        }
      }
      phase = 'release';
      presses = 0;
      return await Promise.race([host.release().then(() => code), gone]);
    } finally {
      ended.abort();
      off();
      await host.close();
    }
  },
};
