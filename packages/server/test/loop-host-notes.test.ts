// W20: Reins' own notes (hostNotes) go after a tool round's results as plain text, never as a user card.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Policy } from '@reins/core';
import { rig, type Rig } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
let cwd = '';
const rigs: Rig[] = [];
beforeEach(() => { cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-notes-'))); fs.writeFileSync(path.join(cwd, 'a.txt'), 'a'); });
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); fs.rmSync(cwd, { recursive: true, force: true }); });

const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
/** Every text block of the request's last user message (the tool round), in order. */
const lastUserTexts = (body: unknown): string[] => {
  const msgs = (body as { messages: Array<{ role: string; content: unknown }> }).messages.filter((m) => m.role === 'user' || m.role === 'tool');
  const last = JSON.stringify(msgs.slice(-2));
  return [...last.matchAll(/"text":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
};

it('a host note follows the tool results as plain text; a throwing host gives none', async () => {
  const r = await rig('anthropic-messages', { strictPairs: true });
  rigs.push(r);
  r.push({ toolCalls: [call('a', 'Read', { file_path: 'a.txt' })] }, { text: 'done' });
  let asked = 0;
  const s = await r.open({ cwd, policy: () => WRITE_MODE, hostNotes: () => (asked++ === 0 ? ['[Reins note, not from the user] big job'] : []) });
  expect((await s.turn('go')).text).toBe('done');
  const texts = lastUserTexts(r.fake.requests[1]!.body);
  expect(texts).toContain('[Reins note, not from the user] big job');
  expect(texts.some((t) => t.includes('REINS CARD'))).toBe(false);

  r.push({ toolCalls: [call('b', 'Read', { file_path: 'a.txt' })] }, { text: 'done again' });
  const t = await r.open({ cwd, policy: () => WRITE_MODE, hostNotes: () => { throw new Error('host bug'); } });
  expect((await t.turn('go')).text).toBe('done again');
});

it('the final answer gets one more round when the host has closing notes (asked with true), once per turn', async () => {
  const r = await rig('anthropic-messages', { strictPairs: true });
  rigs.push(r);
  r.push({ toolCalls: [call('a', 'Read', { file_path: 'a.txt' })] }, { text: 'first end' }, { text: 'second end' });
  const asks: Array<boolean | undefined> = [];
  const s = await r.open({ cwd, policy: () => WRITE_MODE, hostNotes: (final?: boolean) => { asks.push(final); return final ? ['[Reins note, not from the user] closing'] : []; } });
  expect((await s.turn('go')).text).toBe('second end');
  expect(asks).toEqual([undefined, true]);
  expect(r.fake.requests).toHaveLength(3);
  expect(JSON.stringify(r.fake.requests[2]!.body)).toContain('[Reins note, not from the user] closing');
});
