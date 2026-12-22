// W56 F1: opening a chat does not parse a playbook for its steps; only a load needs them.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeEngine, parseWorkflow } from '@reins/core';
import { setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { cleanup, idleMachine, PROBE, request, rowsOf, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.mock('@reins/core', async (original) => {
  const real = await original<typeof import('@reins/core')>();
  return { ...real, parseWorkflow: vi.fn(real.parseWorkflow) };
});

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await cleanup();
});

const book = (name: string, body: string) => `---\nreins: 1\nname: ${name}\ntask: "Do it."\nalways:\n  - Rule.\n---\n\n## phase go\n${body}`;

describe('parses at chat open', () => {
  it('a playbook with steps is parsed no more often than one without, with and without saved files', async () => {
    const dir = tmpDir();
    const repo = tmpDir();
    const folder = path.join(dir, 'workflows');
    fs.mkdirSync(path.join(folder, 'filed.files'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'filed.files', 'run.py'), 'print(1)\n');
    for (const [name, body] of [['stepped', '> do it\n'], ['filed', '> do it\n'], ['bare', '']] as const) fs.writeFileSync(path.join(folder, `${name}.reins.md`), book(name, body));
    setKey(dir, 'claude-sub', 'sk-test-0123456789abcdef');
    const store = openStore(':memory:');
    closers.push(() => store.close());
    const opened: Array<string | undefined> = [];
    const srv = await startServer({
      store, dir, probe: async () => PROBE, machine: idleMachine,
      makeEngine: () => {
        const f = new FakeEngine([{ text: 'hi' }]);
        return { id: 'fake', probe: () => f.probe(), open: (o) => { opened.push(o.skills); return f.open(o); } };
      },
    });
    closers.push(() => srv.close());
    const parse = vi.mocked(parseWorkflow);
    parse.mockClear();
    const id = (await request(srv, 'POST', '/api/sessions', { body: { cwd: repo, engine: 'claude-sub' } })).json.id as string;
    await request(srv, 'POST', `/api/sessions/${id}/message`, { body: { text: 'yo' } });
    await until(() => rowsOf(store, id, 'turn_ended').length > 0, 60_000);
    expect(opened[0]).toContain('stepped');   // the chat did list the playbooks
    const times = (name: string) => parse.mock.calls.filter(([text]) => text.includes(`\nname: ${name}\n`)).length;
    expect(times('bare')).toBeGreaterThan(0);
    expect(times('stepped')).toBe(times('bare'));
    expect(times('filed')).toBe(times('bare'));
  }, 90_000);
});
