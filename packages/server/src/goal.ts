// The goal judge (spec D5): decides at the engine's done point whether the chat's goal is met.
// The session calls this and owns the loop (rounds, stall, pauses); this file holds the pure parts.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

export interface GoalPack { judge: string; user: string; continue: string }
export type Verdict = { verdict: 'done' | 'continue' | 'blocked'; missing: string };

const REPLY_MAX = 4000;
const VERDICTS = ['done', 'continue', 'blocked'];

/** The first `{...}` object in `raw` (Hermes `_extract_json_object`): the whole text, a fenced blob, or the first brace to the last. */
function firstObject(raw: string): Record<string, unknown> | undefined {
  const text = raw.trim();
  const tries = [text.replace(/^```\w*\s*/, '').replace(/```\s*$/, '')];
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from >= 0 && to > from) tries.push(text.slice(from, to + 1));
  for (const t of tries) {
    try {
      const v: unknown = JSON.parse(t);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* the next try */ }
  }
  return undefined;
}

export async function judgeGoal(o: { goal: string; reply: string; calls: string[]; pack: GoalPack; ask(prompt: string): Promise<string> }): Promise<Verdict | { failed: string }> {
  // each hole is filled in one pass, so a goal that holds `{reply}` is not filled again
  const fill = (t: string, v: Record<string, string>) => t.replace(/\{(goal|reply|calls)\}/g, (_, k: string) => v[k]!);
  const user = fill(o.pack.user, { goal: o.goal, reply: o.reply.slice(-REPLY_MAX), calls: o.calls.join('\n') || '(none)' });
  const raw = await o.ask(`${o.pack.judge}\n\n${user}`);
  const j = firstObject(raw);
  if (!j) return { failed: 'the judge did not answer with a JSON object' };
  const missing = typeof j.missing === 'string' ? j.missing : typeof j.reason === 'string' ? j.reason : '';
  if (typeof j.verdict === 'string') {
    const verdict = j.verdict.trim().toLowerCase();
    if (VERDICTS.includes(verdict)) return { verdict: verdict as Verdict['verdict'], missing };
  } else if (typeof j.done === 'boolean') return { verdict: j.done ? 'done' : 'continue', missing };
  return { failed: 'the judge gave no verdict' };
}

/** The user message that sends the turn on: the pack's `continue` words with the goal and the judge's `missing`. */
export const continueText = (pack: GoalPack, goal: string, missing: string): string => pack.continue.replaceAll('{goal}', goal).replaceAll('{missing}', missing);

/** The last `n` prints are equal (0 = off). */
export function stalled(prints: string[], n: number): boolean {
  if (n <= 0 || prints.length < n) return false;
  return prints.slice(-n).every((p) => p === prints.at(-1));
}

const git = (cwd: string, args: string[]) => new Promise<{ out: string } | { err: string }>((resolve) => {
  execFile('git', args, { cwd, timeout: 10_000, maxBuffer: 8 << 20, windowsHide: true, encoding: 'utf8' }, (e, out, errOut) => resolve(e ? { err: `${(e as NodeJS.ErrnoException).code ?? ''} ${errOut}` } : { out }));
});

/** A print of the work in `cwd`; two equal prints mean nothing changed. */
export async function fingerprint(cwd: string, counts: { writes: number }): Promise<string> {
  const head = await git(cwd, ['rev-parse', 'HEAD']);
  // not a git folder (or no git): only Write and Edit calls count
  if ('err' in head && /not a git repository|ENOENT/i.test(head.err)) return `writes:${counts.writes}`;
  // ponytail: a failed git call (empty repo, timeout, huge diff) gives a fresh print, so it never fakes a stall and never pauses a goal
  if ('err' in head) return `git-failed:${randomUUID()}`;
  const status = await git(cwd, ['status', '--porcelain=v1', '-uall']);
  const diff = await git(cwd, ['diff', 'HEAD']);
  if ('err' in status || 'err' in diff) return `git-failed:${randomUUID()}`;
  return createHash('sha256').update([head.out, status.out, diff.out].join('\0')).digest('hex');
}

/** The first line of `s`, at most 300 chars, no control characters. */
export const oneLine = (s: string): string => s.split(/\r?\n/)[0]!.replace(/\p{Cc}/gu, ' ').slice(0, 300);
