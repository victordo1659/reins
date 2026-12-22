// W56 T5: loading a playbook and a skill puts both in the chat, and a helper task's skills reach that helper. A scripted model: it proves the wiring, not that a real one chooses to load.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repliesOf } from './helpers.js';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(cleanup);

const MARKER = 'TDD-MARKER-7d1f';

describe('playbook wiring', () => {
  it('loads the rules and the skill, then sends the skill to the helpers that ask for it', async () => {
    const load = (id: string) => ({ name: 'reins_load', input: { id } });
    const tasks = (skills?: string[]) => ['one', 'two'].map((name) => ({ name, prompt: `Look at ${name}.`, ...(skills ? { skills } : {}) }));
    const helpers = (skills?: string[]) => ({ name: 'reins_helpers', input: { tasks: tasks(skills) } });
    const w = await bootLoop([{ tools: [load('playbook:template-build-task'), load('skill:test-driven-development')], text: 'loaded' }]);
    const skill = path.join(w.dir, 'skills', 'test-driven-development');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), `---\nname: test-driven-development\ndescription: Test first\n---\n${MARKER}\n`);
    w.store.putSetting('autoApprove', true);
    const one = await w.session();
    await w.say(one, 'build it');
    await w.settled(one, 1);
    const last = () => JSON.stringify(w.fake.requests.at(-1)!.body.messages);
    expect(last()).toContain('Rules for every step:');
    expect(last().indexOf(MARKER)).toBeGreaterThan(last().indexOf('Run only the tests the change touches'));

    // Turn 2: two helpers with skills, then two without.
    const asked = async (skills: string[] | undefined, turn: number) => {
      const from = w.fake.requests.length;
      // One call, then a text for each of the two helpers and one for the chat.
      w.fake.push(...repliesOf({ tools: [helpers(skills)], text: 'a' }), { text: 'b' }, { text: 'c' });
      await w.say(one, 'split it');
      await w.settled(one, turn);
      return w.fake.requests.slice(from).map((r) => JSON.stringify(r.body.messages)).filter((m) => m.includes('You are helper '));
    };
    const sent = await asked(['test-driven-development'], 2);
    expect(sent).toHaveLength(2);
    for (const m of sent) expect(m).toContain(MARKER);
    const plain = await asked(undefined, 3);
    expect(plain).toHaveLength(2);
    for (const m of plain) expect(m).not.toContain(MARKER);
  }, 60_000);
});
