// W33 C2: the computer tool through a fake chat ctx, against a real Notepad (win32 only): the flow, the card preview, the act-time window check,
// the fence, a saved key, one chat at a time.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { createHolds } from '../src/holds.js';
import { alive } from './helpers.js';
import activate from '../src/mods/computer/index.js';
import { createHelper } from '../src/mods/computer/helper.js';

const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Win = { hwnd: number; title: string; pid: number; process: string };

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);
const holds = createHolds();
const closers: Array<() => void> = [];
const stops: string[] = [];

interface CtxOpts { session?: string; fenced?: boolean; saved?: string; auto?: boolean }
const ctxOf = (o: CtxOpts = {}): ToolRunCtx => {
  const id = o.session ?? 'c1';
  return {
    cwd: os.tmpdir(), sessionId: id, home: os.tmpdir(), fenced: o.fenced, signal: new AbortController().signal,
    redact: (s: string) => s, has: (s: string) => !!o.saved && s.includes(o.saved), accepts: (m: string) => m === 'image/jpeg',
    putMedia: async (buf: Buffer, name: string) => ({ name, buf }) as never,
    setting: (k: string) => ({ 'computer.maxWidth': 1366, autoApprove: o.auto ?? false })[k],
    loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
    stopChat: () => { stops.push(id); },
    hold: (name: string, words: string, stop: () => void) => holds.hold(id, `chat ${id}`, name, words, stop),
  } as unknown as ToolRunCtx;
};
const call = async (ctx: ToolRunCtx, input: Record<string, unknown>) => {
  const r = await tool.run(input, ctx);
  return typeof r === 'string' ? { text: r, media: [] as Array<{ buf: Buffer }> } : (r as unknown as { text: string; media: Array<{ buf: Buffer }> });
};

const probe = createHelper({ env: () => process.env }); // the test's own eyes: window pids, for closing
afterEach(() => { for (const f of closers.splice(0)) f(); }); // every chat closes: its hold is freed
afterAll(() => probe.stop());
const list = async () => (await probe.call('windows')).windows as Win[];

async function openNotepad(): Promise<Win> {
  const before = new Set((await list()).map((w) => w.hwnd));
  spawn('notepad.exe', [], { stdio: 'ignore', detached: true }).unref();
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    const np = (await list()).find((w) => !before.has(w.hwnd) && /notepad/i.test(w.process));
    if (np) { await sleep(800); return np; }
  }
  throw new Error('no notepad window');
}
async function closeNotepad(w: Win) {
  try {
    await probe.call('focus', { hwnd: w.hwnd });
    await probe.call('keys', { keys: 'alt+f4' });
    await sleep(700);
    const dlg = (await list()).find((x) => x.pid === w.pid) ?? w;
    const els = ((await probe.call('elements', { hwnd: dlg.hwnd })).elements as Array<{ index: number; name: string; invoke: boolean }>);
    const dont = els.find((e) => /don.?t save/i.test(e.name) && e.invoke);
    if (dont) await probe.call('invoke', { hwnd: dlg.hwnd, index: dont.index });
    await sleep(500);
  } catch { /* the pid kill below is the last word */ }
  if (alive(w.pid)) spawnSync('taskkill', ['/PID', String(w.pid), '/F'], { stdio: 'ignore' });
}

describe.skipIf(!win || process.env.REINS_REAL_DESKTOP !== '1')('the computer tool', () => {
  it('is quiet for looking and asks for acting', () => {
    for (const a of ['screenshot', 'windows', 'elements', 'wait']) expect(tool.quiet!({ action: a })).toBe(true);
    for (const a of ['click', 'drag', 'move', 'scroll', 'type', 'key', 'focus']) expect(tool.quiet!({ action: a })).toBe(false);
    expect(tool.askKey).toBeUndefined();
  });

  it('drives Notepad: windows, focus, key, type, elements, screenshot', async () => {
    const np = await openNotepad();
    const c = ctxOf();
    try {
      expect((await call(c, { action: 'windows' })).text).toContain(String(np.hwnd));
      expect((await call(c, { action: 'focus', window: String(np.hwnd) })).text).toContain('to the front');
      // a restored session can open a "file not found" popup on top: its OK, by the tool
      const ok = /^\[(\d+)\] Button "OK"/m.exec((await call(c, { action: 'elements', window: String(np.hwnd) })).text);
      if (ok) await call(c, { action: 'click', element: Number(ok[1]) });
      let seen = '';
      for (let i = 0; i < 5 && !seen.includes('value="W33 tool"'); i++) { // Notepad drops keys while its session loads: again until it holds
        await call(c, { action: 'key', keys: 'ctrl+a' });
        await call(c, { action: 'type', text: 'W33 tool' });
        for (let j = 0; j < 10 && !seen.includes('value="W33 tool"'); j++) { await sleep(200); seen = (await call(c, { action: 'elements', window: String(np.hwnd) })).text; }
      }
      expect(seen).toContain('value="W33 tool"');
      const s = await call(c, { action: 'screenshot', window: String(np.hwnd), marks: true });
      expect(s.media).toHaveLength(1);
      expect([s.media[0]!.buf[0], s.media[0]!.buf[1]]).toEqual([0xff, 0xd8]);
      expect(s.text).toMatch(/top-left is screen pixel -?\d+,-?\d+ and it is scaled by/);
      const k = await call(c, { action: 'key', keys: 'end', capture_after: true });
      expect(k.media).toHaveLength(1);
    } finally {
      await closeNotepad(np);
    }
  }, 120_000);

  it('preview gives an image with the target marked', async () => {
    const np = await openNotepad();
    const c = ctxOf({ session: 'p1' });
    try {
      await call(c, { action: 'focus', window: String(np.hwnd) });
      const p = await tool.preview!({ action: 'type', text: 'hi' }, c);
      expect(p?.text).toMatch(/^Type "hi" in ".*Notepad"\.$/);
      expect([p?.media?.[0] as unknown as { buf: Buffer }].map((m) => [m.buf[0], m.buf[1]])[0]).toEqual([0xff, 0xd8]);
      expect(await tool.preview!({ action: 'screenshot' }, c)).toBeUndefined(); // looking has no card
    } finally {
      await closeNotepad(np);
    }
  }, 120_000);

  it('refuses when the window changed between the card and the act', async () => {
    const a = await openNotepad();
    const b = await openNotepad();
    const c = ctxOf({ session: 'chg' });
    try {
      await call(c, { action: 'focus', window: String(a.hwnd) });
      expect((await tool.preview!({ action: 'type', text: 'x' }, c))?.media).toHaveLength(1);
      expect((await probe.call('focus', { hwnd: b.hwnd })).focused).toBe(true); // the screen moved on while the card waited
      await expect(call(c, { action: 'type', text: 'x' })).rejects.toThrow('The screen changed since the card; take a new screenshot.');
      // a card for the front window now lets the act through
      expect(await tool.preview!({ action: 'key', keys: 'end' }, c)).toBeDefined();
      expect((await call(c, { action: 'key', keys: 'end' })).text).toContain('Press end');
    } finally {
      await closeNotepad(b);
      await closeNotepad(a);
    }
  }, 180_000);

  it('a fenced chat with auto-approve off cannot act, and with it on can', async () => {
    const fenced = ctxOf({ session: 'f1', fenced: true });
    await expect(call(fenced, { action: 'click', x: 5, y: 5 })).rejects.toThrow('this chat runs fenced');
    await expect(call(fenced, { action: 'key', keys: 'a' })).rejects.toThrow('this chat runs fenced');
    expect((await call(fenced, { action: 'windows' })).text.length).toBeGreaterThan(0); // looking is fine
    expect(holds.list().some((h) => h.sessionId === 'f1')).toBe(false);
    const ok = ctxOf({ session: 'f1', fenced: true, auto: true });
    await expect(call(ok, { action: 'move', x: 5, y: 5 })).resolves.toBeDefined();
  }, 60_000);

  it('does not type a saved key', async () => {
    const c = ctxOf({ session: 'k1', saved: 'sk-secret-123' });
    await expect(call(c, { action: 'type', text: 'my key sk-secret-123 here' })).rejects.toThrow('saved key');
  }, 30_000);

  it('one chat at a time holds the computer, and a stop releases and stops the chat', async () => {
    const one = ctxOf({ session: 'h1' });
    const two = ctxOf({ session: 'h2' });
    await call(one, { action: 'move', x: 6, y: 6 });
    expect(holds.list().find((h) => h.name === 'computer')).toMatchObject({ sessionId: 'h1', words: 'controlling the computer' });
    await expect(call(two, { action: 'move', x: 7, y: 7 })).rejects.toThrow(/Another chat \(chat h1\) is using the computer now\./);
    expect((await call(two, { action: 'windows' })).text.length).toBeGreaterThan(0); // looking is not held
    expect(holds.stop('computer')).toBe(true);
    expect(stops).toContain('h1');
    await expect(call(two, { action: 'move', x: 7, y: 7 })).resolves.toBeDefined();
    holds.stop('computer');
  }, 60_000);
});
