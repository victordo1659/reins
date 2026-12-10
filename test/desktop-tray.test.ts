import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { afterMain, loginItem, onBeforeQuit, onClose, readTray } from '../desktop/tray.mjs';

const pkg = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'));
const url = 'http://127.0.0.1:4310/#token=abc123';
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

describe('readTray', () => {
  it('reads true and false from the setting', async () => {
    expect(await readTray(url, answer({ 'desktop.tray': true }))).toBe(true);
    expect(await readTray(url, answer({ 'desktop.tray': false }))).toBe(false);
  });
  it('reads a failure, a refusal or odd text as the default, on', async () => {
    expect(await readTray(url, vi.fn(async () => { throw new Error('down'); }))).toBe(true);
    expect(await readTray(url, answer({}, false))).toBe(true);
    expect(await readTray(url, answer({}))).toBe(true);
    expect(await readTray('not a url', answer({ 'desktop.tray': false }))).toBe(true);
  });
  it('sends the token in a header, not in the address', async () => {
    const f = answer({ 'desktop.tray': true });
    await readTray(url, f);
    const [asked, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(asked).toBe('http://127.0.0.1:4310/api/restore/settings');
    expect(asked).not.toContain('abc123');
    expect(init.headers.authorization).toBe('Bearer abc123');
  });
});

describe('loginItem', () => {
  it('starts hidden at login on Windows and macOS', () => {
    for (const p of ['win32', 'darwin']) {
      expect(loginItem(true, p)).toEqual({ openAtLogin: true, args: ['--hidden'] });
      expect(loginItem(false, p)).toEqual({ openAtLogin: false, args: ['--hidden'] });
    }
  });
  it('has no login item on Linux', () => expect(loginItem(true, 'linux')).toBeUndefined());
});

describe('onClose', () => {
  it('hides when the tray is on', () => expect(onClose(true, false)).toBe('hide'));
  it('closes when the tray is off', () => expect(onClose(false, false)).toBe('close'));
  it('closes when quitting, tray or not', () => {
    expect(onClose(true, true)).toBe('close');
    expect(onClose(false, true)).toBe('close');
  });
});

describe('quitting', () => {
  it('exits with the code when the server failed, waits then quits when it ran or was already running', () => {
    expect(afterMain(1)).toBe('exit');
    expect(afterMain(0)).toBe('wait-then-quit');
  });
  it('Cmd+Q sets quitting so the close button does not hide the window', () => {
    let quitting = false;
    const handlers: Record<string, () => void> = {};
    onBeforeQuit({ on: (e: string, f: () => void) => { handlers[e] = f; } }, () => { quitting = true; });
    expect(quitting).toBe(false);
    handlers['before-quit']!();
    expect(quitting).toBe(true);
    expect(onClose(true, quitting)).toBe('close');
  });
});

describe('desktop package', () => {
  it('packs tray.mjs', () => expect(pkg.build.files).toContain('tray.mjs'));
});
