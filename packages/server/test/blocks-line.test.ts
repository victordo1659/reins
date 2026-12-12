// W26: the agent finds the blocks a playbook can use with reins_find (kind block); the system prompt no longer lists them, it only counts them.
// Its own file: one server per file, so the bundled block mods are the ones registered.
import { afterEach, describe, expect, it } from 'vitest';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';

afterEach(cleanup);

describe('the blocks of a chat', () => {
  it('are counted in the system prompt, not listed, and reins_find kind block lists the bundled block kinds', async () => {
    const w = await bootLoop([{ tools: [{ name: 'reins_find', input: { query: '', kind: 'block' } }] }, { text: 'ok' }]);
    const id = await w.session();
    expect((await w.say(id, 'hello')).status).toBe(200);
    await until(() => w.fake.requests.length > 1, 45_000);
    const system = JSON.stringify(w.fake.requests[0]!.body.system);
    expect(system).not.toContain('Blocks a playbook can use here:');
    expect(system).toMatch(/\d+ blocks/);
    const found = JSON.stringify(w.fake.requests[1]!.body.messages.at(-1));
    expect(found).toContain('block:phase: A titled turn');
    expect(found).toContain('block:fork:');
    expect(found).toMatch(/\d+ \w+ in all\./);   // the list is capped; the tail counts every bundled block
    expect(found).not.toContain('block:cond-');   // condition mods are not blocks
  }, 90_000);
});
