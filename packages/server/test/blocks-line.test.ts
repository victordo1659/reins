// W19: the agent sees which blocks a playbook can use. The line is built from the enabled block mods when a chat opens, after the guidance rules and before the playbooks line.
// Its own file: one server per file, so the bundled block mods are the ones registered.
import { afterEach, describe, expect, it } from 'vitest';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';

afterEach(cleanup);

describe('the blocks line in the system prompt of a chat', () => {
  it('lists the bundled block kinds with what they do, after the save rule and before the playbooks line', async () => {
    const w = await bootLoop([{ text: 'ok' }]);
    const id = await w.session();
    expect((await w.say(id, 'hello')).status).toBe(200);
    await until(() => w.fake.requests.length > 0, 45_000);
    const system = JSON.stringify(w.fake.requests[0]!.body.system);
    const at = system.indexOf('Blocks a playbook can use here:');
    expect(at).toBeGreaterThan(system.indexOf('Offer to save a job as a playbook'));
    expect(system).toContain('phase (A titled turn: the step every playbook is built from)');
    expect(system).toContain('fork (Runs several branches at the same time');
    expect(system).toMatch(/repeat \(/);
    expect(system).not.toMatch(/Blocks a playbook can use here: [^"]*\bcond-/);   // condition mods are not listed
    const playbooks = system.indexOf('Playbooks you can run here:');
    if (playbooks >= 0) expect(at).toBeLessThan(playbooks);
  }, 90_000);
});