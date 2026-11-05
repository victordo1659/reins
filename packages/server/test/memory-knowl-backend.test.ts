// W3 C2a: the Knowl backend core (store root, pool, lifecycle, handshake, version guard, the read and edit path) against a scripted fake child.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enumOf } from '../src/mods/memory-knowl/client.js';
import activate, { knowlBackend } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-knowl.mjs', import.meta.url));
const TOOLS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url)), 'utf8')).tools as Array<{ name: string; inputSchema: Record<string, unknown> }>;
const tick = () => new Promise<void>((r) => setImmediate(r));
const text = (v: unknown) => [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }];

const tmps: string[] = [];
const backends: MemoryBackend[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-kb-'))); tmps.push(d); return d; };
afterEach(async () => {
  vi.useRealTimers();
  for (const b of backends.splice(0)) await b.stopAll();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

type Spawned = { args: string[]; cwd: string; env: NodeJS.ProcessEnv; child: ChildProcessWithoutNullStreams; closed: boolean };
/** A host whose spawnNode runs fake-knowl.mjs with the scripted file and records each spawn. */
function world(cfg: Record<string, unknown> = {}, env: NodeJS.ProcessEnv = {}) {
  const home = tmp();
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.1', tools: TOOLS, answers: {}, ...cfg }));
  const spawns: Spawned[] = [];
  const host: MemoryHost = {
    home,
    helperEnv: () => ({ ...process.env, FAKE_KNOWL: file, ...env }),
    killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
    spawnNode: (args, o) => {
      const child = spawn(process.execPath, [FAKE, ...args.slice(1)], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true });
      const s: Spawned = { args, cwd: o.cwd, env: o.env, child, closed: false };
      child.on('close', () => { s.closed = true; });
      spawns.push(s);
      return child;
    },
  };
  const backend = knowlBackend(host);
  backends.push(backend);
  return { home, host, spawns, backend, file };
}
/** A project folder: a `.git` entry and, unless told otherwise, a `.knowl/config.json`. */
function project(o: { config?: boolean } = {}) {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.git'));
  if (o.config !== false) { fs.mkdirSync(path.join(root, '.knowl')); fs.writeFileSync(path.join(root, '.knowl', 'config.json'), '{}'); }
  return root;
}
const ready = async (w: ReturnType<typeof world>, cwd: string) => {
  const h = await w.backend.start({ cwd }, new AbortController().signal);
  expect(h.state, h.words).toBe('ready');
  return h;
};
const keyOf = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const row = (id: string, ns?: string) => ({ id, category: 'fact', title: `T ${id}`, content: `C ${id}`, ...(ns ? { namespace: ns } : {}) });

describe('activate', () => {
  it('registers one factory and does nothing else', () => {
    const made: unknown[] = [];
    activate({ registerMemory: (f) => { made.push(f); return () => {}; } });
    expect(made).toHaveLength(1);
    expect(typeof made[0]).toBe('function');
  });
});

describe('1 the handshake: version and tools', () => {
  it('a Knowl outside the range is unsupported and the words name it', async () => {
    const w = world({ version: '5.20.0' });
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('unsupported');
    expect(h.words).toMatch(/^Memory is off: this Knowl \(5\.20\.0\) /);
    expect(h.words).toContain('>=5.28.1 <6.0.0');
  });
  it('a tools list without knowl_context is unsupported and names the tool', async () => {
    const w = world({ tools: TOOLS.filter((t) => t.name !== 'knowl_context') });
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('unsupported');
    expect(h.words).toContain('knowl_context');
    expect(w.spawns).toHaveLength(1);
  });
  it('without knowl_timeline it is ready and has no history; with it, it has', async () => {
    const without = world({ tools: TOOLS.filter((t) => t.name !== 'knowl_timeline') });
    expect((await ready(without, project())).can).not.toContain('history');
    const full = world();
    const h = await ready(full, project());
    expect(h.can).toContain('history');
    expect(h.can).toContain('recall');
    expect(h.version).toBe('5.28.1');
  });
  it('a child that dies before the handshake is an error, not a throw', async () => {
    const w = world({ exitAfter: 0 });
    fs.writeFileSync(w.file, '{ not json');
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('error');
    expect(h.words).toBeTruthy();
  });
});

describe('2 the version guard', () => {
  it('a store last opened by a newer Knowl is unsupported with the guard words', async () => {
    const w = world();
    const cwd = project();
    fs.writeFileSync(path.join(w.home, 'memory-knowl.json'), JSON.stringify({ [keyOf(cwd)]: '5.30.0' }));
    const h = await w.backend.start({ cwd }, new AbortController().signal);
    expect(h.state).toBe('unsupported');
    expect(h.words).toBe("This project's memory was last opened by Knowl 5.30.0; the Knowl Reins uses (5.28.1) is older. Choose your installed Knowl in Settings or update Reins.");
  });
  it('a normal start records the version for the root', async () => {
    const w = world();
    const cwd = project();
    await ready(w, cwd);
    expect(JSON.parse(fs.readFileSync(path.join(w.home, 'memory-knowl.json'), 'utf8'))).toEqual({ [keyOf(cwd)]: '5.28.1' });
  });
});

describe('3 kinds and statuses come from the live enums', () => {
  it('equal the fixture enums', async () => {
    const w = world();
    const h = await ready(w, project());
    expect(h.kinds).toEqual(enumOf(TOOLS, 'knowl_store', 'category'));
    expect(h.statuses).toEqual(enumOf(TOOLS, 'knowl_update', 'status'));
    expect(h.kinds).toHaveLength(7);
    expect(h.statuses).toHaveLength(5);
  });
});

describe('4 a child that exits', () => {
  it('rejects a call in flight at once; start waits 1 s, then 5 s, then needs Restart', async () => {
    const w = world({ exitAfter: 1 });
    const cwd = project();
    const scope = { cwd };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const sig = new AbortController().signal;
    await ready(w, cwd);
    await expect(w.backend.recall(scope, { text: 'x', limit: 3 }, sig)).rejects.toThrow(/Memory stopped/);
    await tick();
    expect((await w.backend.health(scope)).state).toBe('error');
    // the first wait: 1 s
    expect((await w.backend.start(scope, sig)).state).toBe('error');
    expect(w.spawns).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(999);
    expect((await w.backend.start(scope, sig)).state).toBe('error');
    expect(w.spawns).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, cwd);
    expect(w.spawns).toHaveLength(2);
    // the second wait: 5 s
    await expect(w.backend.recall(scope, { text: 'x', limit: 3 }, sig)).rejects.toThrow(/Memory stopped/);
    await tick();
    await vi.advanceTimersByTimeAsync(4999);
    expect((await w.backend.start(scope, sig)).state).toBe('error');
    expect(w.spawns).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, cwd);
    expect(w.spawns).toHaveLength(3);
    // the third failure inside ten minutes: only Restart starts again
    await expect(w.backend.recall(scope, { text: 'x', limit: 3 }, sig)).rejects.toThrow(/Memory stopped/);
    await tick();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    const stuck = await w.backend.start(scope, sig);
    expect(stuck.state).toBe('error');
    expect(stuck.words).toMatch(/Restart/);
    expect(w.spawns).toHaveLength(3);
    const said = await w.backend.act('restart', scope);
    expect(said.words).toBeTruthy();
    expect(w.spawns).toHaveLength(4);
    expect((await w.backend.health(scope)).state).toBe('ready');
  });
});

describe('5 the pool', () => {
  it('stops the least recently used child over maxProjects', async () => {
    const w = world();
    w.backend.configure({}, { maxProjects: 2, idleMinutes: 30 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const [a, b, c] = [project(), project(), project()];
    await ready(w, a);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, b);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, c);
    await vi.waitFor(() => expect(w.spawns[0]!.closed).toBe(true));
    expect(w.spawns).toHaveLength(3);
    expect(w.spawns[1]!.closed).toBe(false);
    expect(w.spawns[2]!.closed).toBe(false);
    expect((await w.backend.health({ cwd: a })).state).toBe('stopped');
    expect((await w.backend.health({ cwd: c })).state).toBe('ready');
  });
  it('stopUnused keeps the open folders and resolves after the others have closed', async () => {
    const w = world();
    w.backend.configure({}, { maxProjects: 4, idleMinutes: 30 });
    const [a, b, c] = [project(), project(), project()];
    for (const d of [a, b, c]) await ready(w, d);
    await w.backend.stopUnused([a]);
    expect(w.spawns.map((s) => s.closed)).toEqual([false, true, true]);
    expect((await w.backend.health({ cwd: a })).state).toBe('ready');
  });
});

describe('6 idle', () => {
  it('a call keeps a child; idleMinutes without one stops it', async () => {
    const w = world({ answers: { knowl_query: [text([row('a', 'project')])] } });
    w.backend.configure({}, { maxProjects: 4, idleMinutes: 30 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const cwd = project();
    await ready(w, cwd);
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    await w.backend.list({ cwd }, { limit: 5 });
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(w.spawns[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(w.spawns[0]!.closed).toBe(true));
    expect((await w.backend.health({ cwd })).state).toBe('stopped');
  });
});

describe('7 the global store', () => {
  const answers = { knowl_query: [text([row('p1', 'project'), row('g1', 'global'), row('p2', 'project')])], knowl_update: [text('Successfully updated item p1 (fresh)')] };
  it('recall never returns a row of another store', async () => {
    const w = world({ answers });
    const cwd = project();
    const got = await w.backend.recall({ cwd }, { text: 'port', limit: 5 }, new AbortController().signal);
    expect(got.map((i) => i.id)).toEqual(['p1', 'p2']);
    expect(got.every((i) => i.own)).toBe(true);
    expect(got[0]).toMatchObject({ kind: 'fact', title: 'T p1', text: 'C p1' });
  });
  it('recall cuts to the limit', async () => {
    const w = world({ answers });
    const got = await w.backend.recall({ cwd: project() }, { text: 'port', limit: 1 }, new AbortController().signal);
    expect(got.map((i) => i.id)).toEqual(['p1']);
  });
  it('list returns it as not own, with its store; edit and hide of it throw the words', async () => {
    const w = world({ answers });
    const scope = { cwd: project() };
    const items = await w.backend.list(scope, { limit: 10 });
    expect(items.find((i) => i.id === 'g1')).toMatchObject({ own: false, store: 'global' });
    expect(items.find((i) => i.id === 'p1')).toMatchObject({ own: true });
    const words = "This note is in another store; Reins edits only this project's notes.";
    await expect(w.backend.edit(scope, 'g1', { title: 'x' })).rejects.toThrow(words);
    await expect(w.backend.hide(scope, 'g1', true)).rejects.toThrow(words);
    await expect(w.backend.edit(scope, 'never-seen', { title: 'x' })).rejects.toThrow(words);
    await expect(w.backend.edit(scope, 'p1', { title: 'x' })).resolves.toBeUndefined();
  });
  it('a row with no namespace is the project store (a query with text is not layered)', async () => {
    const w = world({ answers: { knowl_query: [text([row('n1')])] } });
    const got = await w.backend.recall({ cwd: project() }, { text: 'x', limit: 3 }, new AbortController().signal);
    expect(got.map((i) => [i.id, i.own])).toEqual([['n1', true]]);
  });
  it('hide sends the archived status and a refused field never reaches the child', async () => {
    const w = world({ answers: { ...answers, knowl_update: [text('Successfully updated item p1 (fresh)')] } });
    const scope = { cwd: project() };
    await w.backend.list(scope, { limit: 10 });
    await expect(w.backend.hide(scope, 'p1', true)).resolves.toBeUndefined();
    await expect(w.backend.edit(scope, 'p1', { kind: 'nope' })).rejects.toThrow(/category/);
  });
  it('get reads one note with its history', async () => {
    const full = { id: 'p1', category: 'fact', title: 'T p1', content: 'C p1', status: 'active', updatedAt: '2026-11-05T10:00:00.000Z', tags: ['reins', 'run:r1'], source: 's' };
    const w = world({ answers: { ...answers, knowl_query: [text([row('p1', 'project')]), text([full]), { content: text('No knowledge item "zz" in this repo\'s store.'), isError: true }], knowl_timeline: [text([{ id: 'h', knowledgeItemId: 'p1', content: 'older', validFrom: 'a', recordedAt: '2026-11-04T00:00:00.000Z', confidence: 1 }])] } });
    const scope = { cwd: project() };
    await w.backend.list(scope, { limit: 10 });
    const item = await w.backend.get(scope, 'p1');
    expect(item).toMatchObject({ id: 'p1', own: true, status: 'active', updated: '2026-11-05T10:00:00.000Z', source: 's', runId: 'r1', byReins: true, history: [{ at: '2026-11-04T00:00:00.000Z', text: 'older' }] });
    expect(await w.backend.get(scope, 'zz')).toBeUndefined();
  });
});

describe('8 the store root', () => {
  it('a folder under a .knowl/config.json ancestor resolves there', async () => {
    const w = world();
    const root = project();
    const deep = path.join(root, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    await ready(w, deep);
    expect(w.spawns[0]!.cwd).toBe(root);
    expect(w.spawns[0]!.args.slice(1)).toEqual(['serve', '--host', 'reins']);
    expect(w.spawns[0]!.env.KNOWL_NO_UPDATE_CHECK).toBe('1');
    expect(w.spawns[0]!.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBe('1');
  });
  it('a linked worktree resolves to the main checkout', async () => {
    const w = world();
    const main = project({ config: false });
    const gd = path.join(main, '.git', 'worktrees', 'wt');
    fs.mkdirSync(gd, { recursive: true });
    fs.writeFileSync(path.join(gd, 'commondir'), '../..\n');
    const wt = tmp();
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gd}\n`);
    const h = await ready(w, wt);
    expect(w.spawns[0]!.cwd).toBe(main);
    expect(h.notice).toBe(`Memory started a store in ${path.join(main, '.knowl')} for this project.`);
  });
  it('a linked worktree finds the config of the main checkout', async () => {
    const w = world();
    const main = project();
    const gd = path.join(main, '.git', 'worktrees', 'wt');
    fs.mkdirSync(gd, { recursive: true });
    fs.writeFileSync(path.join(gd, 'commondir'), '../..\n');
    const wt = tmp();
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gd}\n`);
    const h = await ready(w, wt);
    expect(w.spawns[0]!.cwd).toBe(main);
    expect(h.notice).toBeUndefined();
  });
  it('a plain git repo resolves to its root; the first start says so and the second does not', async () => {
    const w = world();
    const root = project({ config: false });
    const first = await ready(w, root);
    expect(w.spawns[0]!.cwd).toBe(root);
    expect(first.notice).toBe(`Memory started a store in ${path.join(root, '.knowl')} for this project.`);
    const second = await ready(w, root);
    expect(second.notice).toBeUndefined();
    expect(w.spawns).toHaveLength(1);
  });
  it('a folder with no repo is unsupported and nothing is spawned', async () => {
    const w = world();
    const h = await w.backend.start({ cwd: tmp() }, new AbortController().signal);
    expect(h).toMatchObject({ state: 'unsupported', words: 'Memory needs a git repository here.' });
    expect(w.spawns).toHaveLength(0);
    expect((await w.backend.health({ cwd: tmp() })).state).toBe('unsupported');
  });
  it('a repo that opted out of auto-init, or holds a skill trust file, is unsupported', async () => {
    const trust = project({ config: false });
    fs.mkdirSync(path.join(trust, '.knowl'));
    fs.writeFileSync(path.join(trust, '.knowl', 'skill-trust.json'), '{}');
    const w = world();
    expect((await w.backend.start({ cwd: trust }, new AbortController().signal)).state).toBe('unsupported');
    const off = world({}, { KNOWL_DISABLE_SERVE_AUTO_INIT: '1' });
    expect((await off.backend.start({ cwd: project({ config: false }) }, new AbortController().signal)).state).toBe('unsupported');
    expect(w.spawns.length + off.spawns.length).toBe(0);
  });
  it('a root whose .knowl is Knowl home is unsupported', async () => {
    const root = project();
    const w = world({}, { KNOWL_HOME: path.join(root, '.knowl') });
    const h = await w.backend.start({ cwd: root }, new AbortController().signal);
    expect(h).toMatchObject({ state: 'unsupported', words: 'Memory needs a git repository here.' });
    expect(w.spawns).toHaveLength(0);
  });
});
