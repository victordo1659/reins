import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPicker, parsePickerOutput, pickerDll, pickerExit, pickFolder } from '../src/picker.js';
import { until } from './helpers.js';
import { tmpDir } from './http-helpers.js';

describe('parsePickerOutput', () => {
  it("'' and a bare BOM plus newline are null, never the server's own folder", () => {
    expect(parsePickerOutput('')).toBeNull();
    expect(parsePickerOutput('\uFEFF\r\n')).toBeNull();
    expect(parsePickerOutput('  \n')).toBeNull();
  });

  it('a path is trimmed, BOM-stripped and resolved (a trailing slash goes)', () => {
    const p = path.resolve('some', 'folder');
    expect(parsePickerOutput(`\uFEFF${p}\r\n`)).toBe(p);
    expect(parsePickerOutput(`${p}${path.sep}\n`)).toBe(p);
  });
});

describe('pickerExit', () => {
  it('0 is a path on every platform', () => {
    for (const p of ['win32', 'darwin', 'linux'] as const) expect(pickerExit(p, 0, null, '')).toBe('path');
  });

  it('1 is a cancel on win32 and linux, whatever stderr says', () => {
    expect(pickerExit('win32', 1, null, '')).toBe('cancel');
    expect(pickerExit('linux', 1, null, '')).toBe('cancel');
    expect(pickerExit('linux', 1, null, 'Gtk-WARNING: cannot open display')).toBe('cancel');
  });

  it('darwin exit 1 is a cancel only with (-128) on stderr; anything else rejects', () => {
    expect(pickerExit('darwin', 1, null, 'execution error: User canceled. (-128)')).toBe('cancel');
    expect(pickerExit('darwin', 1, null, 'execution error: Application isn’t running. (-1713)')).toBe('reject');
    expect(pickerExit('darwin', 1, null, '')).toBe('reject');
  });

  it('any other code, or a signal, rejects', () => {
    for (const p of ['win32', 'darwin', 'linux'] as const) {
      expect(pickerExit(p, 2, null, '')).toBe('reject');
      expect(pickerExit(p, 127, null, '')).toBe('reject');
      expect(pickerExit(p, null, 'SIGKILL', '')).toBe('reject');
      expect(pickerExit(p, 0, 'SIGTERM', '')).toBe('reject');
    }
  });
});

describe('pickFolder without spawning', () => {
  const signal = new AbortController().signal;
  it('rejects on linux with no display, and on a platform with no picker', async () => {
    await expect(pickFolder(signal, { platform: 'linux', env: {} })).rejects.toThrow(/display/i);
    await expect(pickFolder(signal, { platform: 'freebsd', env: {} })).rejects.toThrow(/no folder picker/i);
  });
});

// A fake PowerShell: records what it was started with and what is written to it; the test plays its output.
function fake() {
  const kids: Array<EventEmitter & { stdin: { writes: string[]; write(s: string): boolean }; stdout: EventEmitter; stderr: EventEmitter; kill(): void; script: string }> = [];
  const spawn = ((_cmd: string, args: string[]) => {
    const k = new EventEmitter() as (typeof kids)[number];
    k.stdin = { writes: [], write(s) { this.writes.push(s); return true; } };
    k.stdout = new EventEmitter();
    k.stderr = new EventEmitter();
    k.kill = () => { k.emit('close', null, 'SIGTERM'); };
    k.script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le');
    kids.push(k);
    return k;
  }) as never;
  return { kids, spawn };
}

describe('the warm picker (Windows)', () => {
  const dir = path.resolve('some', 'folder');
  const mk = (cacheDir = tmpDir()) => { const f = fake(); return { ...f, cacheDir, picker: createPicker({ spawn: f.spawn, cacheDir }) }; };

  it('the second pick reuses the waiting process and sends one line', async () => {
    const x = mk();
    const a = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[0]?.stdin.writes.length === 1);
    x.kids[0]!.stdout.emit('data', Buffer.from(`shown\npath:${dir}\n`));
    expect(await a).toBe(dir);
    const b = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[0]!.stdin.writes.length === 2);
    x.kids[0]!.stdout.emit('data', Buffer.from('shown\ncancel\n'));
    expect(await b).toBeNull();
    expect(x.kids.length).toBe(1);
    expect(x.kids[0]!.stdin.writes).toEqual(['pick\n', 'pick\n']);
  });

  it('warm() starts the process before the click, and the pick then spawns nothing', async () => {
    const x = mk();
    x.picker.warm();
    expect(x.kids.length).toBe(1);
    const a = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[0]!.stdin.writes.length === 1);
    x.kids[0]!.stdout.emit('data', Buffer.from(`path:${dir}\n`));
    await a;
    expect(x.kids.length).toBe(1);
  });

  it('a cached DLL is loaded with -Path and nothing is compiled; with none, it is compiled once into the cache', () => {
    const x = mk();
    x.picker.warm();
    expect(x.kids[0]!.script).toContain('-OutputAssembly');
    expect(x.kids[0]!.script).toContain(pickerDll(x.cacheDir));
    fs.writeFileSync(pickerDll(x.cacheDir), 'x');
    x.picker.stop();
    x.picker.warm();
    const s = x.kids[1]!.script;
    expect(s).toContain('Add-Type -Path');
    expect(s).not.toContain('-TypeDefinition');
    expect(s).not.toContain('-OutputAssembly');
  });

  it('a warm process that crashed is replaced and the pick still works', async () => {
    const x = mk();
    x.picker.warm();
    x.kids[0]!.emit('close', 1, null);
    const a = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[1]?.stdin.writes.length === 1);
    x.kids[1]!.stdout.emit('data', Buffer.from(`path:${dir}\n`));
    expect(await a).toBe(dir);
  });

  it('a process that dies during a pick rejects it in words; the next pick starts a new one', async () => {
    const x = mk();
    const a = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[0]?.stdin.writes.length === 1);
    x.kids[0]!.emit('close', 1, null);
    await expect(a).rejects.toThrow(/folder picker failed/);
    const b = x.picker.pick(new AbortController().signal);
    await until(() => x.kids[1]?.stdin.writes.length === 1);
    x.kids[1]!.stdout.emit('data', Buffer.from('cancel\n'));
    expect(await b).toBeNull();
  });

  it('an abort ends the dialog (the process is killed), and stop() ends the warm one', async () => {
    const x = mk();
    const ac = new AbortController();
    const a = x.picker.pick(ac.signal);
    await until(() => x.kids[0]?.stdin.writes.length === 1);
    ac.abort();
    expect(await a).toBeNull();
    x.picker.warm();
    expect(x.kids.length).toBe(2);
    let closed = false;
    x.kids[1]!.on('close', () => { closed = true; });
    x.picker.stop();
    expect(closed).toBe(true);
  });
});