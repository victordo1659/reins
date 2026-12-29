// W33 J1: the background registry and the shell that feeds it. Real child processes, short commands.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createBackground } from '../src/background.js';
import { wakeText } from '../src/server.js';
import { runShell, type ShellCtx } from '../src/loop/shell.js';
import { findTool, shellToolName } from '../src/loop/tools.js';
import { alive } from './helpers.js';
import { loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);
const ENV = { ...process.env, NODE: process.execPath };
const plain = (t: string) => t;
/** Waits until `ok()`; answers whether it did (the shared helper throws instead). */
async function until(ok: () => boolean, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (ok()) return true;
  return ok();
}
const stream = () => ({ push: (s: string) => s, end: () => '' });

let tmp = '';
let cwd = '';
let outDir = '';
let rows: Array<{ id: string; type: string; data: Record<string, unknown> }> = [];
const ended: string[] = [];
beforeEach(() => {
  tmp = fs.realpathSync.native(loopTmp('bg-shell-'));
  cwd = path.join(tmp, 'proj');
  outDir = path.join(tmp, 'out');
  fs.mkdirSync(cwd);
  // hello.mjs [SECONDS] [PIDFILE]: prints a line, lives for SECONDS (default 60); with PIDFILE it also starts a grandchild and writes both pids.
  fs.writeFileSync(path.join(tmp, 'hello.mjs'), `import fs from 'node:fs'; import { spawn } from 'node:child_process';
console.log('hello-bg');
if (process.argv[3]) {
  const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  fs.writeFileSync(process.argv[3], process.pid + ' ' + g.pid);
}
setTimeout(() => process.exit(0), Number(process.argv[2] ?? 60) * 1000);`);
  rows = [];
  ended.length = 0;
});
afterEach(() => {
  for (let i = 0; ; i++) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); return; } catch (e) { if (i >= 40) throw e; execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},100)']); }
  }
});

const make = (o: { maxMinutes?: () => number } = {}) => createBackground({ log: (id, type, data) => rows.push({ id, type, data }), onEnd: (i) => ended.push(i.id), ...o });
const script = (...args: string[]) => `${win ? '& $env:NODE' : '"$NODE"'} '${path.join(tmp, 'hello.mjs')}'${args.map((a) => ` '${a}'`).join('')}`;
const ctxOf = (extra: Partial<ShellCtx> = {}): ShellCtx => ({ cwd, env: () => ENV, redactStream: stream, platform: process.platform, signal: new AbortController().signal, redact: plain, redactAll: plain, ...extra });
const pidsOf = async (file: string) => {
  expect(await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== '', 30_000), 'pid file').toBe(true);
  return fs.readFileSync(file, 'utf8').trim().split(' ').map(Number);
};

describe('the shell and the registry', () => {
  it('background: true returns at once with an id and the log path, and the log fills', async () => {
    const bg = make();
    const t0 = Date.now();
    const res = await runShell({ command: script(), background: true }, ctxOf({ background: bg.forChat('s1'), outDir }));
    expect(Date.now() - t0).toBeLessThan(5000);
    const log = path.join(outDir, 'bg-b1.log');
    expect(res.text).toContain('Started in the background as b1: ');
    expect(res.text).toContain(`Output goes to ${log}.`);
    expect(res.isError).toBeUndefined();
    expect(rows.map((r) => r.type)).toEqual(['bg_started']);
    expect(rows[0]!.data).toMatchObject({ bg: 'b1', kind: 'shell', cwd, log });
    expect(await until(() => fs.readFileSync(log, 'utf8').includes('hello-bg'), 30_000)).toBe(true);
    expect(await until(() => bg.forChat('s1').list()[0]!.lastLine === 'hello-bg', 5000)).toBe(true);
    bg.stopAll('test over');
  }, 60_000);

  it('a foreground command past its limit moves to the background; a later Stop of the turn does not kill it; it ends with exit 0', async () => {
    const bg = make();
    const ac = new AbortController();
    const res = await runShell({ command: script('3'), timeout: 1 }, ctxOf({ background: bg.forChat('s1'), outDir, signal: ac.signal }));
    expect(res.text).toMatch(/^Still running after 1 s, so it moved to the background as b1\./);
    expect(res.text).toContain('You get a message when it ends.');
    ac.abort();
    await new Promise((r) => setTimeout(r, 300));
    expect(bg.list('s1')[0]!.endedAt).toBeUndefined();
    expect(await until(() => bg.list('s1')[0]!.endedAt !== undefined, 40_000)).toBe(true);
    expect(bg.list('s1')[0]).toMatchObject({ exit: 0 });
    expect(rows.map((r) => r.type)).toEqual(['bg_started', 'bg_ended']);
    expect(rows[1]!.data).toMatchObject({ bg: 'b1', exit: 0 });
    expect(ended).toEqual(['b1']);
    expect(fs.readFileSync(path.join(outDir, 'bg-b1.log'), 'utf8')).toContain('hello-bg');
  }, 90_000);

  it('W58: output that cannot be saved is said once, and the wake says the file is not complete', () => {
    const bg = make();
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null });
    const pipes = [{ dec: { write: (b: Buffer) => b.toString(), end: () => '' }, red: { push: (t: string) => t, end: () => '' } }];
    const { id, log } = bg.forChat('s1').start({ kind: 'shell', name: 'big', cwd, outDir, held: { child, link: { destroy: () => {} }, pipes, initial: '' } } as never);
    fs.rmSync(log);
    fs.mkdirSync(log);   // nothing can be appended to a folder
    (child.stdout as EventEmitter).emit('data', Buffer.from('one\n'));
    (child.stdout as EventEmitter).emit('data', Buffer.from('two\n'));
    const notes = rows.filter((r) => r.type === 'note').map((r) => r.data.text as string);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(new RegExp(`^The output of background ${id} could not be saved: .`));
    child.emit('close');
    expect(wakeText(bg.list('s1'), () => 'two', () => '')).toContain(`Full output: ${log} (not complete)`);
  });

  it('memory keeps 4,000 characters of an item; the log file keeps all of it', () => {
    const bg = make();
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null });
    const pipes = [{ dec: { write: (b: Buffer) => b.toString(), end: () => '' }, red: { push: (t: string) => t, end: () => '' } }];
    const { id, log } = bg.forChat('s1').start({ kind: 'shell', name: 'big', cwd, outDir, held: { child, link: { destroy: () => {} }, pipes, initial: '' } } as never);
    (child.stdout as EventEmitter).emit('data', Buffer.from('x'.repeat(10_000)));
    expect(bg.tail(id, 1_000_000)).toHaveLength(4_000);
    expect(fs.readFileSync(log, 'utf8')).toHaveLength(10_000);
    bg.end(id, {});
  });

  it('a background command whose program exits 3 ends with exit 3', async () => {
    const bg = make();
    await runShell({ command: `${win ? '& $env:NODE' : '"$NODE"'} -e 'process.exit(3)'`, background: true }, ctxOf({ background: bg.forChat('s1'), outDir }));
    expect(await until(() => bg.list('s1')[0]!.endedAt !== undefined, 40_000)).toBe(true);
    expect(bg.list('s1')[0]).toMatchObject({ exit: 3 });
  }, 60_000);

  it('a foreground command that ends in time makes no row and no log file', async () => {
    const bg = make();
    const res = await runShell({ command: win ? 'Write-Output hi' : 'echo hi' }, ctxOf({ background: bg.forChat('s1'), outDir }));
    expect(res.text).toMatch(/^hi\r?\nexit 0$/);
    expect(rows).toEqual([]);
    expect(fs.existsSync(outDir)).toBe(false);
    expect(bg.count()).toBe(0);
  }, 60_000);

  it('without a registry the limit still kills, and background: true runs in the foreground and says so', async () => {
    const res = await runShell({ command: win ? 'Start-Sleep -Seconds 60' : 'sleep 60', timeout: 1 }, ctxOf());
    expect(res).toMatchObject({ isError: true });
    expect(res.text).toContain('[timed out after 1 s]');
    const fg = await runShell({ command: win ? 'Write-Output hi' : 'echo hi', background: true }, ctxOf());
    expect(fg.text).toMatch(/^hi\r?\nexit 0\r?\n\(background is not available here\)$/);
  }, 60_000);

  it('stop ends the whole tree, logs the row with who stopped it, and only the owner chat can stop it', async () => {
    const bg = make();
    const file = path.join(tmp, 'pids.txt');
    await runShell({ command: script('60', file), background: true }, ctxOf({ background: bg.forChat('s1'), outDir }));
    const pids = await pidsOf(file);
    expect(pids.every(alive)).toBe(true);
    expect(bg.forChat('s2').stop('b1', 'agent')).toBe(false);
    expect(bg.forChat('s1').stop('b1', 'agent')).toBe(true);
    expect(bg.forChat('s1').stop('b1', 'agent')).toBe(false);
    expect(await until(() => pids.every((p) => !alive(p)), 15_000), `still running: ${pids.filter(alive)}`).toBe(true);
    expect(bg.list('s1')[0]).toMatchObject({ stoppedBy: 'agent' });
    expect(rows.map((r) => r.type)).toEqual(['bg_started', 'bg_ended']);
    expect(ended).toEqual(['b1']);
  }, 90_000);

  it('stopAll ends every item with the words, and logs them', async () => {
    const bg = make();
    await runShell({ command: script(), background: true }, ctxOf({ background: bg.forChat('s1'), outDir }));
    await runShell({ command: script(), background: true }, ctxOf({ background: bg.forChat('s2'), outDir }));
    expect(bg.count()).toBe(2);
    bg.stopAll('Reins closed');
    expect(bg.count()).toBe(0);
    expect(rows.filter((r) => r.type === 'bg_ended').map((r) => r.data.why)).toEqual(['Reins closed', 'Reins closed']);
    expect(bg.list().map((i) => i.stoppedBy)).toEqual(['close', 'close']);
  }, 60_000);

  it('bg.maxMinutes ends an item at the limit (fake clock); 0 means none', async () => {
    vi.useFakeTimers();
    try {
      for (const [mins, endsAt] of [[2, true], [0, false]] as const) {
        const link = { destroy: vi.fn() };
        const child = Object.assign(new EventEmitter(), { pid: undefined });
        const bg = make({ maxMinutes: () => mins });
        bg.forChat('s1').start({ kind: 'shell', name: 'x', command: 'x', cwd, outDir, held: { child, link, pipes: [], initial: '' } });
        vi.advanceTimersByTime(119_000);
        expect(bg.count()).toBe(1);
        vi.advanceTimersByTime(60_000 * 100);
        expect(bg.count()).toBe(endsAt ? 0 : 1);
        if (endsAt) {
          expect(bg.list()[0]).toMatchObject({ why: 'ran over 2 minutes', failed: true });
          expect(link.destroy).toHaveBeenCalled();
        } else expect(link.destroy).not.toHaveBeenCalled();
      }
    } finally { vi.useRealTimers(); }
  });

  it('a bg.maxMinutes longer than one timer can wait ends the item at the limit, not at once', () => {
    vi.useFakeTimers();
    try {
      const bg = make({ maxMinutes: () => 80_000 });   // more than two timers long
      const child = Object.assign(new EventEmitter(), { pid: undefined });
      bg.forChat('s1').start({ kind: 'shell', name: 'x', command: 'x', cwd, outDir, held: { child, link: { destroy: vi.fn() }, pipes: [], initial: '' } });
      vi.advanceTimersByTime(80_000 * 60_000 - 1000);
      expect(bg.count()).toBe(1);
      vi.advanceTimersByTime(1000);
      expect(bg.count()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('the shell tool has the new fields, and workdir is its path argument', () => {
    const t = findTool(SHELL)!;
    expect(Object.keys(t.schema.properties)).toEqual(['command', 'timeout', 'background', 'workdir']);
    expect(t.path).toEqual({ arg: 'workdir', optional: true });
  });
});

describe('through the engine', () => {
  const rigs: Rig[] = [];
  afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
  const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
  const make2 = async (bg: ReturnType<typeof make>, ask: string[] = []) => {
    const r = await rig('openai-chat', { strictPairs: true, host: { shellEnv: () => ENV, background: bg.forChat('s1'), onApprove: async (q: { reason?: string }) => { ask.push(q.reason ?? ''); return { behavior: 'allow' as const }; } } });
    rigs.push(r);
    return r;
  };
  const policy = () => ({ mode: 'write', guards: [], allowShell: true }) as never;

  it('Read opens the log of a background command in the same chat', async () => {
    const bg = make();
    const r = await make2(bg);
    r.push({ toolCalls: [call('a', SHELL, { command: script(), background: true })] }, { text: 'started' });
    const s = await r.open({ cwd, policy });
    await s.turn('go');
    const log = /Output goes to (.+?\.log)\./.exec(toolResults(r.fake.requests[1]!.body)[0]!.content)![1]!;
    expect(path.basename(log)).toBe('bg-b1.log');
    expect(await until(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('hello-bg'), 30_000)).toBe(true);
    r.push({ toolCalls: [call('b', 'Read', { file_path: log })] }, { text: 'read' });
    await s.turn('read it');
    const got = toolResults(r.fake.requests[3]!.body).map((x) => x.content).join('\n');
    expect(got).toContain('hello-bg');
    bg.stopAll('test over');
  }, 90_000);

  it('workdir runs in a sub-folder; outside the project asks; a closed folder of the Reins home is refused', async () => {
    const bg = make();
    const asked: string[] = [];
    const r = await make2(bg, asked);
    fs.mkdirSync(path.join(cwd, 'sub'));
    const pwd = win ? '(Get-Location).Path' : 'pwd';
    r.push({ toolCalls: [call('a', SHELL, { command: pwd, workdir: 'sub' })] }, { text: 'one' });
    await (await r.open({ cwd, policy })).turn('go');
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toContain(path.join(cwd, 'sub'));
    expect(asked.some((a) => a.includes('outside the project'))).toBe(false);

    r.push({ toolCalls: [call('b', SHELL, { command: pwd, workdir: tmp })] }, { text: 'two' });
    await (await r.open({ cwd, policy })).turn('go');
    expect(asked.some((a) => a.includes('outside the project'))).toBe(true);
    expect(toolResults(r.fake.requests[3]!.body)[0]!.content).toContain(tmp);

    r.push({ toolCalls: [call('c', SHELL, { command: pwd, workdir: path.join(r.host.home, 'logins') })] }, { text: 'three' });
    await (await r.open({ cwd, policy })).turn('go');
    const said = toolResults(r.fake.requests[5]!.body)[0]!.content;
    expect(said).not.toContain('exit 0');
    expect(said).toMatch(/Reins|home|refus|Blocked/i);
  }, 120_000);
});

describe('a hard kill of the server', () => {
  it('leaves no background command or grandchild behind', async () => {
    const dir = loopTmp('bg-hard-');
    try {
      const entry = path.join(dir, 'entry.ts');
      const src = (f: string) => JSON.stringify(path.resolve(import.meta.dirname, '../src', f).replace(/\\/g, '/'));
      fs.writeFileSync(entry, `export { runShell } from ${src('loop/shell.ts')};\nexport { createBackground } from ${src('background.ts')};\n`);
      const bundle = path.join(dir, 'bundle.mjs');
      await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'silent' });
      const pidFile = path.join(dir, 'pids.txt');
      const runner = path.join(dir, 'run.mjs');
      fs.writeFileSync(runner, `import { runShell, createBackground } from ${JSON.stringify(pathToFileURL(bundle).href)};
const bg = createBackground({ log: () => {} });
const env = { ...process.env, NODE: process.execPath };
const r = await runShell({ command: ${JSON.stringify(script('60', pidFile))}, background: true }, { cwd: ${JSON.stringify(dir)}, env: () => env, redactStream: () => ({ push: (s) => s, end: () => '' }), platform: process.platform, signal: new AbortController().signal, redact: (t) => t, redactAll: (t) => t, background: bg.forChat('s'), outDir: ${JSON.stringify(path.join(dir, 'out'))} });
console.log('READY ' + r.text.slice(0, 30)); setInterval(() => {}, 1000);`);
      const server = spawn(process.execPath, [runner], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
      let out = '';
      server.stdout.on('data', (d) => (out += d));
      expect(await until(() => out.includes('READY'), 40_000), out).toBe(true);
      const pids = await pidsOf(pidFile);
      expect(pids.every(alive)).toBe(true);
      if (win) execFileSync('taskkill', ['/PID', String(server.pid), '/F'], { windowsHide: true }); else process.kill(server.pid!, 'SIGKILL');
      expect(await until(() => pids.every((p) => !alive(p)), 5000), `still running: ${pids.filter(alive)}`).toBe(true);
    } finally { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } }
  }, 120_000);
});
