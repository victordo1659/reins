// W52 T3: the names of every installed item are in the system prompt, and the items that fit a message come in a note before it.
// A real server on the fake Messages provider, the bundled templates, 160 generated skills and the six real ones the agent needs for a milestone.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(() => cleanup());

const REAL: Array<[string, string]> = [
  ['writing-plans', 'Use when you have a spec or requirements for a multi-step task, before touching code'],
  ['test-driven-development', 'TDD: enforce RED-GREEN-REFACTOR, tests before code.'],
  ['dispatching-parallel-agents', 'Use when facing 2 or more independent tasks that can be worked on without shared state'],
  ['systematic-debugging', 'Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes'],
  ['using-git-worktrees', 'Use when starting feature work that needs isolation from the current workspace'],
  ['requesting-code-review', 'Use when completing tasks or major features, to verify work meets requirements'],
];

function home(dir: string): void {
  const old = new Date(Date.now() - 60_000);
  const put = (name: string, description: string) => {
    const d = path.join(dir, 'skills', 'cat', name);
    fs.mkdirSync(d, { recursive: true });
    const md = path.join(d, 'SKILL.md');
    fs.writeFileSync(md, `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\nBody of ${name}.\n`);
    fs.utimesSync(md, old, old);
    fs.utimesSync(d, old, old);
  };
  for (let i = 0; i < 160; i++) put(`gen-${String(i).padStart(3, '0')}`, `Sort the ${['apple', 'media', 'devops', 'github'][i % 4]} notes, kind ${i}`);
  for (const [n, d] of REAL) put(n, d);
  for (const c of ['cat', '.']) { try { fs.utimesSync(path.join(dir, 'skills', c), old, old); } catch { /* none */ } }
}

type Req = { body: { system: unknown; tools: unknown; messages: Array<{ role: string; content: unknown }> } };
const userOf = (r: Req) => JSON.stringify(r.body.messages.find((m) => m.role === 'user')?.content);

describe('discovery', () => {
  it('names go in the system prompt and the milestone playbook comes with the message, naming its skills', async () => {
    const w = await bootLoop([
      { tools: [{ name: 'reins_find', input: { query: 'plan build feature tests', kind: 'playbook' } }], text: 'found' },
      { text: 'b' }, { text: 'c' },
    ]);
    home(w.dir);
    const one = await w.session();
    await w.say(one, 'plan and build feature X with tests');
    await w.settled(one, 1);
    const reqs = w.fake.requests as unknown as Req[];
    const system = JSON.stringify(reqs[0]!.body.system);
    expect(system).toContain('Before you reply, scan the installed names below.');
    expect(system).toMatch(/Skills: [^"]*writing-plans/);
    expect(system).toMatch(/Skills: [^"]*test-driven-development/);
    const first = userOf(reqs[0]!);
    expect(first).toContain('[Reins note, not from the user]');
    const line = first.split('\\n').find((l) => l.startsWith('- playbook:template-milestone:'))!;
    expect(line).toContain('writing-plans');
    expect(line).toContain('test-driven-development');
    // the second request of the turn is the reins_find round
    const found = JSON.stringify(reqs[1]!.body.messages.at(-1));
    expect(found).toContain('playbook:template-milestone');
    expect(found).toContain('Other kinds that match:');
    expect(found).toContain('skill:writing-plans');
    // a second message in the same chat: the system text and the tool list are the same as in request 1
    await w.say(one, 'now plan and build feature Y with tests');
    await w.settled(one, 2);
    const next = reqs[2]!;
    expect(JSON.stringify(next.body.system)).toBe(JSON.stringify(reqs[0]!.body.system));
    expect(JSON.stringify(next.body.tools)).toBe(JSON.stringify(reqs[0]!.body.tools));
    // a new chat that says "yo": no note
    const two = await w.session();
    await w.say(two, 'yo');
    await w.settled(two, 1);
    expect(userOf(reqs.at(-1)!)).not.toContain('[Reins note');
  }, 60_000);
});
