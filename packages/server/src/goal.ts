// The goal judge (spec D5): decides at the engine's done point whether the chat's goal is met.
// The session calls this; the bodies are filled in by G1. Until then the judge always says done, so no turn is ever continued.
export interface GoalPack { judge: string; user: string; continue: string }
export type Verdict = { verdict: 'done' | 'continue' | 'blocked'; missing: string };

export async function judgeGoal(_o: { goal: string; reply: string; calls: string[]; pack: GoalPack; ask(prompt: string): Promise<string> }): Promise<Verdict | { failed: string }> {
  return { verdict: 'done', missing: '' };
}

/** The user message that sends the turn on: the pack's `continue` words with the goal and the judge's `missing`. */
export const continueText = (pack: GoalPack, goal: string, missing: string): string => pack.continue.replaceAll('{goal}', goal).replaceAll('{missing}', missing);

/** The last `n` prints are equal (0 = off). */
export function stalled(_prints: string[], _n: number): boolean {
  return false;
}

/** A print of the work in `cwd`; two equal prints mean nothing changed. */
export async function fingerprint(_cwd: string, counts: { writes: number }): Promise<string> {
  return `writes:${counts.writes}`;
}

/** The first line of `s`, at most 300 chars, no control characters. */
export const oneLine = (s: string): string => s.split(/\r?\n/)[0]!.replace(/\p{Cc}/gu, ' ').slice(0, 300);
