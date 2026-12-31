// The `agent says done` condition of the default pack: the agent's last line is `REINS: done`. Right after a judge (a blind subagent told to end with a
// `VERDICT:` line; core marks its `subagent_result` row) the judge's own last line decides in its place: the one who fixes the work must not be able to pass it.
// A `verify` that just passed counts as done too: it is told to answer `REINS: pass`, so it cannot also say done.
import type { CondType, EvalCtx } from '@reins/core';
import type { ModApi } from '../types.js';

declare module '@reins/core' {
  interface CondAtoms { done: { t: 'done' } }
}

const lastLine = (text: string) => text.trim().split(/\r?\n/).at(-1)!.trim();

// What may stand under a verdict: blank and divider lines, a code fence, a good status line.
const NOISE = /^[\s>*_`#-]*$|^\s*(?:```|~~~)[\w-]*\s*$|^[\s>*_`#-]*REINS[\s*_`]*:[\s*_`]*(?:done|pass|again)\b/i;
const PASS = /^[\s>*_`#-]*VERDICT[\s*_`]*:[\s*_`]*PASS[\s*_`.!]*(?:\(([^()]*)\)[\s*_`.!]*)?$/i;
/** Words that make the note behind a PASS take it back. */
const TAKEN_BACK = /\b(?:fail\w*|unclear|but|not|no|except|however|missing|only|if|or)\b|n't\b|\?/i;

const passed = (verdict: string) => {
  const m = PASS.exec(verdict.split(/\r?\n/).filter((l) => !NOISE.test(l)).at(-1) ?? '');
  return !!m && !TAKEN_BACK.test(m[1] ?? '');
};

type Row = { step?: unknown; judge?: unknown; text?: unknown; parents?: unknown; pass?: unknown } | undefined;

/** The loops and blocks around a step, from its `step_started` row; undefined when there is no such row. */
function around(events: EvalCtx['events'], step: unknown): unknown[] | undefined {
  let k = events.length - 1;
  while (k >= 0 && !(events[k]!.type === 'step_started' && (events[k]!.data as Row)?.step === step)) k--;
  const d = events[k]?.data as Row;
  return Array.isArray(d?.parents) ? d.parents : undefined;
}

/**
 * The judge that ran just before the last step, or undefined: a second step after it is work it did not look at, and so is a step
 * in a loop the judge is not in.
 */
function judgeBefore(events: EvalCtx['events']): string | undefined {
  let after: unknown;
  for (let k = events.length - 1; k >= 0; k--) {
    const e = events[k]!;
    const d = e.data as Row;
    if (e.type === 'subagent_result' && d?.judge) {
      const mine = around(events, d.step);
      if (after !== undefined && mine && around(events, after)?.some((p) => !mine.includes(p))) return undefined;
      return String(d.text ?? '');
    }
    if (e.type !== 'turn_ended' && e.type !== 'subagent_result') continue;
    if (after !== undefined && d?.step !== after) return undefined;
    after = d?.step;
  }
  return undefined;
}

/** A passed `verify` was the last thing done. */
function verified(events: EvalCtx['events']): boolean {
  for (let k = events.length - 1; k >= 0; k--) {
    const e = events[k]!;
    if (e.type === 'verify_result') return !!(e.data as Row)?.pass;
    if (['turn_ended', 'subagent_result', 'command_result', 'step_started'].includes(e.type)) return false;
  }
  return false;
}

export default function activate(api: Pick<ModApi, 'registerCondition'>): void {
  const done: CondType<{ t: 'done' }> = {
    t: 'done',
    parse(s) {
      if (!s.src.startsWith('agent says done', s.idx)) return null;
      s.idx += 'agent says done'.length;
      return { t: 'done' };
    },
    print() { return 'agent says done'; },
    judge: 'agent',
    evalSync(_c, ctx) {
      const verdict = judgeBefore(ctx.events);   // first: a run that starts with a judge has no turn of its own yet
      if (verdict !== undefined) return passed(verdict);
      if (!ctx.lastTurnText) return false;
      return lastLine(ctx.lastTurnText) === 'REINS: done' || verified(ctx.events);
    },
  };
  api.registerCondition(done);
}
