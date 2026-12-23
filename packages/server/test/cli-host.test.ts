// W12 H: `connect` (a client of the running server, else the host of its own) and `hostServer`, in-process, with a temp REINS_HOME.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { connect, type Host } from '../src/cli-host.js';
import type { CliCtx } from '../src/cli-command.js';
import { redactEnvNames, shellEnvFrom, startMods } from '../src/engines.js';
import { takeLock } from '../src/lock.js';
import { Redactor } from '../src/secrets.js';
import { hostServer } from '../src/serve.js';
import { serveOptions } from '../src/cli/serve.js';
import { until } from './helpers.js';
import { cleanup, openStream, request, tmpDir } from './http-helpers.js';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of closers.splice(0).reverse()) await f();
  await cleanup();
});

/** What `main` builds for a command, with a temp home; `out`/`err` collect what it prints. */
async function ctxFor(home: string, cwd: string) {
  const env = { ...process.env, REINS_HOME: home };
  const dir = path.join(home, '.reins');
  const mods = await startMods({ dir, env });
  closers.push(() => mods.dispose());
  const redactor = new Redactor({ home: dir, env, keyEnvNames: () => redactEnvNames(mods) });
  const said = { out: '', err: '' };
  const c: CliCtx = {
    pos: [], flags: {}, argv: [], home, dir, mods, redactor, cwd,
    io: { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), env },
    out: (s) => { said.out += s + '\n'; }, err: (s) => { said.err += s + '\n'; },
    usage: () => 1, children: shellEnvFrom(mods, env, redactor.has),
  };
  return { c, said, lockFile: path.join(dir, 'serve.lock') };
}

const lockOf = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as { pid: number; port: number; token: string };
const keep = (h: Host | 'none' | 'dead'): Host => {
  if (h === 'none' || h === 'dead') throw new Error(`connect gave ${h}`);
  closers.push(() => h.close());
  return h;
};
const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

describe('connect', () => {
  it('two at once in one process: exactly one hosts, the other is its client on the same port, one serve.lock', async () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const a = await ctxFor(home, cwd);
    const b = await ctxFor(home, cwd);
    const [x, y] = (await Promise.all([connect(a.c, { start: true, stepMs: 50 }), connect(b.c, { start: true, stepMs: 50 })])).map(keep) as [Host, Host];
    expect([x.own, y.own].sort()).toEqual([false, true]);
    expect(x.url).toBe(y.url);
    expect(fs.readdirSync(path.join(home, '.reins')).filter((n) => n.startsWith('serve.lock'))).toEqual(['serve.lock']);
    expect(x.url).toContain(`:${lockOf(a.lockFile).port}`);
  }, 30_000);

  it('a lock that is alive but its port is closed: the does-not-answer words after the retry, and nothing else changes', async () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const a = await ctxFor(home, cwd);
    fs.mkdirSync(a.c.dir, { recursive: true });
    expect(takeLock(a.lockFile, { pid: process.pid, port: await freePort(), token: 't'.repeat(64) })).toEqual({ ok: true });
    const t = Date.now();
    expect(await connect(a.c, { start: true, retryMs: 500, stepMs: 50 })).toBe('dead');
    expect(Date.now() - t).toBeGreaterThanOrEqual(450);
    expect(a.said.err).toContain(`Reins seems to be running (pid ${process.pid}) but does not answer. Close it, or delete ~/.reins/serve.lock.`);
    expect(fs.existsSync(a.lockFile)).toBe(true);
  });

  it('no server and start false: none, and no reins.db is made', async () => {
    const cwd = tmpDir();
    const a = await ctxFor(tmpDir(), cwd);
    expect(await connect(a.c, { start: false })).toBe('none');
    expect(fs.existsSync(path.join(a.c.dir, 'reins.db'))).toBe(false);
  });

  it('the host serves the app from its appDir, not the 404 JSON', async () => {
    const cwd = tmpDir();
    const app = tmpDir();
    fs.writeFileSync(path.join(app, 'index.html'), '<title>reins-test-app</title>');
    const a = await ctxFor(tmpDir(), cwd);
    const h = keep(await connect(a.c, { start: true, appDir: app }));
    const r = await fetch(h.url + '/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('reins-test-app');
  }, 30_000);

  it('release() waits while another client has a stream open, says why, and closes the host (the lock goes) when it ends', async () => {
    const cwd = tmpDir();
    const a = await ctxFor(tmpDir(), cwd);
    const h = keep(await connect(a.c, { start: true, stepMs: 30 }));
    expect(h.own).toBe(true);
    const me = lockOf(a.lockFile);
    const app = openStream(me);
    await app.ready;
    let done = false;
    const rel = h.release().then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 400));
    expect(done).toBe(false);
    expect(a.said.out).toContain('Reins stays open while the app or another job uses it. Press Ctrl-C to close it.');
    expect(a.said.out).toContain('  the app is open');
    app.close();
    await rel;
    expect(fs.existsSync(a.lockFile)).toBe(false);
  }, 30_000);

  it('the token is sent only as a Bearer header: no URL carries token=, and nothing printed shows it', async () => {
    const cwd = tmpDir();
    const a = await ctxFor(tmpDir(), cwd);
    const seen: Array<{ url: string; auth: string | undefined }> = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seen.push({ url: String(input), auth: (init?.headers as Record<string, string> | undefined)?.authorization });
      return real(input, init);
    });
    const h = keep(await connect(a.c, { start: true }));
    const made = await h.call<{ id: string }>('POST', '/api/sessions', { cwd: cwd, sameAsLast: true });
    expect(made.status).toBe(200);
    const got: string[] = [];
    const stop = h.rows([made.json.id], (r) => got.push(r.type));
    await until(() => got.includes('session_created') || got.length > 0);
    stop();
    const token = lockOf(a.lockFile).token;
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.some((s) => s.url.includes('/api/stream?only='))).toBe(true);
    for (const s of seen) {
      expect(s.url).not.toContain('token=');
      expect(s.url).not.toContain(token);
      expect(s.auth).toBe(`Bearer ${token}`);
    }
    expect(a.said.out + a.said.err).not.toContain(token);
    expect(h.url).not.toContain(token);
  }, 30_000);

  it('call never throws on a 4xx: it gives the status and the json', async () => {
    const cwd = tmpDir();
    const a = await ctxFor(tmpDir(), cwd);
    const h = keep(await connect(a.c, { start: true }));
    const r = await h.call('POST', '/api/sessions', { cwd: 'relative/path' });
    expect([r.status, (r.json as { error: string }).error]).toEqual([400, 'cwd must be an absolute path.']);
  }, 30_000);
});

describe('hostServer', () => {
  it('active().watchers is 0 with no stream, 1 with one, 0 again after it closes', async () => {
    const cwd = tmpDir();
    const a = await ctxFor(tmpDir(), cwd);
    const host = await hostServer(serveOptions(a.c));
    closers.push(() => host.close());
    expect(host.active()).toEqual({ busy: [], watchers: 0 });
    const s = openStream(host);
    await s.ready;
    expect(host.active().watchers).toBe(1);
    s.close();
    await until(() => host.active().watchers === 0);
    expect((await request(host, 'GET', '/api/state')).status).toBe(200);
  }, 30_000);

  it('a second host in the same home throws the running lock and leaves the first alone', async () => {
    const cwd = tmpDir();
    const home = tmpDir();
    const a = await ctxFor(home, cwd);
    const b = await ctxFor(home, cwd);
    const first = await hostServer(serveOptions(a.c));
    closers.push(() => first.close());
    // W62: the desktop app stays open after this throw, so a timer left behind would go on reading the closed store.
    const timers = vi.spyOn(globalThis, 'setInterval');
    await expect(hostServer(serveOptions(b.c))).rejects.toMatchObject({ running: { port: first.port } });
    expect(timers).not.toHaveBeenCalled();
    expect((await request(first, 'GET', '/api/state')).status).toBe(200);
  }, 30_000);
});
