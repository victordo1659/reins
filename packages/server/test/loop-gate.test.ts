// W27 T3 (spec 3.1 design 2): `beforeTools` is awaited once per tool batch, before any hook or tool runs, and a Stop does not wait for it.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

const policy = () => ({ mode: 'write' as const, guards: [], allowShell: true });
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const make = async (host = {}) => {
  const r = await rig('anthropic-messages', { strictPairs: true, host });
  rigs.push(r);
  return r;
};
const write = (id: string, file: string) => ({ id, name: 'Write', args: JSON.stringify({ file_path: file, content: 'X' }) });
const latch = () => {
  let open!: () => void;
  const p = new Promise<void>((ok) => { open = ok; });
  return { p, open };
};
const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  return ok();
};

describe('beforeTools', () => {
  it('a Write does not write before the latch opens, and does after', async () => {
    const cwd = loopTmp('reins-lg-');
    const file = path.join(cwd, 'a.txt');
    const l = latch();
    const beforeTools = vi.fn(() => l.p);
    const r = await make();
    r.push({ toolCalls: [write('a', 'a.txt')] }, { text: 'done' });
    const s = await r.open({ cwd, policy, beforeTools });
    const turn = s.turn('go');
    expect(await until(() => beforeTools.mock.calls.length === 1)).toBe(true);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(fs.existsSync(file)).toBe(false);
    l.open();
    await turn;
    expect(fs.readFileSync(file, 'utf8')).toBe('X');
  });

  it('a PreToolUse hook runs only after the latch', async () => {
    const l = latch();
    const pre = vi.fn(async () => undefined);
    const r = await make({ preTool: pre });
    r.push({ toolCalls: [write('a', 'a.txt')] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lg-'), policy, beforeTools: () => l.p });
    const turn = s.turn('go');
    await new Promise((ok) => setTimeout(ok, 150));
    expect(pre).not.toHaveBeenCalled();
    l.open();
    await turn;
    expect(pre).toHaveBeenCalledTimes(1);
  });

  it('awaited once per tool batch, and a turn with no tools never asks', async () => {
    const cwd = loopTmp('reins-lg-');
    const beforeTools = vi.fn(async () => {});
    const r = await make();
    r.push({ toolCalls: [write('a', 'a.txt'), write('b', 'b.txt')] }, { toolCalls: [write('c', 'c.txt')] }, { text: 'done' });
    const s = await r.open({ cwd, policy, beforeTools });
    await s.turn('go');
    expect(beforeTools).toHaveBeenCalledTimes(2);
    const q = await make();
    q.push({ text: 'plain' });
    const none = vi.fn(async () => {});
    const s2 = await q.open({ cwd, policy, beforeTools: none });
    await s2.turn('hi');
    expect(none).not.toHaveBeenCalled();
  });

  it('a Stop during the gate ends the turn without waiting for the latch, and nothing is written', async () => {
    const cwd = loopTmp('reins-lg-');
    const l = latch();
    let asked = 0;
    const r = await make();
    r.push({ toolCalls: [write('a', 'a.txt')] });
    const s = await r.open({ cwd, policy, beforeTools: () => { asked++; return l.p; } });
    const turn = s.turn('go');
    expect(await until(() => asked === 1)).toBe(true);
    const at = Date.now();
    await s.interrupt();
    const res = await turn;
    expect(Date.now() - at).toBeLessThan(1000);
    expect(res.text).toBe('');
    expect(fs.existsSync(path.join(cwd, 'a.txt'))).toBe(false);
    l.open();
  });

  it('a gate that throws lets the tools run (the host keeps its own why row)', async () => {
    const cwd = loopTmp('reins-lg-');
    const r = await make();
    r.push({ toolCalls: [write('a', 'a.txt')] }, { text: 'done' });
    const s = await r.open({ cwd, policy, beforeTools: async () => { throw new Error('boom'); } });
    await s.turn('go');
    expect(fs.existsSync(path.join(cwd, 'a.txt'))).toBe(true);
    expect(toolResults(r.fake.requests[1]!.body)).toHaveLength(1);
  });
});
