// W33 C1: the computer helper against a real Notepad (win32 only). Plain processes, no server boot.
import { afterAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseShell } from '../src/loop/shell.js';
import { alive, until } from './helpers.js';
import { loopTmp } from './loop-harness.js';
import { createHelper } from '../src/mods/computer/helper.js';

const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Win = { hwnd: number; title: string; pid: number; process: string; w: number };
type El = { index: number; name: string; type: string; invoke: boolean; value: string | null; x: number; y: number; w: number; h: number };

const helper = createHelper({ env: () => process.env });
afterAll(() => helper.stop());

/** The JPEG's width and height from its SOF marker. */
function jpegSize(b: Buffer) {
  expect([b[0], b[1]]).toEqual([0xff, 0xd8]);
  for (let i = 2; i < b.length; ) {
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('no SOF');
}

describe.skipIf(!win)('the computer helper', () => {
  it.skipIf(process.env.REINS_REAL_DESKTOP !== '1')('drives Notepad: windows, focus, type, elements, screenshot, keys', async () => {
    const list = async () => ((await helper.call('windows')).windows as Win[]);
    const before = new Set((await list()).map((w) => w.hwnd));
    spawn('notepad.exe', [], { stdio: 'ignore', detached: true }).unref();
    let np: Win | undefined;
    for (let i = 0; i < 100 && !np; i++) {
      await sleep(200);
      np = (await list()).find((w) => !before.has(w.hwnd) && /notepad/i.test(w.process));
    }
    expect(np, 'notepad window').toBeDefined();
    const hwnd = np!.hwnd;
    try {
      expect(np!.title.length).toBeGreaterThan(0);
      expect((await helper.call('elevated', { pid: np!.pid })).blocked).toBe(false);
      await sleep(800);
      expect((await helper.call('focus', { hwnd })).focused).toBe(true);
      // the page may hold a restored session: clear it first, then type
      // Notepad loads the restored session after its window shows and drops keys until then, so the clear is tried again until it holds.
      let got = '';
      for (let i = 0; i < 5 && got !== 'x'; i++) {
        await helper.call('keys', { keys: 'ctrl+a' });
        await helper.call('type', { text: 'x' });
        got = await valueOf(hwnd, 'x');
      }
      expect(got).toBe('x');
      // The é word comes last: Notepad's autocorrect turns "héllo " into "hello " at the space (the helper sends the é right).
      await helper.call('keys', { keys: 'ctrl+a' });
      await helper.call('type', { text: 'W33 héllo' });
      expect(await valueOf(hwnd, 'W33 héllo')).toBe('W33 héllo');

      const t0 = Date.now();
      const shot = await helper.call('screenshot', { hwnd, maxWidth: 300 });
      const ms = Date.now() - t0;
      const jpg = Buffer.from(shot.jpeg as string, 'base64');
      const size = jpegSize(jpg);
      expect(size.w).toBeLessThanOrEqual(300);
      expect(size.w).toBe(shot.width);
      expect(shot.scale as number).toBeLessThan(1);
      console.log(`screenshot of a window: ${ms} ms, ${jpg.length} bytes`);

      const full = await helper.call('screenshot', { maxWidth: 1366 });
      expect(jpegSize(Buffer.from(full.jpeg as string, 'base64')).w).toBeLessThanOrEqual(1366);
      const scr = await helper.call('screen');
      expect(scr.w as number).toBeGreaterThan(0);
      expect(typeof full.originX).toBe('number');

      // Mark draws on a jpeg and gives a jpeg back
      const marked = await helper.call('mark', { jpeg: shot.jpeg, px: 20, py: 20, rx: 5, ry: 5, rw: 60, rh: 40 });
      expect(jpegSize(Buffer.from(marked.jpeg as string, 'base64')).w).toBe(size.w);
    } finally {
      await close(hwnd, np!.pid);
    }
  }, 120_000);

  /** The text of the window's Edit or Document, read again until it holds `want` (the app takes the keys a moment after SendInput returns). */
  async function valueOf(hwnd: number, want: string): Promise<string> {
    let v = '';
    for (let i = 0; i < 25; i++) {
      const els = (await helper.call('elements', { hwnd })).elements as El[];
      v = els.find((e) => (e.type === 'Edit' || e.type === 'Document') && e.value)?.value ?? '';
      if (v.includes(want)) break;
      await sleep(200);
    }
    return v;
  }

  /** Alt+F4, then the "Don't save" button by Invoke when a card asks; a stuck window is ended by pid. */
  async function close(hwnd: number, pid: number) {
    try {
      await helper.call('keys', { keys: 'alt+f4' });
      await sleep(700);
      const wins = (await helper.call('windows')).windows as Win[];
      const dlg = wins.find((w) => w.pid === pid) ?? { hwnd };
      const els = (await helper.call('elements', { hwnd: dlg.hwnd })).elements as El[];
      const dont = els.find((e) => /don.?t save/i.test(e.name) && e.invoke);
      if (dont) await helper.call('invoke', { hwnd: dlg.hwnd, index: dont.index });
      await sleep(500);
    } catch { /* the pid kill below is the last word */ }
    if (alive(pid)) spawnSync('taskkill', ['/PID', String(pid), '/F'], { stdio: 'ignore' });
  }

  // Run bare (no holder), so only the helper's own EOF exit can end it.
  it('a helper whose stdin ends exits within 2 s', async () => {
    const sh = chooseShell('win32', fs.existsSync, process.env.SystemRoot ?? 'C:\\Windows')!;
    const script = fileURLToPath(new URL('../src/mods/computer/helper.ps1', import.meta.url));
    const t0 = Date.now();
    const p = spawn(sh.file, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    try {
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.stdin.write('{"id":1,"op":"ping"}\n');
      await until(() => out.includes('\n'), 30_000);
      console.log(`helper first call: ${Date.now() - t0} ms`);
      expect(JSON.parse(out)).toMatchObject({ id: 1, ok: true });
      const ended = new Promise<void>((r) => p.on('close', () => r()));
      p.stdin.end();
      await Promise.race([ended, sleep(2000).then(() => { throw new Error('the helper outlived its stdin'); })]);
    } finally {
      if (p.exitCode === null) spawnSync('taskkill', ['/PID', String(p.pid), '/F'], { stdio: 'ignore' });
    }
  }, 60_000);

  it('stop ends the helper', async () => {
    const h = createHelper({ env: () => process.env });
    const pid = (await h.call('ping')).pid as number;
    expect(alive(pid)).toBe(true);
    h.stop();
    await until(() => !alive(pid), 5000);
  }, 30_000);

  it('a bad request answers an error and the helper lives on', async () => {
    await expect(helper.call('nope')).rejects.toThrow(/Unknown op/);
    expect((await helper.call('ping')).pid).toBeTypeOf('number');
  }, 30_000);

  it('a hard kill of the server leaves no helper', async () => {
    const dir = loopTmp('computer-kill-');
    try {
      const pidFile = path.join(dir, 'pid.txt');
      const mod = pathToFileURL(path.resolve(__dirname, '../src/mods/computer/helper.ts')).href;
      const script = path.join(dir, 'server.mts');
      fs.writeFileSync(script, `import fs from 'node:fs'; import { createHelper } from ${JSON.stringify(mod)};\nconst h = createHelper({ env: () => process.env });\nconst r = await h.call('ping');\nfs.writeFileSync(process.argv[2]!, String(r.pid));\nsetInterval(() => {}, 1000);\n`);
      const vn = path.resolve(__dirname, '../../../node_modules/vite-node/vite-node.mjs');
      const fake = spawn(process.execPath, [vn, script, pidFile], { stdio: 'ignore', windowsHide: true });
      await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0, 60_000);
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      expect(alive(pid)).toBe(true);
      spawnSync('taskkill', ['/PID', String(fake.pid), '/F'], { stdio: 'ignore' }); // no /T: the server only
      await until(() => !alive(pid), 5000);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);
});
