// W58: what the server writes about its own end (last-run.json, server.log), and what the next start reads from it.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliCtx } from '../src/cli-command.js';
import { redactEnvNames, shellEnvFrom, startMods } from '../src/engines.js';
import { readStop, startTrace } from '../src/last-run.js';
import { bootTime } from '../src/lock.js';
import { Redactor } from '../src/secrets.js';
import { runServe } from '../src/serve.js';
import { serveOptions } from '../src/cli/serve.js';
import { until } from './helpers.js';
import { cleanup, tmpDir } from './http-helpers.js';

const closers: Array<() => unknown> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const f of closers.splice(0).reverse()) await f();
  await cleanup();
});

const file = (dir: string) => path.join(dir, 'last-run.json');
const saved = (dir: string) => JSON.parse(fs.readFileSync(file(dir), 'utf8'));
const log = (dir: string) => fs.readFileSync(path.join(dir, 'server.log'), 'utf8');
const trace = (o: Parameters<typeof startTrace>[1] = {}) => {
  const dir = tmpDir();
  const proc = new EventEmitter();
  const t = startTrace(dir, { proc, ...o });
  closers.push(() => t.stop());
  return { dir, proc, t };
};
const write = (run: Record<string, unknown>) => {
  const dir = tmpDir();
  fs.writeFileSync(file(dir), JSON.stringify({ pid: 1, start: 1, heapMb: 100, limitMb: 4200, ...run }));
  return dir;
};

describe('the trace', () => {
  it('an uncaught error or a rejection leaves its message, with the key hidden', () => {
    const { dir, proc } = trace({ redact: (s) => s.replaceAll('sk-secret', '[key K]') });
    proc.emit('uncaughtExceptionMonitor', new Error('bad sk-secret'));
    expect(readStop(dir)).toMatchObject({ words: 'an error: bad [key K]', about: false });
    expect(log(dir)).toContain('server error: an error: bad [key K]');
    expect(fs.readFileSync(file(dir), 'utf8') + log(dir)).not.toContain('sk-secret');
  });

  it('an error that ends the server from a mod and Reins names the mod (W66; a mod alone does not end it, W67)', () => {
    const { dir, proc } = trace();
    fs.mkdirSync(path.join(dir, 'mod-cache', 'abc123'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod-cache', 'abc123', 'mod.json'), '{"id":"my-mod"}');
    const e = new Error('late');
    e.stack = `Error: late\n    at Timeout._onTimeout (${pathToFileURL(path.join(dir, 'mod-cache', 'abc123', 'index.js')).href}:3:9)\n    at run (file:///reins/dist/session.js:1:1)`;
    proc.emit('uncaughtExceptionMonitor', e);
    expect(readStop(dir)!.words).toBe('an error in the mod "my-mod": late');
  });

  it('the first reason wins: an exit after it changes nothing', () => {
    const { dir, proc, t } = trace();
    t.end('the console window was closed', false);
    proc.emit('exit', 1);
    expect(readStop(dir)!.words).toBe('the console window was closed');
  });

  it('an exit with no reason before it says the code', () => {
    const { dir, proc } = trace();
    proc.emit('exit', 7);
    expect(readStop(dir)!.words).toBe('exit code 7');
  });

  it('an error replaces an asked stop, not a stop that was not asked', () => {
    const a = trace();
    a.t.end('Ctrl-C', true);
    a.proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException');
    expect(readStop(a.dir)!.words).toBe('an error: boom');
    const b = trace();
    b.t.end('it was told to stop', false);
    b.proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException');
    expect(readStop(b.dir)!.words).toBe('it was told to stop');
  });

  it('a beat after an error removes that end (the process lived on); it keeps any other end', () => {
    vi.useFakeTimers();
    const a = trace();
    a.proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException');
    vi.advanceTimersByTime(30_000);
    expect(saved(a.dir).end).toBeUndefined();
    const b = trace();
    b.t.end('it was told to stop', false);
    vi.advanceTimersByTime(30_000);
    expect(saved(b.dir).end.why).toBe('it was told to stop');
  });

  it('stop() leaves no listener behind', () => {
    const { proc, t } = trace();
    t.stop();
    expect(proc.eventNames()).toEqual([]);
  });
});

describe('readStop', () => {
  it('no end gives "no reason was written" at the last heartbeat', () => {
    const alive = Date.now();
    expect(readStop(write({ alive }))).toEqual({ at: alive, words: 'no reason was written', about: true });
  });
  it('a nearly full heap says so', () => {
    expect(readStop(write({ alive: Date.now(), heapMb: 3994, limitMb: 4198 }))!.words).toBe('no reason was written. Memory was nearly full (3.9 of 4.1 GB)');
  });
  // Windows Fast Startup can keep the uptime over a shutdown: the boot time then stays old and the words are "no reason was written".
  it('a boot later than the last heartbeat says the computer was off', () => {
    expect(readStop(write({ alive: bootTime() - 60_000 }))!.words).toBe('the computer was turned off or restarted');
  });
  it('an asked stop (Ctrl-C) gives nothing, as do no file and a broken one', () => {
    expect(readStop(write({ alive: 1, end: { at: 2, why: 'Ctrl-C', asked: true } }))).toBeUndefined();
    expect(readStop(tmpDir())).toBeUndefined();
    const dir = tmpDir();
    fs.writeFileSync(file(dir), '{ half');
    expect(readStop(dir)).toBeUndefined();
  });
});

describe('reins serve', () => {
  async function ctxFor(home: string) {
    const env = { ...process.env, REINS_HOME: home };
    const dir = path.join(home, '.reins');
    const mods = await startMods({ dir, env });
    closers.push(() => mods.dispose());
    const redactor = new Redactor({ home: dir, env, keyEnvNames: () => redactEnvNames(mods) });
    const said = { out: [] as string[] };
    const c: CliCtx = {
      pos: [], flags: {}, argv: [], home, dir, mods, redactor, cwd: home,
      io: { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), env },
      out: (s) => { said.out.push(s); }, err: () => {},
      usage: () => 1, children: shellEnvFrom(mods, env, redactor.has),
    };
    return { c, said, dir };
  }

  it('writes its start, the reason before it parks; a second start on the live home leaves the file alone', async () => {
    const home = tmpDir();
    const a = await ctxFor(home);
    let stop!: (why: string) => void;
    const done = runServe({ ...serveOptions(a.c), stop: new Promise<string>((r) => { stop = r; }) });
    await until(() => fs.existsSync(file(a.dir)), 20_000);
    const first = fs.readFileSync(file(a.dir), 'utf8');
    expect(JSON.parse(first)).toMatchObject({ pid: process.pid });
    const b = await ctxFor(home);
    expect(await runServe({ ...serveOptions(b.c), stop: Promise.resolve() })).toBe(1);
    expect(fs.readFileSync(file(a.dir), 'utf8')).toBe(first);
    stop('the console window was closed');
    expect(await done).toBe(0);
    expect(saved(a.dir).end).toMatchObject({ why: 'the console window was closed', asked: false });
    expect(log(a.dir)).toContain('stop: the console window was closed');
  }, 60_000);

  it('a throw after the trace starts is written as the error, not as "quit, asked"', async () => {
    const { c, dir } = await ctxFor(tmpDir());
    await expect(runServe({ ...serveOptions(c), out: () => { throw new Error('the terminal is gone'); }, stop: Promise.resolve() })).rejects.toThrow('the terminal is gone');
    expect(saved(dir).end).toMatchObject({ why: 'an error: the terminal is gone', asked: false });
  }, 60_000);

  it('a stop with no reason (Ctrl-C, Quit) is asked: the next start shows nothing', async () => {
    const { c, dir } = await ctxFor(tmpDir());
    expect(await runServe({ ...serveOptions(c), stop: Promise.resolve() })).toBe(0);
    expect(saved(dir).end.asked).toBe(true);
    expect(readStop(dir)).toBeUndefined();
  }, 60_000);
});

describe('a closed stderr pipe', () => {
  it('a serving server whose parent closed its pipes lives after a write, and still answers', async () => {
    const dir = tmpDir();
    const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
    const script = path.join(dir, 'child.mjs');
    const go = path.join(dir, 'go');
    const lived = path.join(dir, 'lived');
    // The real entry of cli.ts serves, so its own guards are on the streams. Not awaited: it resolves only when the server stops.
    fs.writeFileSync(script, `import fs from 'node:fs';
process.argv = [process.argv[0], ${JSON.stringify(cli)}, 'serve', '--port', '0'];
void import(${JSON.stringify(pathToFileURL(cli).href)});
const t = setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(go)})) return;
  clearInterval(t);
  process.stdout.write('one more line\\n');
  process.stderr.write('one more line\\n');
  setTimeout(async () => {
    const port = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, '.reins', 'serve.lock'))}, 'utf8')).port;
    const res = await fetch('http://127.0.0.1:' + port + '/api/health');
    fs.writeFileSync(${JSON.stringify(lived)}, String(res.status));
    process.emit('SIGINT');   // the way a person stops it: process.exit right after a reply makes Node itself abort now and then (0xC0000409, Windows)
  }, 500);
}, 20);
`);
    const viteNode = fileURLToPath(new URL('../../../node_modules/vite-node/vite-node.mjs', import.meta.url));
    const child = spawn(process.execPath, [viteNode, script], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, REINS_HOME: dir } });
    closers.push(() => child.kill());
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const code = new Promise<number | null>((r) => child.on('exit', r));
    await until(() => out.includes('http://127.0.0.1:'), 40_000);
    child.stdout.destroy();
    child.stderr.destroy();
    fs.writeFileSync(go, '');
    expect(await code, err).toBe(0);
    expect(Number(fs.readFileSync(lived, 'utf8'))).toBeGreaterThanOrEqual(200);
  }, 60_000);
});
