// What the CLI shows and asks: the rows of the chats it started, in plain words, and the answers a person types (or, with no terminal, the ones Reins gives).
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import type { CliCtx } from './cli-command.js';
import type { Host } from './cli-host.js';
import type { Question } from './drive.js';
import { spentOf } from './parallel.js';
import type { LogRow } from './store.js';

/** Lines a person typed ahead: one read takes one line, the rest wait for the next question. */
const spare = new WeakMap<Readable, string[]>();
/** Streams that `steerFrom` reads, and how many questions are waiting on each: a line typed during a question is its answer, not a steer. */
const steering = new WeakSet<Readable>();
const waiting = new WeakMap<Readable, number>();
const wait = (s: Readable, by: 1 | -1) => waiting.set(s, (waiting.get(s) ?? 0) + by);

/**
 * With a terminal: every line typed while no question is open goes to `send` (a steer). No terminal: stdin is never read. Returns the stop.
 * Lines typed ahead during a question are kept for the next question (`askLine`), not sent.
 */
export function steerFrom(c: CliCtx, send: (line: string) => void): () => void {
  if (!c.io.tty) return () => {};
  const s = c.io.stdin;
  steering.add(s);
  const born = Date.now();
  const rl = readline.createInterface({ input: s, terminal: false });
  rl.on('line', (line) => {
    const text = line.trim();
    if (!text || waiting.get(s)) return;
    // Text already waiting when the job starts (a pipe, or answers typed ahead) is for the questions, not a steer.
    if (Date.now() - born < 100) { (spare.get(s) ?? spare.set(s, []).get(s)!).push(text); return; }
    send(text);
  });
  return () => { steering.delete(s); rl.close(); };
}

/**
 * Prints `prompt`, then one line from stdin. Only with a terminal: with none it returns null and stdin is never read (a pipe or CI has no one to ask).
 * `terminal: false`, as `reins run` does, so Ctrl-C is the process's SIGINT. A `signal` that aborts cancels the wait (null).
 */
export function askLine(c: CliCtx, prompt: string, signal?: AbortSignal): Promise<string | null> {
  c.out(prompt);
  if (!c.io.tty || signal?.aborted) return Promise.resolve(null);
  const typed = spare.get(c.io.stdin) ?? [];
  spare.set(c.io.stdin, typed);
  const first = typed.shift();
  if (first !== undefined) return Promise.resolve(first);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: c.io.stdin, terminal: false });
    wait(c.io.stdin, 1);
    let got = false;
    const cancel = () => rl.close();
    signal?.addEventListener('abort', cancel, { once: true });
    rl.on('line', (line) => {
      if (got) { typed.push(line.trim()); return; }
      got = true;
      resolve(line.trim());
      rl.close();
    });
    rl.on('close', () => {
      signal?.removeEventListener('abort', cancel);
      wait(c.io.stdin, -1);
      if (steering.has(c.io.stdin)) c.io.stdin.resume();   // closing the reader paused the stream; the steer reader still needs it
      if (!got) resolve(null);
    });
  });
}

/** What Reins answers when no one is at the terminal: no to a tool or a folder, stop to anything else. */
function forYou(q: Question): string {
  if (q.kind === 'tool') return 'n No one is at the terminal to ask. Run in a terminal, or pass --yes.';
  if (q.kind === 'trust') return 'n';
  return 'stop';
}

/** `lost`: the server went away before the chats were idle. */
type Last = 'turn_ended' | 'turn_failed' | 'stopped' | 'lost';
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/**
 * Prints the rows of `sessionIds` from `o.since` on and answers their questions (`runs`: the `run` of each note row it saw), until every one of them is idle again (`status: idle`, logged after
 * its `point` row). Only these chats' questions are ever answered: the stream is asked for them and each row is checked again here.
 */
export function watch(host: Host, c: CliCtx, sessionIds: string[], o: { since: number; label?: (sessionId: string) => string; signal?: AbortSignal }): Promise<{ last: Last; runs: string[] }> {
  return new Promise((resolve) => {
    const mine = new Set(sessionIds);
    const idle = new Set<string>();
    const outcome = new Map<string, Last>();
    const seen = new Map<string, LogRow[]>();
    const closed = new Set<string>();
    const asking = new Map<string, AbortController>();
    const over = new AbortController();
    let chain: Promise<void> = Promise.resolve();
    let finished = false;
    const runs: string[] = [];
    let stopRows = () => {};
    const say = (sid: string, text: string) => c.out((o.label?.(sid) ?? '') + text);

    const finish = (last?: Last) => {
      if (finished) return;
      finished = true;
      over.abort();
      stopRows();
      const lasts = sessionIds.map((id) => outcome.get(id) ?? 'stopped');
      const ok = !last && lasts.every((l) => l === 'turn_ended');
      // Every end says what was spent: a run that failed or was stopped keeps its spend in view ("so far").
      for (const id of sessionIds) {
        const spent = spentOf(seen.get(id) ?? []);
        if (spent.usd > 0 || spent.unknown) say(id, `Cost${ok ? '' : ' so far'}: ${spent.unknown ? 'at least ' : ''}$${spent.usd.toFixed(4)}`);
      }
      if (last) { resolve({ last, runs }); return; }
      resolve({ last: ok ? 'turn_ended' : lasts.includes('turn_failed') ? 'turn_failed' : 'stopped', runs });
    };

    const handle = async (sid: string, q: Question) => {
      if (closed.has(q.id) || finished) return;
      const text = q.plain ?? q.prompt;
      if (q.kind === 'usd' && q.detail) say(sid, q.detail);
      const ctl = new AbortController();
      asking.set(q.id, ctl);
      over.signal.addEventListener('abort', () => ctl.abort(), { once: true });
      let answer = await askLine(c, (o.label?.(sid) ?? '') + text + ((q.kind === 'tool' || q.kind === 'trust') && !text.includes('[y / n') ? '  [y / n]' : ''), ctl.signal);
      asking.delete(q.id);
      if (closed.has(q.id) || finished) return;
      if (answer === null) {
        answer = forYou(q);
        say(sid, `Reins answered for you: ${answer.split(' ')[0]} (no terminal to ask).`);
      }
      await host.call('POST', `/api/sessions/${sid}/answer`, { questionId: q.id, answer });
    };

    const onRow = (r: LogRow) => {
      if (finished || !mine.has(r.sessionId) || r.ts < o.since) return;
      const sid = r.sessionId;
      (seen.get(sid) ?? seen.set(sid, []).get(sid)!).push(r);
      const d = (r.data ?? {}) as Record<string, any>;
      // A message or a tool result with media: where each file is saved (the terminal cannot show it).
      if (Array.isArray(d.media) && (r.type === 'message' || r.type === 'card_queued' || (r.type === 'engine' && d.type === 'tool_result'))) {
        for (const m of d.media as Array<{ kind: string; name: string; sha: string }>) say(sid, `  ${m.kind} ${m.name}: ${path.join(c.dir, 'media', m.sha)}`);
      }
      if (r.type === 'engine') {
        if (typeof d.step === 'string' && d.step.startsWith('helper-')) { /* a helper's words stay in its step rows; its note lines say started and done */ }
        else if (d.type === 'text' && typeof d.text === 'string' && d.text.trim()) say(sid, d.text.trimEnd());
        else if (d.type === 'tool_call') say(sid, `  ${d.plain ?? d.tool}`);
      } else if (r.type === 'say' || r.type === 'note') {
        if (typeof d.text === 'string') say(sid, d.text);
        if (r.type === 'note' && typeof d.run === 'string') runs.push(d.run);
      } else if (r.type === 'turn_failed') {
        outcome.set(sid, 'turn_failed');
        say(sid, String(d.error ?? 'The turn failed.'));
      } else if (r.type === 'turn_ended') {
        outcome.set(sid, 'turn_ended');
      } else if (r.type === 'point') {
        if (Array.isArray(d.files) && d.files.length > 0) say(sid, `Changed ${files(d.files.length)}. To put them back: reins undo ${d.id}`);
      } else if (r.type === 'answer' || r.type === 'question_closed') {
        closed.add(d.questionId);
        asking.get(d.questionId)?.abort();
      } else if (r.type === 'question') {
        chain = chain.then(() => handle(sid, d as Question)).catch(() => undefined);
      } else if (r.type === 'status' && d.status === 'idle') {
        idle.add(sid);
        if (sessionIds.every((id) => idle.has(id))) void chain.then(() => finish());
      }
    };

    // all idle already: the end is on its way
    stopRows = host.rows(sessionIds, onRow, undefined, () => { if (!sessionIds.every((id) => idle.has(id))) finish('lost'); });
    o.signal?.addEventListener('abort', () => finish('stopped'), { once: true });
    if (o.signal?.aborted) finish('stopped');
  });
}
