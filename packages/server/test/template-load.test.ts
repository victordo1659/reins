// W52 T2: a bundled template carries its steps and skills, so reins_load shows them (it showed one header line before).
import { afterEach, describe, expect, it } from 'vitest';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(cleanup);

describe('reins_load on a bundled template', () => {
  it('gives the milestone steps and the skills they use', async () => {
    const w = await bootLoop([{ tools: [{ name: 'reins_load', input: { id: 'playbook:template-milestone' } }], text: 'done' }]);
    const one = await w.session();
    await w.say(one, 'load the milestone playbook');
    await w.settled(one, 1);
    const wire = JSON.stringify(w.fake.requests);
    expect(wire).toContain('Steps of template-milestone');
    expect(wire).toContain('Load skill:writing-plans');
  }, 30_000);

  const RULES = [
    'Never open a real desktop window or move the real mouse in a test.',
    'Never run npm ci or npm install unless the user asked for it.',
    'Never run a build and a typecheck at the same time.',
    'Read a file in this chat before you edit it.',
    'Run only the tests the change touches, never the whole suite.',
  ];
  it.each([
    ['template-milestone', 'Remove the worktrees'],
    ['template-build-task', '4. Report'],
  ])('loading %s shows all five rules and its last step, uncut', async (id, last) => {
    const w = await bootLoop([{ tools: [{ name: 'reins_load', input: { id: `playbook:${id}` } }], text: 'done' }]);
    const one = await w.session();
    await w.say(one, 'load the playbook');
    await w.settled(one, 1);
    const wire = JSON.stringify(w.fake.requests);
    expect(wire).toContain('Rules for every step:');
    for (const r of RULES) expect(wire, r).toContain(r);
    expect(wire).toContain(last);
    expect(wire).not.toContain('(cut)');
  }, 30_000);
});
