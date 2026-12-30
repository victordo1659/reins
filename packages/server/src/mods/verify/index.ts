// The `verify` block of the default pack: a turn that compares the work against an earlier step and answers `REINS: pass` or `REINS: fail: ...`.
// It reads the answer with `api.core.reinsStatus`, as the run does for a phase. The `VERIFY` instruction and the `verify_result` event are its own (merged into core's `Instrs` and `RunEvents` here).
import type { Instr, NodeType, OpType, Step } from '@reins/core';
import type { ModApi } from '../types.js';

declare module '@reins/core' {
  interface NodeKinds { verify: true }
  interface Instrs { VERIFY: { step: string; against: string; onFailJump?: number; linkMax?: number } }
  interface RunEvents { verify_result: unknown }
}

const ASK_AGAIN = '[Reins] Your check has no clear result. Do not check again and change nothing. Answer with this one line only:\nREINS: pass | fail: <what is missing>';

/**
 * What a check says for sure. A fail or a block counts wherever it stands. A pass counts only as the last line of the reply and with no "but" behind it:
 * one higher up can be quoted from another step.
 */
function verdictOf(text: string, reinsStatus: ModApi['core']['reinsStatus']): { word: 'pass' | 'fail' | 'blocked'; reason: string } | undefined {
  const all = reinsStatus(text);
  if (all?.word === 'fail' || all?.word === 'blocked') return { word: all.word, reason: all.reason };
  const last = reinsStatus(text.replace(/[\s`]+$/, '').split(/\r?\n/).at(-1)!);
  return last?.word === 'pass' && !DOUBT.test(last.reason.replace(NONE_WRONG, '')) ? { word: 'pass', reason: last.reason } : undefined;
}

/** "nothing is missing", "no failures", "0 errors": says nothing is wrong, so it is left out before the doubt words are looked for. */
const NONE_WRONG = /\b(?:nothing|none|no|zero|0|without)\s+(?:(?:is|was|are|were|any)\s+)?(?:fail\w*|missing|incomplete|errors?)\b/gi;
const DOUBT = /\b(?:fail\w*|but|not|missing|incomplete|unfinished|pending|except|however)\b|n't\b/i;

const verifyOp = (reinsStatus: ModApi['core']['reinsStatus']): OpType<Extract<Instr, { op: 'VERIFY' }>> => ({
  async exec(i, vm) {
    const session = await vm.ensureSession();
    const againstOutput = vm.outputs.get(i.against);

    const verifyStep: Step = {
      id: i.step,
      kind: 'verify',
      title: 'verify',
      attrs: { against: i.against },
      cards: [],
      links: [],
      prompt: !i.against
        ? 'Compare what you built against the earlier steps.\nList anything missing or extra.'
        : againstOutput === undefined
        ? `Step "${i.against}" has not run, so there is no output of it to compare against. Compare against what the earlier steps produced.`
        : `Compare what you built against step "${i.against}":\n${againstOutput}\nList anything missing or extra.`,
    };

    const result = await vm.turn(session, i.step, (handed) => vm.turnText(verifyStep, handed, i.top ?? 0));
    if (!result) return;

    // Blocked is no answer: it pauses, as for a phase. Only the last status line counts, since a check may quote another step's.
    let status = verdictOf(result.text, reinsStatus);
    if (!status) {
      if (vm.usdOver()) return;   // the first reply used up the dollar limit: its card asks before more is spent
      // No clear verdict is never a pass: the same checker is asked once more, for the line only, then the person decides.
      const again = await vm.turn(session, i.step, (handed) => [...handed, ASK_AGAIN].join('\n\n'), result.text);
      if (!again) return;
      status = verdictOf(again.text, reinsStatus);
    }
    if (!status) {
      vm.pause({ type: 'stop', stepId: i.step, text: 'the check did not say pass or fail, also when asked again, so it does not count as passed. Read its answer; Resume runs the check again' });
      return;
    }
    if (status.word === 'blocked') {
      vm.pause({ type: 'agent-blocked', reason: status.reason || 'blocked' });
      return;
    }

    const isFail = status.word === 'fail';
    vm.log('verify_result', { pass: !isFail });

    if (isFail && i.onFailJump !== undefined) {
      if (!vm.takeLink(`${i.step}->${i.onFailJump}`, i.onFailJump, i.linkMax)) {
        return;
      }
      vm.goto(i.onFailJump);
      return;
    }

    vm.next();
  },
  next: (i, at) => [at + 1, i.onFailJump],
});

export default function activate(api: Pick<ModApi, 'registerBlock' | 'core'>): void {
  const verify: NodeType = {
    kind: 'verify',
    fails: true,
    attrs: ['against'],
    tag: { place: 'after', lines: ['against: prompt'] },
    validate: {
      links(step, ctx) {
        if (step.attrs.against && !ctx.allIds.has(step.attrs.against)) {
          ctx.push({ severity: 'error', message: `verify against target "${step.attrs.against}" not found`, pos: ctx.pos });
        }
      },
      // F11: a verify in one branch against a step in another branch, which may not have finished (the main line only runs after every branch ended).
      program(step, ctx) {
        const target = step.attrs.against;
        const mine = ctx.trackOf(step.id);
        const theirs = target ? ctx.trackOf(target) : undefined;
        if (mine !== undefined && theirs !== undefined && mine !== theirs) {
          ctx.push({ severity: 'warning', message: `\`${step.id}\` checks \`${target}\`, which runs in another branch and may not have finished`, pos: ctx.pos });
        }
      },
    },
    defaultPrompt(step) {
      const target = step.attrs.against || 'plan';
      return `Compare what you built against step "${target}".\nList anything missing or extra.`;
    },
    statusLine: 'REINS: pass | fail: <what is missing>',
    compile(step, ctx) {
      const onFail = step.links.find((l) => l.kind === 'on-fail');
      const v = ctx.push<Extract<Instr, { op: 'VERIFY' }>>({ op: 'VERIFY', step: step.id, against: step.attrs.against || '', linkMax: onFail?.max });
      if (onFail) ctx.linkLater(v, onFail.to);
    },
    ops: { VERIFY: verifyOp(api.core.reinsStatus) },
    count: { verify_result: (d) => (d?.pass ? 'verifyResults.passed' : 'verifyResults.failed') },
    print: { verify_result: (d) => (d.pass ? '✓ verify: pass' : '✗ verify: fail') },
  };
  api.registerBlock(verify);
}
