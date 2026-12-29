// W67: an error thrown later by a user's own mod (a timer, a lost promise) must not end the server and every chat.
// Only when the stack shows nothing but the mod's code and Node's own; any other uncaught error ends it as before.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStop, startTrace } from '../src/last-run.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { until } from './helpers.js';
import { cleanup, tmpDir } from './http-helpers.js';

const closers: Array<() => unknown> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const f of closers.splice(0).reverse()) await f();
  await cleanup();
});

const log = (dir: string) => fs.readFileSync(path.join(dir, 'server.log'), 'utf8');
const count = (dir: string) => log(dir).split('mod error:').length - 1;

function trace(redact?: (s: string) => string) {
  const dir = tmpDir();
  const proc = new EventEmitter();
  const t = startTrace(dir, { proc, ...(redact ? { redact } : {}) });
  closers.push(() => t.stop());
  fs.mkdirSync(path.join(dir, 'mod-cache', 'abc123'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod-cache', 'abc123', 'mod.json'), '{"id":"my-mod"}');
  const mod = `    at Timeout._onTimeout (${pathToFileURL(path.join(dir, 'mod-cache', 'abc123', 'index.js')).href}:3:9)`;
  const node = '    at listOnTimeout (node:internal/timers:581:17)';
  /** What Node does: the monitor first, then the listeners. True: somebody takes the error, so the process goes on. */
  const throwIt = (frames: string[], message = 'late') => {
    const e = new Error(message);
    e.stack = [`Error: ${message}`, ...frames].join('\n');
    proc.emit('uncaughtExceptionMonitor', e);
    return proc.emit('uncaughtException', e);
  };
  return { dir, proc, t, mod, node, throwIt };
}

describe('which errors the server survives', () => {
  it('one from a mod: goes on, logs the mod and the text with the key hidden, writes no end', () => {
    const { dir, mod, node, throwIt } = trace((s) => s.replaceAll('sk-secret', '[key K]'));
    expect(throwIt([mod, '    at Array.forEach (<anonymous>)', node], 'bad sk-secret')).toBe(true);
    expect(log(dir)).toContain('mod error: the mod "my-mod" threw, Reins goes on: bad [key K]');
    expect(log(dir)).not.toContain('sk-secret');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'last-run.json'), 'utf8')).end).toBeUndefined();
  });

  it('ends for an error with no mod in it, and for one that also goes through other code', () => {
    const reins = '    at run (file:///C:/reins/packages/server/dist/session.js:10:3)';
    for (const frames of [() => [reins], (m: string) => [m, reins], (m: string) => [reins, m], (m: string) => [m, '    at async step (file:///C:/reins/dist/loop.js:1:1)']]) {
      const { dir, mod, throwIt } = trace();
      expect(throwIt(frames(mod))).toBe(false);
      expect(readStop(dir)!.words).toContain('late');
    }
  });

  it('ends when it cannot be sure: a cut-off stack, a path only in the message, another home', () => {
    const cut = trace();
    expect(cut.throwIt(Array.from({ length: Error.stackTraceLimit }, () => cut.mod))).toBe(false);
    const said = trace();
    expect(said.throwIt([said.node], `could not read\n${said.mod}`)).toBe(false);
    const other = trace();
    expect(other.throwIt([other.mod.replace(pathToFileURL(other.dir).href, 'file:///C:/elsewhere')])).toBe(false);
  });

  it('logs once per mod, then at most once in five minutes, and ends after very many in a minute', () => {
    vi.useFakeTimers();
    const { dir, mod, throwIt } = trace();
    for (let i = 0; i < 50; i++) expect(throwIt([mod])).toBe(true);
    expect(count(dir)).toBe(1);
    vi.advanceTimersByTime(5 * 60_000);
    expect(throwIt([mod])).toBe(true);
    expect(count(dir)).toBe(2);
    expect(log(dir)).toContain('(50 times since the last line)');
    vi.advanceTimersByTime(60_000);
    for (let i = 0; i < 100; i++) expect(throwIt([mod])).toBe(true);
    expect(throwIt([mod])).toBe(false);
    expect(readStop(dir)!.words).toBe('an error in the mod "my-mod", more than 100 in a minute: late');
  });
});

describe('a real server with a trusted mod', () => {
  async function serveWith(js: string, extra = '') {
    const home = tmpDir();
    const dir = path.join(home, '.reins');
    const folder = path.join(dir, 'mods', 'late');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id: 'late', kind: 'tool', version: '1.0.0', label: 'late', description: 'x', order: 900, provides: { tools: ['late_tool'] }, main: 'index.js' }));
    fs.writeFileSync(path.join(folder, 'index.js'), js);
    fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ late: hashFiles(readFolder(folder, 'late')) }));
    const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
    const script = path.join(home, 'child.mjs');
    const go = path.join(home, 'go');
    // The mod waits for this file, so the throw comes after the server serves, as a late one does.
    fs.writeFileSync(script, `process.argv = [process.argv[0], ${JSON.stringify(cli)}, 'serve', '--port', '0'];
process.env.W67_GO = ${JSON.stringify(go)};
${extra}
void import(${JSON.stringify(pathToFileURL(cli).href)});
`);
    const viteNode = fileURLToPath(new URL('../../../node_modules/vite-node/vite-node.mjs', import.meta.url));
    const child = spawn(process.execPath, [viteNode, script], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, REINS_HOME: home } });
    const exit = new Promise<number | null>((r) => child.on('exit', r));
    closers.push(async () => { child.kill(); await exit; });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    await until(() => out.includes('http://127.0.0.1:') || child.exitCode !== null, 40_000);
    const port = /127\.0\.0\.1:(\d+)/.exec(out)?.[1];
    expect(port, err).toBeDefined();
    fs.writeFileSync(go, '');
    return { dir, port, exit, child, err: () => err };
  }

  // The server imports a copy under mod-cache; the timer is the mod's own.
  const onGo = (body: string) => `import fs from 'node:fs';
export default function () { const t = setInterval(() => { if (fs.existsSync(process.env.W67_GO)) { clearInterval(t); ${body} } }, 20); }`;

  it.each([
    ['a timer', onGo(`throw new Error('late throw from a mod');`)],
    ['a lost promise', onGo(`void (async () => { await null; JSON.parse('late throw from a mod'); })();`)],
  ])('still answers after the mod throws from %s', async (_what, js) => {
    const s = await serveWith(js);
    await until(() => fs.readFileSync(path.join(s.dir, 'server.log'), 'utf8').includes('mod error:') || s.child.exitCode !== null, 20_000);
    expect(s.child.exitCode, s.err()).toBeNull();
    expect(log(s.dir)).toMatch(/mod error: the mod "late" threw, Reins goes on: .*late throw/);
    expect((await fetch(`http://127.0.0.1:${s.port}/api/health`)).status).toBeGreaterThanOrEqual(200);
  }, 60_000);

  it('still ends for an error from elsewhere, with the reason written', async () => {
    const s = await serveWith(onGo(''), `const fs = await import('node:fs');
const t = setInterval(() => { if (fs.existsSync(process.env.W67_GO)) { clearInterval(t); throw new Error('not from a mod'); } }, 20);`);
    expect(await s.exit).toBe(1);
    expect(log(s.dir)).toContain('server error: an error: not from a mod');
    expect(s.err()).toContain('not from a mod');
  }, 60_000);
});
