// The `repeat` block of the default pack: a loop over its kids that ends when its condition passes, or pauses when `max` attempts are used.
// It needs nothing from `api.core`. Where the loop's condition goes into a command in the body (and where the loop is left the moment that command passes) is
// the body block's own business: `ctx.loopBody` hands the loop to each instruction whose op has `inLoop` (the `run` block's), so this file names no other block.
// The end of a pass still judges it (a command that failed, or did not run, has not): core answers there from what the body already asked in this pass.
// Right after a judge in the body (a blind step told to end with a `VERDICT:` line) `LOOP_OUT` asks an `agent says done` loop too: a PASS leaves at once, so no
// fixer is started for work that has nothing to fix. `at-max: go on` leaves the loop when the tries are used, with a note for the next turn, instead of a pause.
// The `LOOP_IN`, `LOOP_OUT` and `LOOP_BK` instructions and the `loop_iteration`, `loop_budget_exceeded` and `loop_went_on` events are its own.
import type { Cond, Instr, NodeType, OpType } from '@reins/core';
import type { ModApi } from '../types.js';

declare module '@reins/core' {
  interface NodeKinds { repeat: true }
  interface Instrs {
    LOOP_IN: { step: string; max: number };
    LOOP_OUT: { step: string; cond: Cond; exit: number };
    LOOP_BK: { step: string; target: number; cond?: Cond; goOn?: true };
  }
  interface RunEvents { loop_iteration: unknown; loop_budget_exceeded: unknown; loop_went_on: unknown }
}

const LOOP_IN: OpType<Extract<Instr, { op: 'LOOP_IN' }>> = {
  async exec(_i, vm) {
    vm.next();
  },
};

const LOOP_OUT: OpType<Extract<Instr, { op: 'LOOP_OUT' }>> = {
  async exec(i, vm) {
    const passed = await vm.judge(i.cond);
    if (!vm.running()) return;
    if (passed) vm.goto(i.exit);
    else vm.next();
  },
  next: (i, at) => [at + 1, i.exit],
};

const LOOP_BK: OpType<Extract<Instr, { op: 'LOOP_BK' }>> = {
  async exec(i, vm) {
    // Taken by the body (compile, below): it is on the instructions that leave for this loop's exit.
    const cond = i.cond ?? (vm.program.find((p) => (p as { loopExit?: number }).loopExit === vm.at + 1) as { repeatCond?: Cond } | undefined)?.repeatCond;
    const passed = cond ? await vm.judge(cond) : false;
    if (!vm.running()) return;
    if (passed) {
      vm.next();
      return;
    }

    const attempts = vm.loops.bump(i.step);
    vm.log('loop_iteration', { step: i.step, attempts });

    // Find loop_in instruction for max
    const loopIn = vm.program.find(
      (p) => p.op === 'LOOP_IN' && p.step === i.step
    ) as { op: 'LOOP_IN'; max: number } | undefined;
    const baseMax = loopIn?.max || 5;
    const max = baseMax + vm.loops.extra(i.step);

    if (attempts >= max && i.goOn) {
      vm.log('loop_went_on', { step: i.step, attempts, max });   // a row in the chat too: a run that ends here has no next turn to tell
      vm.handBack(`[Reins] The loop "${i.step}" used its ${max} ${max === 1 ? 'try' : 'tries'} and its condition still does not hold. The run goes on with the work as it is. Do not call it passed: say in your report to the user what is still open.`);
      vm.next();
      return;
    }
    if (attempts >= max) {
      vm.pause({ type: 'budget-used', stepId: i.step, limit: max });
      vm.log('loop_budget_exceeded', { step: i.step, attempts, max });
      return;
    }

    vm.goto(i.target);
  },
  next: (i, at) => [at + 1, i.target],
  allowMore: (i) => i.target,
};

export default function activate(api: Pick<ModApi, 'registerBlock'>): void {
  const repeat: NodeType = {
    kind: 'repeat',
    attrs: ['max', 'at-max'],
    tag: { place: 'wrap', arg: 'until', argRequired: true, lines: ['max: 5'] },
    container: 'kids',
    validate: {
      early(step, ctx) {
        if (!step.attrs.max || parseInt(step.attrs.max, 10) <= 0) {
          ctx.push({ severity: 'error', message: `repeat step "${step.id}" requires max`, pos: ctx.pos });
        }
        const at = step.attrs['at-max'];
        if (at && at !== 'go on' && at !== 'ask') ctx.push({ severity: 'error', message: `at-max of repeat step "${step.id}" must be "go on" or "ask"`, pos: ctx.pos });
      },
    },
    compile(step, ctx) {
      const max = parseInt(step.attrs.max || '1', 10);
      ctx.push({ op: 'LOOP_IN', step: step.id, max });

      const bodyStart = ctx.at();
      const outs: Array<{ exit: number }> = [];
      const kids = step.kids ?? [];
      kids.forEach((kid, k) => {
        ctx.compile([kid]);
        const judge = kid.attrs.blind && /\bVERDICT:/.test(kid.prompt ?? '');   // the same test core uses to mark a judge's result
        if (judge && step.cond?.t === 'done' && k < kids.length - 1) outs.push(ctx.push({ op: 'LOOP_OUT', step: step.id, cond: step.cond, exit: 0 }));
      });

      const loopExit = ctx.at() + 1;
      for (const o of outs) o.exit = loopExit;
      // A command in the body takes the condition and judges it itself; the loop's own check then reads it from there.
      const taken = ctx.loopBody(step, bodyStart, loopExit);

      ctx.push({
        op: 'LOOP_BK',
        step: step.id,
        target: bodyStart,
        cond: taken ? undefined : step.cond,
        ...(step.attrs['at-max'] === 'go on' ? { goOn: true as const } : {}),
      });
    },
    ops: { LOOP_IN, LOOP_OUT, LOOP_BK },
    count: { loop_iteration: () => 'loopAttempts' },
    print: { loop_iteration: (d) => `↻ ${d.step}: attempt ${d.attempts}` },
  };
  api.registerBlock(repeat);
}
