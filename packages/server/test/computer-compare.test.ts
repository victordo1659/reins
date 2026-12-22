import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error a plain script with no types
import { main, readLog, toRow } from './computer-compare.mjs';

// Nothing here starts Reins, a form or a driver: `spawn` is a spy, and the homes are temp folders.
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function home(off?: string[]): string {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-compare-'));
  made.push(h);
  fs.mkdirSync(path.join(h, '.reins'));
  if (off) fs.writeFileSync(path.join(h, '.reins', 'disabled-mods.json'), JSON.stringify(off));
  return h;
}

async function run(extra: string[], o: { old?: string; new?: string } = {}) {
  const lines: string[] = [];
  const spawn = vi.fn(() => { throw new Error('started'); });
  const argv = ['--old-home', o.old ?? home(), '--new-home', o.new ?? home(['+cua-driver']), '--model', 'm1', '--engine', 'e1', '--cap', '1', ...extra];
  const code = await main(argv, { spawn, out: (s: string) => lines.push(s), err: (s: string) => lines.push(s) });
  return { code, text: lines.join('\n'), spawn };
}

describe('computer-compare', () => {
  it('without --go it only says what it would do', async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    expect(r.spawn).not.toHaveBeenCalled();
    expect(r.text).toContain('30 runs');
    expect(r.text).toContain('Nothing was started');
  });

  it('refuses the same home twice', async () => {
    const h = home(['+cua-driver']);
    const r = await run(['--go'], { old: h, new: h.toUpperCase() === h ? h : path.join(h, '.') });
    expect(r.code).toBe(1);
    expect(r.text).toContain('two different homes');
    expect(r.spawn).not.toHaveBeenCalled();
  });

  it.each(['old', 'new'] as const)('refuses when a server runs in the %s home', async (side) => {
    const h = home(side === 'new' ? ['+cua-driver'] : []);
    fs.writeFileSync(path.join(h, '.reins', 'serve.lock'), JSON.stringify({ pid: process.pid, port: 1, token: 't' }));
    const r = await run(['--go'], { [side]: h });
    expect(r.code).toBe(1);
    expect(r.text).toContain('A Reins server is running');
    expect(r.spawn).not.toHaveBeenCalled();
  });

  it('refuses when the mod is not on in the new home only', async () => {
    for (const o of [{ new: home() }, { old: home(['+cua-driver']) }]) {
      const r = await run([], o);
      expect(r.code).toBe(1);
      expect(r.text).toContain('cua-driver');
    }
  });

  it('refuses the owner\'s own home', async () => {
    const r = await run([], { old: os.homedir() });
    expect(r.code).toBe(1);
    expect(r.text).toContain('your own home');
  });

  it('refuses --go before the driver is downloaded', async () => {
    const r = await run(['--go']);
    expect(r.code).toBe(1);
    expect(r.text).toContain('not downloaded');
    expect(r.spawn).not.toHaveBeenCalled();
  });

  it('a made-up log gives the right row', () => {
    const usage = (input: number, output: number) => ({ model: 'm1', input, output, cacheRead: 10, cacheWrite: 5 });
    const call = (name: string, args: unknown = {}) => ({ type: 'tool_call', id: 'x', name, args });
    const log = [
      { t: 'msg', role: 'user', blocks: [{ type: 'text', text: 'go' }] },
      { t: 'msg', role: 'assistant', blocks: [call('computer'), call('reins_find')], usage: usage(100, 20) },
      { t: 'msg', role: 'assistant', blocks: [call('reins_call', { id: 'computer' }), call('reins_call', { id: 'web_fetch' })], usage: usage(200, 30) },
      { t: 'usage', ...usage(1, 2) },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n{torn';
    const one = readLog(log);
    expect(one).toEqual({ calls: 2, input: 346, output: 52 });
    const row = toRow('add', 'new', [
      { ok: true, seconds: 10, ...one },
      { ok: false, seconds: 21, calls: 4, input: 354, output: 48 },
    ]);
    expect(row).toEqual({ task: 'add', side: 'new', success: '1/2', calls: 3, input: 350, output: 50, seconds: 15.5 });
  });
});
