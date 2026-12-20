// W47 F1: the rules are always current in an open chat (the words ride with the next message when they changed, once), and they survive a compression.
// A real server and loop with the fake Messages provider. `vitest` is a fake script on PATH (nothing real runs).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellToolName } from '../src/loop/tools.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';
import { toolResults } from './loop-harness.js';

vi.setConfig({ testTimeout: 60_000 });
const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);
const WORDS = 'Run only the affected tests, never the whole suite';
const RULE = { words: WORDS, do: 'block', check: { command: '\\bvitest run\\s*$' } };
const para = (tag: string) => `${tag} ${'w'.repeat(60_000)}`;

let marker = '';
let oldPath: string | undefined;
beforeEach(() => {
  const bin = tmpDir();
  marker = path.join(tmpDir(), 'ran.txt');
  if (win) fs.writeFileSync(path.join(bin, 'vitest.cmd'), `@echo ran> "${marker}"\r\n`);
  else fs.writeFileSync(path.join(bin, 'vitest'), `#!/bin/sh\necho ran > "${marker}"\n`, { mode: 0o755 });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
});
afterEach(async () => {
  process.env.PATH = oldPath;
  await cleanup();
});

const post = async (w: LoopWorld, url: string, body?: unknown) =>
  fetch(`http://127.0.0.1:${w.srv.port}${url}`, { method: 'POST', headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const asked = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
const count = (w: LoopWorld, i: number) => JSON.stringify(asked(w)[i]!.body).split(WORDS).length - 1;

describe('rules in an open chat', () => {
  it('a rule added while the chat is open goes in with the next message once, and is not repeated', async () => {
    const w = await bootLoop([{ text: 'one' }, { text: 'two' }, { text: 'three' }]);
    const id = await w.session();
    await w.say(id, 'first');
    await w.settled(id, 1, 30_000);
    expect(count(w, 0)).toBe(0);
    expect((await post(w, '/api/rules', RULE)).status).toBe(200);
    await w.say(id, 'second');
    await w.settled(id, 2, 30_000);
    expect(count(w, 1)).toBe(1);
    expect(JSON.stringify(asked(w)[1]!.body)).toContain('The owner changed the rules');
    await w.say(id, 'third');
    await w.settled(id, 3, 30_000);
    expect(count(w, 2)).toBe(1); // still the one from the history, not a second copy
  });

  it('a rule turned off while the chat is open is said once too', async () => {
    const w = await bootLoop([{ text: 'one' }, { text: 'two' }]);
    expect((await post(w, '/api/rules', RULE)).status).toBe(200);
    const id = await w.session();
    await w.say(id, 'first');
    await w.settled(id, 1, 30_000);
    expect(count(w, 0)).toBe(1);
    const list = await (await fetch(`http://127.0.0.1:${w.srv.port}/api/rules`, { headers: { authorization: `Bearer ${w.srv.token}` } })).json() as { rules: Array<{ id: string }> };
    await fetch(`http://127.0.0.1:${w.srv.port}/api/rules/${list.rules[0]!.id}`, { method: 'PUT', headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) });
    await w.say(id, 'second');
    await w.settled(id, 2, 30_000);
    expect(JSON.stringify(asked(w)[1]!.body)).toContain('none are in force now');
  });
});

describe('rules after a compression', () => {
  it('the next request still has the rules block, and a matching call is still blocked', async () => {
    const w = await bootLoop([{ text: 'A1' }, { text: 'A2' }, { text: 'A3' }, { text: 'A4' }, { text: 'SUMMARY TEXT' }, { tools: [{ name: SHELL, input: { command: 'vitest run' } }], text: 'done' }]);
    w.store.putSetting('autoApprove', true);
    expect((await post(w, '/api/rules', RULE)).status).toBe(200);
    const id = await w.session();
    for (let n = 1; n <= 4; n++) {
      await w.say(id, para(`Q${n}`));
      await w.settled(id, n, 30_000);
    }
    const before = asked(w).length;
    expect((await post(w, `/api/sessions/${id}/compress`)).status).toBe(200);
    await vi.waitFor(() => expect(w.store.readLog(id).some((r) => r.type === 'engine' && (r.data as { type?: string }).type === 'compacted')).toBe(true), { timeout: 30_000 });
    await w.settled(id, 5, 30_000);
    expect(asked(w)).toHaveLength(before + 1);
    await w.say(id, 'now run the tests');
    await w.settled(id, 6, 30_000);
    const next = asked(w)[before + 1]!.body;
    expect(JSON.stringify(next)).toContain('SUMMARY TEXT');
    expect(JSON.stringify((next as { system?: unknown }).system)).toContain('## Rules from the owner');
    expect(count(w, before + 1)).toBe(1);
    expect(fs.existsSync(marker)).toBe(false);
    expect(toolResults(asked(w).at(-1)!.body)[0]!.content).toBe(`Blocked by rule: ${WORDS}`);
  });
});
