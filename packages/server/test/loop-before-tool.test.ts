// EngineHost.beforeTool: called right before an allowed tool runs, never for a refused one, and it adds no event.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Policy } from '@reins/core';
import { rig, types, type Rig } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
let cwd = '';
const rigs: Rig[] = [];
beforeEach(() => { cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-before-'))); });
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  fs.rmSync(cwd, { recursive: true, force: true });
});

const write = { id: 'w1', name: 'Write', args: JSON.stringify({ file_path: 'a.txt', content: 'hello' }) };

describe('loop beforeTool', () => {
  it('runs before the Write lands, once, with the raw input, and adds no event type', async () => {
    const seen: Array<{ tool: string; input: unknown; existed: boolean }> = [];
    const r = await rig('openai-chat', { host: { beforeTool: (tool, input) => { seen.push({ tool, input, existed: fs.existsSync(path.join(cwd, 'a.txt')) }); } } });
    rigs.push(r);
    r.push({ toolCalls: [write] }, { text: 'ok' });
    const res = await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
    expect(seen).toEqual([{ tool: 'Write', input: { file_path: 'a.txt', content: 'hello' }, existed: false }]);
    expect(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toBe('hello');
    expect(types(res.events)).not.toContain('before_tool');
    expect(types(r.live)).not.toContain('before_tool');
  });

  it('is not called for a call a read-only policy refuses', async () => {
    const seen: string[] = [];
    const r = await rig('openai-chat', { host: { beforeTool: (tool) => { seen.push(tool); } } });
    rigs.push(r);
    r.push({ toolCalls: [write] }, { text: 'ok' });
    await (await r.open({ cwd, policy: () => ({ mode: 'read-only', guards: [], allowShell: true }) })).turn('go');
    expect(seen).toEqual([]);
    expect(fs.existsSync(path.join(cwd, 'a.txt'))).toBe(false);
  });

  it('a throwing beforeTool does not stop the tool', async () => {
    const r = await rig('openai-chat', { host: { beforeTool: () => { throw new Error('nope'); } } });
    rigs.push(r);
    r.push({ toolCalls: [write] }, { text: 'ok' });
    await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
    expect(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toBe('hello');
  });
});
