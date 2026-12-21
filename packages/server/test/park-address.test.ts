// W48 T1: the same address every start (serve.last), a move only when the port is taken, and a lock that knows a sudden stop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { CliCtx } from '../src/cli-command.js';
import { redactEnvNames, shellEnvFrom, startMods } from '../src/engines.js';
import { bootTime, staleLock, takeLock } from '../src/lock.js';
import { readLast, saveLast } from '../src/park-address.js';
import { Redactor } from '../src/secrets.js';
import { hostServer, runServe, type Hosted } from '../src/serve.js';
import { serveOptions } from '../src/cli/serve.js';
import { cleanup, tmpDir } from './http-helpers.js';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of closers.splice(0).reverse()) await f();
  await cleanup();
});

async function ctxFor(home: string) {
  const env = { ...process.env, REINS_HOME: home };
  const dir = path.join(home, '.reins');
  const mods = await startMods({ dir, env });
  closers.push(() => mods.dispose());
  const redactor = new Redactor({ home: dir, env, keyEnvNames: () => redactEnvNames(mods) });
  const said = { out: [] as string[], err: [] as string[] };
  const c: CliCtx = {
    pos: [], flags: {}, argv: [], home, dir, mods, redactor, cwd: home,
    io: { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), env },
    out: (s) => { said.out.push(s); }, err: (s) => { said.err.push(s); },
    usage: () => 1, children: shellEnvFrom(mods, env, redactor.has),
  };
  return { c, said, dir };
}
const host = async (c: CliCtx, port?: number): Promise<Hosted> => {
  const h = await hostServer({ ...serveOptions(c), ...(port !== undefined ? { port } : {}) });
  closers.push(() => h.close());
  return h;
};
const hold = (port: number) => new Promise<net.Server>((resolve) => {
  const s = net.createServer().listen(port, '127.0.0.1', () => resolve(s));
  closers.push(() => new Promise<void>((r) => s.close(() => r())));
});

describe('same address every start', () => {
  it('(a) two starts in a row on one home give the same port and token', async () => {
    const { c } = await ctxFor(tmpDir());
    const first = await host(c);
    const { port, token } = first;
    await first.close();
    const second = await host(c);
    expect(second.port).toBe(port);
    expect(second.token).toBe(token);
    expect(second.moved).toBeUndefined();
  }, 30_000);

  it('(b) a taken last port: the start moves, says so, and saves the new port', async () => {
    const { c, said, dir } = await ctxFor(tmpDir());
    const first = await host(c);
    const taken = first.port;
    const { token } = first;
    await first.close();
    const blocker = await hold(taken);
    let stop!: () => void;
    const done = runServe({ ...serveOptions(c), stop: new Promise<void>((r) => { stop = r; }) });
    await vi.waitFor(() => expect(said.out.length).toBeGreaterThan(1));
    const now = readLast(dir)!;
    expect(now.port).not.toBe(taken);
    expect(now.token).toBe(token);
    expect(said.out[0]).toBe(`Port ${taken} is taken, so Reins is on ${now.port} now.`);
    stop();
    expect(await done).toBe(0);
    blocker.close();
  }, 30_000);

  it('(c) --port 0 is not saved over the last port', async () => {
    const { c, dir } = await ctxFor(tmpDir());
    const first = await host(c);
    const saved = readLast(dir)!;
    await first.close();
    const other = await host(c, 0);
    expect(other.port).not.toBe(0);
    expect(readLast(dir)).toEqual(saved);
  }, 30_000);

  it('an explicit port that is taken fails with words and does not move', async () => {
    const { c } = await ctxFor(tmpDir());
    const probe = await hold(0);
    const p = (probe.address() as net.AddressInfo).port;
    await expect(host(c, p)).rejects.toThrow(`Port ${p} is taken.`);
  }, 30_000);

  it('(d) two at the same time on one home: one serves, the other throws running with its port', async () => {
    const home = tmpDir();
    const a = await ctxFor(home);
    const b = await ctxFor(home);
    const res = await Promise.allSettled([host(a.c), host(b.c)]);
    const ok = res.filter((r): r is PromiseFulfilledResult<Hosted> => r.status === 'fulfilled');
    const bad = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason.running.port).toBe(ok[0]!.value.port);
  }, 30_000);

  it('(e) serve.last is 0o600 on POSIX', async () => {
    if (process.platform === 'win32') return;
    const { c, dir } = await ctxFor(tmpDir());
    await host(c);
    expect(fs.statSync(path.join(dir, 'serve.last')).mode & 0o777).toBe(0o600);
  }, 30_000);

  it('a broken or odd serve.last reads as none', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'serve.last');
    expect(readLast(dir)).toBeUndefined();
    fs.writeFileSync(file, 'not json');
    expect(readLast(dir)).toBeUndefined();
    fs.writeFileSync(file, JSON.stringify({ port: 70000, token: 'a'.repeat(64) }));
    expect(readLast(dir)).toBeUndefined();
    fs.writeFileSync(file, JSON.stringify({ port: 4000, token: 'short' }));
    expect(readLast(dir)).toBeUndefined();
    saveLast(dir, { port: 4000, token: 'a'.repeat(64) });
    expect(readLast(dir)).toEqual({ port: 4000, token: 'a'.repeat(64) });
  });
});

describe('the lock knows a sudden stop and another boot', () => {
  it('lead fix 1: a dead pid in the old lock shows as sudden, and a clean start does not', async () => {
    const home = tmpDir();
    const { c, dir } = await ctxFor(home);
    const lock = path.join(dir, 'serve.lock');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(lock, JSON.stringify({ pid: 999999, port: 1, token: 'old', boot: bootTime() }));
    const crashed = await host(c);
    expect(crashed.sudden).toBe(true);
    await crashed.close();
    const clean = await host(c);
    expect(clean.sudden).toBe(false);
  }, 30_000);

  it('lead fix 11: a lock from another boot is stale even when its pid is alive', async () => {
    const dir = tmpDir();
    const lock = path.join(dir, 'serve.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, port: 1, token: 'old', boot: bootTime() - 3 * 3600_000 }));
    expect(staleLock(lock)).toBe(true);
    expect(takeLock(lock, { pid: process.pid, port: 2, token: 'new', boot: bootTime() })).toEqual({ ok: true });
    expect(JSON.parse(fs.readFileSync(lock, 'utf8')).port).toBe(2);
    expect(staleLock(lock)).toBe(false);
  });
});
