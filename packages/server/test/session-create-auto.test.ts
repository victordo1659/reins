// POST /api/sessions takes autoApprove: the first shell command of such a chat runs with no question.
import { it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { shellToolName } from '../src/loop/tools.js';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(cleanup);

const SHELL = { name: shellToolName(process.platform), input: { command: "node -e \"require('fs').writeFileSync('ran.txt','x')\"" } };

it('a chat created with autoApprove true runs a shell command with no question', async () => {
  const w = await bootLoop([{ tools: [SHELL] }]);
  const id = await w.session({ autoApprove: true });
  expect(w.store.getSetting('autoApprove')).toBe(true);   // one setting for every chat
  await w.say(id, 'run it');
  await w.settled(id, 1);
  expect(fs.existsSync(path.join(w.cwd, 'ran.txt'))).toBe(true);
}, 20_000);

it('a non-boolean autoApprove is refused', async () => {
  const w = await bootLoop([]);
  const r = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, autoApprove: 'yes' } });
  expect(r.status).toBe(400);
  expect(r.text).toContain('autoApprove must be a boolean.');
}, 20_000);
