// W33 C3: the overlay and the Esc lock, through the tool and the real helper (win32 only). The helper's test door `fakeEsc` stands in for a user's
// Esc (a key sent by a test has the injected flag, which the hook ignores on purpose).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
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
const AMBER = 'ffa000';

const ctxOf = (id: string, seq: { user: number }): ToolRunCtx => ({
  cwd: os.tmpdir(), sessionId: id, home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => true,
  setting: (k: string) => ({ 'computer.maxWidth': 1366, 'computer.overlay': true, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
  stopChat: () => { stops.push(id); },
  lastUserSeq: () => seq.user,
  hold: (name: string, words: string, stop: () => void) => holds.hold(id, `chat ${id}`, name, words, stop),
}) as unknown as ToolRunCtx;
const move = (ctx: ToolRunCtx) => tool.run({ action: 'move', x: 300, y: 300 }, ctx) as Promise<string>;
const helper = () => made[0]!;
const rgbAt = async (x: number, y: number) => (await helper().call('sample', { x, y })).rgb as string;

afterEach(() => { for (const f of closers.splice(0)) f(); stops.length = 0; });
afterAll(() => helper()?.stop());

describe.skipIf(!win)('the overlay and the Esc lock', () => {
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
    await helper().call('overlay', { on: false });
    await helper().call('fakeEsc');
    expect((await helper().call('esc')).pressed).toBe(false);
  }, 30_000);

  it('the overlay is up while held and is not in a screenshot', async () => {
    const c = ctxOf('ov1', { user: 0 });
    await move(c);
    const t0 = Date.now();
    const r = await helper().call('overlay', { on: true, show: true });
    const ms = Date.now() - t0;
    console.log(`overlay start: ${ms} ms`);
    expect(r.windows as number).toBeGreaterThan(0);
    const b = r.banner as { x: number; y: number; w: number; h: number };
    // the banner is amber on screen, but the capture sees what is behind it
    expect(await rgbAt(b.x + 3, b.y + 3)).not.toBe(AMBER);
  }, 60_000);

  it('the overlay goes with the helper when its stdin closes', async () => {
    const pid = (await helper().call('ping')).pid as number;
    await helper().call('overlay', { on: true, show: true });
    helper().stop();
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
    expect(alive(pid)).toBe(false);
  }, 30_000);
});
