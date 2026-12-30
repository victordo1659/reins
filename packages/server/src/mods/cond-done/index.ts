// The `agent says done` condition of the default pack: the agent's last line is `REINS: done`. Right after a judge (a blind subagent told to end with a
// `VERDICT:` line; core marks its `subagent_result` row) the judge's own last line decides in its place: the one who fixes the work must not be able to pass it.
import type { CondType, EvalCtx } from '@reins/core';
import type { ModApi } from '../types.js';

declare module '@reins/core' {
  interface CondAtoms { done: { t: 'done' } }
}

const lastLine = (text: string) => text.trim().split(/\r?\n/).at(-1)!.trim();
const PASS = /^[\s>*_`#-]*VERDICT[\s*_`]*:[\s*_`]*PASS[\s*_`.!]*$/i;

/** The judge that ran just before the last step, or undefined: a second step after it is work it did not look at. */
function judgeBefore(events: EvalCtx['events']): string | undefined {
  const after = new Set<unknown>();
  for (let k = events.length - 1; k >= 0 && after.size < 2; k--) {
    const e = events[k]!;
    const d = e.data as { step?: unknown; judge?: unknown; text?: unknown } | undefined;
    if (e.type === 'subagent_result' && d?.judge) return String(d.text ?? '');
    if (e.type === 'turn_ended') after.add(d?.step);
  }
  return undefined;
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
      if (!ctx.lastTurnText) return false;
      const verdict = judgeBefore(ctx.events);
      return verdict === undefined ? lastLine(ctx.lastTurnText) === 'REINS: done' : PASS.test(lastLine(verdict));
    },
  };
  api.registerCondition(done);
}
