// A gate pause that is `bound` to a revision: the approval is kept in the run (and its snapshot) before anything else happens, and `vm.claim` spends it once.
import { afterEach, describe, expect, it } from 'vitest';
import { register, parseWorkflow, Run } from '../src/index.js';
import type { NodeType } from '../src/index.js';
import { harness } from './m1-harness.js';

declare module '../src/model.js' {
  interface NodeKinds { held: true }
}
declare module '../src/compile.js' {
  interface Instrs { HELD_ASK: { step: string; rev: string }; HELD_TAKE: { step: string } }
}
declare module '../src/run.js' {
  interface RunEvents { taken: unknown }
}

const taken: Array<string | undefined> = [];
const held: NodeType = {
  kind: 'held',
  attrs: ['rev'],
  compile(step, ctx) {
    ctx.push({ op: 'HELD_ASK', step: step.id, rev: step.attrs.rev ?? '' });
    ctx.push({ op: 'HELD_TAKE', step: step.id });
  },
  ops: {
    HELD_ASK: { async exec(i, vm) { vm.pause({ type: 'gate', stepId: i.step, bound: i.rev }); } },
    HELD_TAKE: { async exec(i, vm) { taken.push(vm.claim(i.step)); taken.push(vm.claim(i.step)); vm.next(); } },
  },
};

const disposers: Array<() => void> = [];
afterEach(() => { for (const d of disposers.splice(0).reverse()) d(); taken.length = 0; });

const wf = (body: string) => {
  const p = parseWorkflow(`---\nreins: 1\nname: toy\nbudget: { turns: 5, minutes: 5 }\nalways: []\n---\n\n${body}\n`);
  expect(p.diagnostics).toEqual([]);
  return p.workflow!;
};

describe('a gate bound to a revision', () => {
  it('keeps the approval in the snapshot before the run moves on, and a restored run spends it exactly once', async () => {
    disposers.push(register(held));
    const h = harness('held');
    const run = new Run({ workflow: wf('## held\nid: h\nrev: rev-1'), engine: h.engine, now: h.now });
    await run.step();
    expect(run.status).toBe('paused');
    expect(run.pauseReason).toMatchObject({ type: 'gate', stepId: 'h', bound: 'rev-1' });
    expect(run.snapshot()).not.toHaveProperty('approved');

    run.approve();
    expect(run.getEvents().filter((e) => e.type === 'gate_approved').map((e) => e.data)).toEqual([{ bound: 'rev-1' }]);
    const saved = JSON.parse(JSON.stringify(run.snapshot()));   // what the app stored at the approval, before the next step
    expect(saved.approved).toEqual({ h: 'rev-1' });

    const back = Run.restore(saved, { engine: h.engine, now: h.now });
    while (back.status === 'running') await back.step();
    expect(back.status).toBe('done');
    expect(taken).toEqual(['rev-1', undefined]);
    expect(back.snapshot()).not.toHaveProperty('approved');
    expect(back.getEvents().filter((e) => e.type === 'gate_claimed').map((e) => e.data)).toEqual([{ step: 'h', bound: 'rev-1' }, { step: 'h' }]);
  });

  it('a saved approval map that is not step to text is refused on restore', async () => {
    disposers.push(register(held));
    const h = harness('held');
    const run = new Run({ workflow: wf('## held\nid: h\nrev: rev-1'), engine: h.engine, now: h.now });
    await run.step();
    const snap = JSON.parse(JSON.stringify(run.snapshot()));
    expect(() => Run.restore({ ...snap, approved: { h: 1 } }, { engine: h.engine, now: h.now })).toThrow(/approved is not a map/);
  });
});
