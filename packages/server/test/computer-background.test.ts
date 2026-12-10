// W33 C5: background delivery on real windows. OPT-IN: REINS_REAL_DESKTOP=1. It opens a small WinForms window and Notepad, and the last test moves
// the real mouse on purpose. Do not run it while someone is using the PC.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { createHolds } from '../src/holds.js';
import { until } from './helpers.js';
import { closeNotepad, openNotepad } from './computer-desktop.js';
import activate from '../src/mods/computer/index.js';
import { createHelper } from '../src/mods/computer/helper.js';
import { loopTmp } from './loop-harness.js';

const real = process.platform === 'win32' && process.env.REINS_REAL_DESKTOP === '1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Win = { hwnd: number; title: string; pid: number; process: string };
type El = { index: number; name: string; type: string; invoke: boolean; value: string | null; x: number; y: number; w: number; h: number };

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);
const holds = createHolds();
const closers: Array<() => void> = [];
const ctx = (): ToolRunCtx => ({
  cwd: os.tmpdir(), sessionId: 'bg1', home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => false,
  setting: (k: string) => ({ 'computer.maxWidth': 1366, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f), stopChat: () => {}, lastUserSeq: () => 0,
  hold: (name: string, words: string, stop: () => void) => holds.hold('bg1', 'chat bg1', name, words, stop),
}) as unknown as ToolRunCtx;

const probe = createHelper({ env: () => process.env });
const pids: number[] = [];
afterEach(() => { for (const f of closers.splice(0)) f(); });
afterAll(() => { probe.stop(); for (const p of pids) spawnSync('taskkill', ['/PID', String(p), '/F'], { stdio: 'ignore' }); });

const list = async () => (await probe.call('windows')).windows as Win[];
const spot = async () => { const m = await probe.call('mouse'); return { x: m.x, y: m.y }; };
const front = async () => (await probe.call('foreground')).hwnd as number;
const els = async (hwnd: number) => (await probe.call('elements', { hwnd })).elements as El[];
const center = (e: El) => ({ x: e.x + Math.round(e.w / 2), y: e.y + Math.round(e.h / 2) });

async function waitWindow(match: (w: Win) => boolean, before: Set<number>): Promise<Win> {
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    const w = (await list()).find((x) => !before.has(x.hwnd) && match(x));
    if (w) { await sleep(800); return w; }
  }
  throw new Error('window did not open');
}

/** A form with a text box and a button; the button writes the marker file. TopMost: a WinForms button asks WindowFromPoint on the button-up, so a posted click on a covered form does nothing. */
async function openForm(dir: string): Promise<{ win: Win; marker: string }> {
  const marker = path.join(dir, 'clicked.txt');
  const script = path.join(dir, 'form.ps1');
  fs.writeFileSync(script, [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$f = New-Object Windows.Forms.Form; $f.Text = "ReinsBgTest"; $f.Width = 420; $f.Height = 220; $f.TopMost = $true',
    '$t = New-Object Windows.Forms.TextBox; $t.Left = 20; $t.Top = 20; $t.Width = 300; $f.Controls.Add($t)',
    '$b = New-Object Windows.Forms.Button; $b.Text = "Press"; $b.Left = 20; $b.Top = 70; $b.Add_Click({ Set-Content -Path $env:BG_MARK -Value clicked }); $f.Controls.Add($b)',
    '[Windows.Forms.Application]::Run($f)',
  ].join('\n'));
  const before = new Set((await list()).map((w) => w.hwnd));
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: 'ignore', env: { ...process.env, BG_MARK: marker }, windowsHide: false });
  pids.push(p.pid!);
  return { win: await waitWindow((w) => w.title === 'ReinsBgTest', before), marker };
}

describe.skipIf(!real)('background delivery on real windows', () => {
  it('a button click and typing by UI Automation leave the real mouse and the front window alone', async () => {
    const dir = loopTmp('bg-form-');
    const { win, marker } = await openForm(dir);
    try {
      const all = await els(win.hwnd);
      const button = all.find((e) => e.type === 'Button' && e.name === 'Press')!;
      const edit = all.find((e) => e.type === 'Edit')!;
      expect(button).toBeDefined();
      const mouse = await spot(), fg = await front();
      await probe.call('uia', { kind: 'click', hwnd: win.hwnd, ...center(button), button: 'left' }).then((r) => expect(r.done).toBe(true));
      await until(() => fs.existsSync(marker), 5000);
      expect((await probe.call('uia', { kind: 'type', hwnd: win.hwnd, text: 'abc' })).done).toBe(true);
      expect((await els(win.hwnd)).find((e) => e.type === 'Edit')!.value).toBe('abc');
      expect(await spot()).toEqual(mouse);
      expect(await front()).toBe(fg);
      expect(edit).toBeDefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);

  it('a posted click and posted characters reach a plain Win32 control, and the real mouse and front window stay', async () => {
    const dir = loopTmp('bg-post-');
    const { win, marker } = await openForm(dir);
    try {
      const button = (await els(win.hwnd)).find((e) => e.type === 'Button' && e.name === 'Press')!;
      const mouse = await spot(), fg = await front();
      expect((await probe.call('post', { kind: 'click', hwnd: win.hwnd, ...center(button), button: 'left' })).done).toBe(true);
      await until(() => fs.existsSync(marker), 5000);
      // the click gave the button the keyboard focus: a posted click on the text box moves it, then the characters go there
      const edit = (await els(win.hwnd)).find((e) => e.type === 'Edit')!;
      expect((await probe.call('post', { kind: 'click', hwnd: win.hwnd, ...center(edit), button: 'left' })).done).toBe(true);
      expect((await probe.call('post', { kind: 'type', hwnd: win.hwnd, text: 'xyz' })).done).toBe(true);
      await sleep(300);
      expect((await els(win.hwnd)).find((e) => e.type === 'Edit')!.value).toContain('xyz');
      expect(await spot()).toEqual(mouse);
      expect(await front()).toBe(fg);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);

  it('the tool types into Notepad in the background', async () => {
    const np = await openNotepad(probe);
    const mouse = await spot(), fg = await front();
    try {
      const r = await tool.run({ action: 'type', text: 'W33 background', window: String(np.hwnd) }, ctx());
      expect(String(r)).toContain('Type "W33 background"');
      await sleep(500);
      const doc = (await els(np.hwnd)).find((e) => e.type === 'Document' || e.type === 'Edit');
      expect(doc?.value ?? '').toContain('W33 background');
      expect(await spot()).toEqual(mouse);
      expect(await front()).toBe(fg);
    } finally {
      await closeNotepad(probe, np, fg);
    }
  }, 120_000);

  // Win11 Notepad is a RichEdit app (RichEditD2DPT). Both paths land there for real; only the UI Automation one used to pull Notepad to the front.
  it('Notepad takes posted characters and UI Automation text, and neither changes the front window', async () => {
    const np = await openNotepad(probe);
    const mouse = await spot(), fg = await front();
    try {
      expect((await probe.call('post', { kind: 'type', hwnd: np.hwnd, text: 'POST' })).done).toBe(true);
      await sleep(400);
      expect((await probe.call('uia', { kind: 'type', hwnd: np.hwnd, text: 'UIA' })).done).toBe(true);
      await sleep(400);
      const doc = (await els(np.hwnd)).find((e) => e.type === 'Document' || e.type === 'Edit');
      expect(doc?.value).toBe('POSTUIA');
      expect(await spot()).toEqual(mouse);
      expect(await front()).toBe(fg);
    } finally {
      await closeNotepad(probe, np, fg);
    }
  }, 120_000);

  it('a foreground click puts the user\'s pointer back', async () => {
    const dir = loopTmp('bg-fg-');
    const { win, marker } = await openForm(dir);
    try {
      const button = (await els(win.hwnd)).find((e) => e.type === 'Button' && e.name === 'Press')!;
      const own = await spot(); // the real pointer: put back at the end
      await probe.call('move', { x: 5, y: 5 }); // the user's pointer, far from the button
      const mouse = await spot();
      expect(mouse).toEqual({ x: 5, y: 5 });
      try {
        await tool.run({ action: 'click', ...center(button), delivery: 'foreground' }, ctx());
        await until(() => fs.existsSync(marker), 5000);
        expect(await spot()).toEqual(mouse);
      } finally {
        await probe.call('move', own);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);
});
