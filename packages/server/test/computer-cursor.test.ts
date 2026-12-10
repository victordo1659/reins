// W33 C4: the agent cursor. The glide math runs anywhere; the window test uses the real helper (win32 only).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { createHolds } from '../src/holds.js';
import activate from '../src/mods/computer/index.js';
import { ease, FRAME_MS, glideMs, glidePath } from '../src/mods/computer/cursor.js';
import { SETTINGS } from '../src/settings.js';
import type { Helper } from '../src/mods/computer/helper.js';

const made = vi.hoisted(() => [] as Helper[]);
vi.mock('../src/mods/computer/helper.js', async (orig) => {
  const a = await orig<typeof import('../src/mods/computer/helper.js')>();
  return { ...a, createHelper: (o: Parameters<typeof a.createHelper>[0]) => { const h = a.createHelper(o); made.push(h); return h; } };
});

describe('the cursor glide path', () => {
  it('eases: slow at both ends, half way at the middle', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(0.1)).toBeLessThan(0.1);
    expect(ease(0.9)).toBeGreaterThan(0.9);
  });
  it('takes 150 to 250 ms, longer for a longer way', () => {
    expect(glideMs({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeGreaterThanOrEqual(150);
    expect(glideMs({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeLessThan(glideMs({ x: 0, y: 0 }, { x: 1000, y: 0 }));
    expect(glideMs({ x: 0, y: 0 }, { x: 99999, y: 0 })).toBe(250);
  });
  it('walks from the last spot to the target in order, ending exactly on it', () => {
    const p = glidePath({ x: 100, y: 100 }, { x: 900, y: 500 });
    expect(p.length).toBeGreaterThan(8);
    expect(p.length * FRAME_MS).toBeLessThanOrEqual(250 + FRAME_MS);
    expect(p[p.length - 1]).toEqual({ x: 900, y: 500 });
    for (let i = 1; i < p.length; i++) { expect(p[i]!.x).toBeGreaterThanOrEqual(p[i - 1]!.x); expect(p[i]!.y).toBeGreaterThanOrEqual(p[i - 1]!.y); }
    expect(p[0]!.x - 100).toBeLessThan(p[Math.floor(p.length / 2)]!.x - p[Math.floor(p.length / 2) - 1]!.x); // slow start
  });
  it('goes backwards and across negative coordinates (a monitor left of the main one)', () => {
    const p = glidePath({ x: 50, y: 50 }, { x: -1800, y: -20 });
    expect(p[p.length - 1]).toEqual({ x: -1800, y: -20 });
    expect(p.every((q) => q.x <= 50 && q.x >= -1800)).toBe(true);
  });
  it('has no path to walk when it is already there', () => {
    expect(glidePath({ x: 5, y: 6 }, { x: 5, y: 6 })).toEqual([{ x: 5, y: 6 }]);
  });
});

describe('the computer.cursor setting', () => {
  it('is a boolean', () => {
    const ok = SETTINGS['computer.cursor'];
    expect(ok.default).toBe(true);
    expect(ok.valid(true)).toBe(true);
    expect(ok.valid(false)).toBe(true);
    expect(ok.valid('on')).toBe(false);
  });
});

const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);
const holds = createHolds();
const closers: Array<() => void> = [];
const WDA_EXCLUDEFROMCAPTURE = 0x11;
let cursorOn = true;

const ctx: ToolRunCtx = {
  cwd: os.tmpdir(), sessionId: 'cur1', home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => true,
  setting: (k: string) => ({ 'computer.maxWidth': 1366, 'computer.cursor': cursorOn, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
  stopChat: () => {}, lastUserSeq: () => 0,
  hold: (name: string, words: string, stop: () => void) => holds.hold('cur1', 'chat cur1', name, words, stop),
} as unknown as ToolRunCtx;
const helper = () => made[made.length - 1]!; // the last chat to close ends the helper, so a later test gets a new one
const info = async () => helper().call('cursorInfo');

afterEach(() => { for (const f of closers.splice(0)) f(); cursorOn = true; });
// these moves use the real pointer on purpose (delivery foreground; a background move with no window lands on whatever is under the point): it goes back at the end
let own: { x: number; y: number } | undefined;
beforeAll(async () => { if (win && process.env.REINS_REAL_DESKTOP === '1') { const h = (await vi.importActual<typeof import('../src/mods/computer/helper.js')>('../src/mods/computer/helper.js')).createHelper({ env: () => process.env }); const m = await h.call('mouse'); own = { x: m.x as number, y: m.y as number }; h.stop(); } });
afterAll(async () => { if (own) await helper().call('move', own); made.forEach((h) => h.stop()); });

describe.skipIf(!win || process.env.REINS_REAL_DESKTOP !== '1')('the cursor window', () => {
  it('is there while acting: top-most, click-through, no-activate, out of screenshots, at the target; gone after the hold ends', async () => {
    const at = { x: 400, y: 300 };
    await tool.run({ action: 'move', ...at, delivery: 'foreground' }, ctx);
    const i = await info();
    expect(i.exists).toBe(true);
    expect(i.visible).toBe(true);
    expect(i.topmost).toBe(true);
    expect(i.clickThrough).toBe(true);
    expect(i.noActivate).toBe(true);
    expect(i.affinity).toBe(WDA_EXCLUDEFROMCAPTURE);
    // the arrow's tip is on the target (no screenshot was taken, so the tool's map is 1:1)
    expect([(i.x as number) + (i.hotX as number), (i.y as number) + (i.hotY as number)]).toEqual([at.x, at.y]);
    // the arrow is drawn there, yet a capture does not see it
    const px = (i.x as number) + (i.hotX as number) + 3, py = (i.y as number) + (i.hotY as number) + 10;
    expect((await helper().call('sample', { x: px, y: py })).rgb).not.toBe('d39a5a');
    await helper().call('hold', { on: false }); // the hold ends (the helper stays up)
    expect((await info()).exists).toBe(false);
  }, 60_000);

  it('hides on its own after about 2 s idle', async () => {
    await tool.run({ action: 'move', x: 420, y: 320, delivery: 'foreground' }, ctx);
    expect((await info()).visible).toBe(true);
    await sleep(2600);
    expect((await info()).visible).toBe(false);
  }, 60_000);

  it('is not made when computer.cursor is off', async () => {
    cursorOn = false;
    await tool.run({ action: 'move', x: 430, y: 330, delivery: 'foreground' }, ctx);
    expect((await info()).exists).toBe(false);
  }, 60_000);
});
