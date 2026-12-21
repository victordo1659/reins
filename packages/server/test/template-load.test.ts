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
    expect(wire).toContain('Load the writing-plans skill');
  }, 30_000);
});
