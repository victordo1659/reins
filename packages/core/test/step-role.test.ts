// W34 O2: a subagent step's `role:` reaches the host with the step kind; `role:` is a warning where `model:` does nothing.
import { describe, it, expect } from 'vitest';
import { Run, type SubagentOpen, type SubagentOpened } from '../src/run.js';
import { FakeEngine } from '../src/fake-engine.js';
import { validate } from '../src/validate.js';
import type { Step, Workflow } from '../src/model.js';

const step = (id: string, kind: Step['kind'], over: Partial<Step> = {}): Step => ({ id, kind, attrs: {}, cards: [], links: [], ...over });
const sub = (attrs: Record<string, string>) => step('s1', 'subagent', { title: 'research', attrs, prompt: 'Look.' });
const wf = (steps: Step[]): Workflow => ({ version: 1, name: 't', budget: { turns: 50, minutes: 50 }, always: [], steps, autos: [] });

const opened = async (steps: Step[], host: Partial<SubagentOpened> = {}) => {
  const engine = new FakeEngine([]);
  const subEngine = new FakeEngine([{ text: 'ok', cost: 0.01 }]);
  const opens: SubagentOpen[] = [];
  const run = new Run({
    workflow: wf(steps), engine,
    openSubagent: async (o) => { opens.push(o); return { session: await subEngine.open({ policy: o.policy }), ...host }; },
  });
  while (run.status === 'running') await run.step();
  return { opens, run };
};

describe('step roles', () => {
  it('a role opens with the role, the kind and no model', async () => {
    const { opens } = await opened([sub({ role: 'plan' })]);
    expect(opens[0]).toMatchObject({ role: 'plan', kind: 'subagent' });
    expect(opens[0]!.model).toBeUndefined();
  });

  it('with model: too, the model is passed and the validator warns', async () => {
    const attrs = { role: 'plan', model: 'm1' };
    const { opens } = await opened([sub(attrs)]);
    expect(opens[0]!.model).toBe('m1');
    expect(validate(wf([sub(attrs)])).map((d) => d.message)).toContain('`model:` wins over `role:`');
  });

  it('a step with no role opens without one but with its kind', async () => {
    const { opens } = await opened([sub({ model: 'm1' })]);
    expect(opens[0]!.role).toBeUndefined();
    expect(opens[0]!.kind).toBe('subagent');
  });

  it('role: on a say step warns as model: does', () => {
    const msgs = validate(wf([step('a', 'say', { prompt: 'hi', attrs: { role: 'plan', model: 'm1' } })])).map((d) => d.message);
    expect(msgs).toContain('`role:` does nothing on a say step');
    expect(msgs).toContain('`model:` does nothing on a say step');
    expect(msgs).not.toContain('`model:` wins over `role:`');
  });

  it('subagent_started has the role when the host gave one, and not otherwise', async () => {
    const a = await opened([sub({ role: 'plan' })], { role: 'plan' });
    expect(a.run.getEvents().find((e) => e.type === 'subagent_started')!.data).toMatchObject({ role: 'plan' });
    const b = await opened([sub({})]);
    expect(b.run.getEvents().find((e) => e.type === 'subagent_started')!.data).not.toHaveProperty('role');
  });
});
