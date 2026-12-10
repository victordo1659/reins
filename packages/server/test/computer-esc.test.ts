// W33 C3: the Esc lock, through the tool and the real helper (win32 only). The helper's test door `fakeEsc` stands in for a user's
// Esc (a key sent by a test has the injected flag, which the hook ignores on purpose).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { createHolds } from '../src/holds.js';
import { alive } from './helpers.js';
import activate from '../src/mods/computer/index.js';
import type { Helper } from '../src/mods/computer/helper.js';

const made = vi.hoisted(() => [] as Helper[]);
vi.mock('../src/mods/computer/helper.js', async (orig) => {
  const a = await orig<typeof import('../src/mods/computer/helper.js')>();
  return { ...a, createHelper: (o: Parameters<typeof a.createHelper>[0]) => { const h = a.createHelper(o); made.push(h); return h; } };
});

const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
process.env.REINS_TEST = '1';

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);
const holds = createHolds();
const closers: Array<() => void> = [];
const stops: string[] = [];

const ctxOf = (id: string, seq: { user: number }): ToolRunCtx => ({
  cwd: os.tmpdir(), sessionId: id, home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => true,
  setting: (k: string) => ({ 'computer.maxWidth': 1366, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
  stopChat: () => { stops.push(id); },
  lastUserSeq: () => seq.user,
  hold: (name: string, words: string, stop: () => void) => holds.hold(id, `chat ${id}`, name, words, stop),
}) as unknown as ToolRunCtx;
const move = (ctx: ToolRunCtx) => tool.run({ action: 'move', x: 300, y: 300, delivery: 'foreground' }, ctx) as Promise<string>;
const helper = () => made[0]!;

afterEach(() => { for (const f of closers.splice(0)) f(); stops.length = 0; });
// the move above is foreground, on purpose (it is the held action the Esc stops): the real pointer goes back at the end
let own: { x: number; y: number } | undefined;
beforeAll(async () => { if (win && process.env.REINS_REAL_DESKTOP === '1') { const h = (await vi.importActual<typeof import('../src/mods/computer/helper.js')>('../src/mods/computer/helper.js')).createHelper({ env: () => process.env }); const m = await h.call('mouse'); own = { x: m.x as number, y: m.y as number }; h.stop(); } });
afterAll(async () => { if (own) await helper()?.call('move', own); helper()?.stop(); });

describe.skipIf(!win || process.env.REINS_REAL_DESKTOP !== '1')('the Esc lock', () => {
  it('Esc stops the chat and refuses the next call; a wake does not lift it, a user message does', async () => {
    const seq = { user: 5 };
    const c = ctxOf('esc1', seq);
    await move(c); // takes the computer; the Esc watch is on
    await helper().call('fakeEsc');
    await expect(move(c)).rejects.toThrow('The user pressed Esc to take the computer back');
    expect(stops).toEqual(['esc1']);
    // a wake turn writes a message by 'reins': lastUserSeq does not move, so the lock stays
    await expect(move(c)).rejects.toThrow('The user pressed Esc');
    await expect(tool.run({ action: 'windows' }, c)).rejects.toThrow('The user pressed Esc');
    seq.user = 9; // the user wrote
    await expect(move(c)).resolves.toContain('Move the pointer');
  }, 60_000);

  it('the watch ignores an Esc when the computer is not held', async () => {
    await helper().call('hold', { on: false });
    await helper().call('fakeEsc');
    expect((await helper().call('esc')).pressed).toBe(false);
  }, 30_000);

  it('the Esc watch goes with the helper when its stdin closes', async () => {
    const pid = (await helper().call('ping')).pid as number;
    await helper().call('hold', { on: true });
    helper().stop();
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
    expect(alive(pid)).toBe(false);
  }, 30_000);
});
