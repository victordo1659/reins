// W3 C2a: the Knowl backend core (store root, pool, lifecycle, handshake, version guard, the read and edit path) against a scripted fake child.
import { exec, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enumOf } from '../src/mods/memory-knowl/client.js';
import activate, { globalKnowl, knowlBackend, oneAtATime, WARM_QUERY } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';
import { PACK_DIR, packMods } from '../../core/test/pack.js';
import { checkReal } from './knowl-env.js';
import { fakeMemory } from './memory-fake.js';

// Every shell line the backend runs goes through exec: the real one still runs, the calls are recorded.
vi.mock('node:child_process', async (orig) => {
  const m = await orig<typeof import('node:child_process')>();
  return { ...m, exec: vi.fn(m.exec) };
});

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
  const knowlHome = path.join(tmp(), 'knowl-home');
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.4', tools: TOOLS, answers: {}, warm: WARM_QUERY, ...cfg }));
  const spawns: Spawned[] = [];
  const calls: Array<{ name: string; arguments: Record<string, any> }> = [];
  const warms: string[] = [];   // the start-up searches, kept apart from calls
  const roots: unknown[] = [];  // the project each call named (the shared server answers for many)
  const host: MemoryHost = {
    home,
    helperEnv: () => ({ ...process.env, FAKE_KNOWL: file, npm_config_prefix: home, KNOWL_HOME: knowlHome, ...env }),
    killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
    spawnNode: (args, o) => {
      const child = spawn(process.execPath, [FAKE, ...args.slice(1)], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true });
      const s: Spawned = { args, cwd: o.cwd, env: o.env, child, closed: false };
      const send = child.stdin.write.bind(child.stdin);
      child.stdin.write = ((chunk: any, ...rest: any[]) => { try { const m = JSON.parse(String(chunk)); if (m.method === 'tools/call') { const { __projectRoot, ...args } = m.params?.arguments ?? {}; roots.push(__projectRoot); if (args.query === WARM_QUERY) warms.push(m.params.name); else calls.push({ ...m.params, arguments: args }); } } catch { /* not a call */ } return send(chunk, ...rest); }) as typeof child.stdin.write;
      child.on('close', () => { s.closed = true; });
      spawns.push(s);
      return child;
    },
  };
  const backend = knowlBackend(host);
  backends.push(backend);
  return { home, knowlHome, host, spawns, calls, warms, roots, backend, file };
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

describe('oneAtATime', () => {
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const held = () => { let ok!: (v: string) => void; const p = new Promise<string>((r) => { ok = r; }); return { p, ok }; };
  it('sends the next call of a key when the one before has answered, also after an error; another key does not wait', async () => {
    const turn = oneAtATime();
    const a = held();
    const sent: string[] = [];
    const go = (key: string, name: string, p: Promise<string>) => turn(key, () => { sent.push(name); return p; });
    const one = go('p', 'one', a.p);
    const two = go('p', 'two', Promise.reject(new Error('no')));
    const three = go('p', 'three', Promise.resolve('3'));
    expect(await go('q', 'other', Promise.resolve('o'))).toBe('o');
    expect(sent).toEqual(['one', 'other']);
    a.ok('1');
    expect(await one).toBe('1');
    await expect(two).rejects.toThrow('no');
    expect(await three).toBe('3');
    expect(sent).toEqual(['one', 'other', 'two', 'three']);
  });
  it('a caller that stops waiting is told at once, the next still waits for the answer, and a stopped call in the queue is never sent', async () => {
    const turn = oneAtATime();
    const a = held();
    const sent: string[] = [];
    const [s1, s2] = [new AbortController(), new AbortController()];
    const one = turn('p', () => { sent.push('one'); return a.p; }, s1.signal);
    const two = turn('p', () => { sent.push('two'); return Promise.resolve('2'); }, s2.signal);
    const three = turn('p', () => { sent.push('three'); return Promise.resolve('3'); });
    await tick();
    s1.abort(new Error('late'));
    s2.abort(new Error('gone'));
    await expect(one).rejects.toThrow('late');
    await expect(two).rejects.toThrow('gone');
    await tick();
    expect(sent).toEqual(['one']);
    a.ok('1');
    expect(await three).toBe('3');
    expect(sent).toEqual(['one', 'three']);
  });
  it('a call that never answers holds up the next one only for so long', async () => {
    const turn = oneAtATime(20);
    void turn('p', () => new Promise(() => undefined));
    expect(await turn('p', () => Promise.resolve('next'))).toBe('next');
  });
});

describe('list: the kind and the hidden notes', () => {
  it('asks Knowl for the kind, so a note older than the newest 25 is found', async () => {
    const w = world({ answers: { knowl_query: [text([{ ...row('d1', 'project'), category: 'decision' }])] } });
    expect((await w.backend.list({ cwd: project() }, { kind: 'decision', limit: 25 })).map((i) => i.id)).toEqual(['d1']);
    expect(w.calls[0]!.arguments).toMatchObject({ category: 'decision', limit: 25 });
  });
  it('marks the hidden notes, which come after the others', async () => {
    const w = world({ answers: { knowl_query: [text([row('a1', 'project')]), text([row('h1', 'project')])] } });
    const got = await w.backend.list({ cwd: project() }, { hidden: true, limit: 25 });
    expect(got.map((i) => [i.id, i.status, i.hidden === true])).toEqual([['a1', 'active', false], ['h1', 'archived', true]]);
  });
});

describe('activate', () => {
  it('registers one factory and does nothing else', () => {
    const made: unknown[] = [];
    activate({ registerMemory: (f) => { made.push(f); return () => {}; } });
    expect(made).toHaveLength(1);
    expect(typeof made[0]).toBe('function');
  });
});

describe('1 the handshake: version and tools', () => {
  it('start runs one search before it says ready, so the first reply does not set up the search model', async () => {
    const w = world();
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('ready');
    expect(w.warms).toEqual(['knowl_query']);
    expect(w.calls).toEqual([]);
  });
  it('a Knowl outside the range is unsupported and the words name it', async () => {
    const w = world({ version: '5.20.0' });
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('unsupported');
    expect(h.words).toMatch(/^Memory is off: this Knowl \(5\.20\.0\) /);
    expect(h.words).toContain('>=5.28.4 <6.0.0');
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
    expect(h.version).toBe('5.28.4');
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
    expect(h.words).toBe("This project's memory was last opened by Knowl 5.30.0; the Knowl Reins uses (5.28.4) is older. Choose your installed Knowl in Settings or update Reins.");
  });
  it('a normal start records the version for the root', async () => {
    const w = world();
    const cwd = project();
    await ready(w, cwd);
    expect(JSON.parse(fs.readFileSync(path.join(w.home, 'memory-knowl.json'), 'utf8'))).toEqual({ [keyOf(cwd)]: '5.28.4' });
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
  it('W58: a death in the middle of an agent tool call is thrown as down, and so is a call while it stays down', async () => {
    const w = world({ exitAfter: 1 });
    const cwd = project();
    await ready(w, cwd);
    const call = () => w.backend.callTool!({ cwd }, 'knowl_query', { query: 'x' }, new AbortController().signal);
    await expect(call()).rejects.toMatchObject({ down: true, message: expect.stringMatching(/^Memory stopped\./) });
    await expect(call()).rejects.toMatchObject({ down: true });
  });
  it('W58: a Knowl that failed to start gives its words, not "still starting"', async () => {
    const w = world();
    fs.writeFileSync(w.file, '{ not json');
    const c = await w.backend.hostConfig!('reins', { cwd: project() });
    expect(c?.pending).toBeTruthy();
    expect(c?.pending).not.toMatch(/still starting/);
  });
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
  it('every project shares one process, and each call names its own project', async () => {
    const w = world();
    const [a, b] = [project(), project()];
    await ready(w, a);
    await ready(w, b);
    expect(w.spawns).toHaveLength(1);
    expect(w.spawns[0]!.cwd).toBe(fs.realpathSync.native(w.knowlHome));
    expect(w.roots).toEqual([a, b]);
    await w.backend.stopAll();
    expect(w.spawns[0]!.closed).toBe(true);
  });
  it('drops the least recently used project over maxProjects; the shared process stays', async () => {
    const w = world();
    w.backend.configure({}, { maxProjects: 2, idleMinutes: 30 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const [a, b, c] = [project(), project(), project()];
    await ready(w, a);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, b);
    await vi.advanceTimersByTimeAsync(1);
    await ready(w, c);
    expect(w.spawns).toHaveLength(1);
    expect(w.spawns[0]!.closed).toBe(false);
    expect((await w.backend.health({ cwd: a })).state).toBe('stopped');
    expect((await w.backend.health({ cwd: c })).state).toBe('ready');
  });
  it('stopUnused keeps the open folders and drops the others; the shared process stays', async () => {
    const w = world();
    w.backend.configure({}, { maxProjects: 4, idleMinutes: 30 });
    const [a, b, c] = [project(), project(), project()];
    for (const d of [a, b, c]) await ready(w, d);
    await w.backend.stopUnused([a]);
    expect(w.spawns.map((s) => s.closed)).toEqual([false]);
    expect((await w.backend.health({ cwd: a })).state).toBe('ready');
    expect((await w.backend.health({ cwd: b })).state).toBe('stopped');
  });
});

describe('5b the shared process', () => {
  it('the start-up timer of the first project never cancels later calls of any project', async () => {
    const w = world({ warmDelayMs: 300, answers: { knowl_query: [text([row('a', 'project')])] } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const cwd = project();
    const started = w.backend.start({ cwd }, new AbortController().signal);
    await vi.waitFor(() => expect(w.warms).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(31_000);   // the 30 s start-up timer fires while the start-up search runs
    vi.useRealTimers();
    expect((await started).state).toBe('ready');
    expect((await w.backend.list({ cwd }, { limit: 5 })).map((i) => i.id)).toEqual(['a']);
  });
  it('a process that dies during the start-up search leaves the project in error, not ready', async () => {
    const w = world({ warmExit: true });
    const h = await w.backend.start({ cwd: project() }, new AbortController().signal);
    expect(h.state).toBe('error');
  });
});

describe('6 idle', () => {
  it('a call keeps a project; idleMinutes without one drops it, and the shared process stops with the last project', async () => {
    const w = world({ answers: { knowl_query: [text([row('a', 'project')])] } });
    w.backend.configure({}, { maxProjects: 4, idleMinutes: 30 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const cwd = project();
    await ready(w, cwd);
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    await w.backend.list({ cwd }, { limit: 5 });
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect((await w.backend.health({ cwd })).state).toBe('ready');
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await w.backend.health({ cwd })).state).toBe('stopped');
    // the last project gone: the shared process stops too
    await vi.waitFor(() => expect(w.spawns[0]!.closed).toBe(true));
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
    expect(w.roots[0]).toBe(root);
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
    expect(w.roots[0]).toBe(main);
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
    expect(w.roots[0]).toBe(main);
    expect(h.notice).toBeUndefined();
  });
  it('a plain git repo resolves to its root; the first start says so and the second does not', async () => {
    const w = world();
    const root = project({ config: false });
    const first = await ready(w, root);
    expect(w.roots[0]).toBe(root);
    expect(first.notice).toBe(`Memory started a store in ${path.join(root, '.knowl')} for this project.`);
    const second = await ready(w, root);
    expect(second.notice).toBeUndefined();
    expect(w.spawns).toHaveLength(1);
  });
  it('a new store in a git repo is ignored before Knowl writes to it, so git never sees it as changes', async () => {
    const root = project({ config: false });
    const w = world();
    const h = w.backend.start({ cwd: root }, new AbortController().signal);
    expect(fs.readdirSync(path.join(root, '.knowl'))).toEqual(['.gitignore']);   // before the first answer of Knowl
    expect(fs.readFileSync(path.join(root, '.knowl', '.gitignore'), 'utf8')).toBe('*\n');
    await h;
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

const LIMITS = { maxProjects: 4, idleMinutes: 30 };
/** A stand-in Knowl install: <dir>/package.json, <dir>/dist/index.js and, when given, <dir>/LICENSE. Returns the entry path. */
function program(o: { name?: string; version?: string; license?: string } = {}) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: o.name ?? '@dat999zx/knowl', version: o.version ?? '5.29.0' }));
  fs.writeFileSync(path.join(dir, 'dist', 'index.js'), '');
  if (o.license !== undefined) fs.writeFileSync(path.join(dir, 'LICENSE'), o.license);
  return path.join(dir, 'dist', 'index.js');
}

describe('9 write', () => {
  const note = { purpose: 'outcome' as const, title: 'ship ended well', text: 'It ran 3 steps.', paths: ['src/a.ts'], inferred: true, by: { session: 's1', runId: 'r7', workflow: 'ship' } };
  const stored = text('Successfully stored state newid1 (x)');
  it('finds the previous note, passes it as supersedes and tags the note', async () => {
    const w = world({ answers: { knowl_query: [text([row('prev1', 'project')])], knowl_store: [stored] } });
    const scope = { cwd: project() };
    expect(await w.backend.write(scope, note)).toEqual({ id: 'newid1', kind: 'state' });
    expect(w.calls[0]).toMatchObject({ name: 'knowl_query', arguments: { tags: ['reins', 'playbook:ship'], limit: 1 } });
    expect(w.calls[1]!.name).toBe('knowl_store');
    expect(w.calls[1]!.arguments.local).toBe(true);   // a run note never travels to the team cloud
    expect(w.calls[1]!.arguments).toMatchObject({ category: 'state', title: 'ship ended well', content: 'It ran 3 steps.', supersedes: 'prev1', provenance: 'inferred', affectedPaths: ['src/a.ts'], tags: ['reins', 'run:r7', 'session:s1', 'playbook:ship'] });
  });
  it('with no previous note there is no supersedes; facts Reins measured are observed', async () => {
    const w = world({ answers: { knowl_query: [text([])], knowl_store: [stored] } });
    await w.backend.write({ cwd: project() }, { ...note, inferred: false });
    expect(w.calls[1]!.arguments.supersedes).toBeUndefined();
    expect(w.calls[1]!.arguments.provenance).toBe('observed');
  });
  it('a conflict answer is a skipped store with the words', async () => {
    const w = world({ answers: { knowl_query: [text([])], knowl_store: [{ content: text('KNOWLEDGE_CONFLICT: key is taken'), isError: true }] } });
    expect(await w.backend.write({ cwd: project() }, note)).toEqual({ skipped: 'Another run of this playbook wrote its note first.' });
  });
  it('a live enum without the run note kind is skipped and nothing is stored', async () => {
    const tools = JSON.parse(JSON.stringify(TOOLS)) as typeof TOOLS;
    const cat = (tools.find((t) => t.name === 'knowl_store')!.inputSchema as any).properties.category;
    cat.enum = cat.enum.filter((k: string) => k !== 'state');
    const w = world({ tools, answers: { knowl_store: [stored] } });
    expect(await w.backend.write({ cwd: project() }, note)).toEqual({ skipped: 'This Knowl has no kind for run notes.' });
    expect(w.calls).toHaveLength(0);
  });
  it('a ready backend can pack, write and take feedback; without the feedback tool it cannot', async () => {
    const h = await ready(world(), project());
    expect(h.can).toEqual(expect.arrayContaining(['pack', 'recall', 'write', 'edit', 'hide', 'feedback', 'history']));
    const less = await ready(world({ tools: TOOLS.filter((t) => t.name !== 'knowl_feedback') }), project());
    expect(less.can).not.toContain('feedback');
  });
});

describe('9b pack, feedback, hidden rows', () => {
  it('pack asks for a context within the budget and makes one line per item', async () => {
    const ctx = { sections: [{ name: 'a', items: [{ category: 'decision', title: 'Use libsql', content: 'We use libsql.\nSecond line' }], estimatedTokens: 20 }], estimatedTokens: 20 };
    const w = world({ answers: { knowl_context: [text(ctx)] } });
    const p = await w.backend.pack({ cwd: project() }, { tokens: 500 }, new AbortController().signal);
    expect(p.text).toBe('- [decision] Use libsql: We use libsql.');
    expect(p.titles).toEqual(['Use libsql']);
    expect(p.tokens).toBeGreaterThan(0);
    expect(w.calls[0]).toMatchObject({ name: 'knowl_context', arguments: { tokenBudget: 500 } });
  });
  it('pack below 100 tokens asks nothing', async () => {
    const w = world();
    expect(await w.backend.pack({ cwd: project() }, { tokens: 99 }, new AbortController().signal)).toEqual({ text: '', tokens: 0, titles: [] });
    expect(w.calls).toHaveLength(0);
  });
  it('feedback sends itemId and useful', async () => {
    const w = world({ answers: { knowl_query: [text([row('p1', 'project')])], knowl_feedback: [text('Thanks.')] } });
    const scope = { cwd: project() };
    await w.backend.list(scope, { limit: 5 });
    await w.backend.feedback!(scope, 'p1', { useful: false });
    expect(w.calls.at(-1)).toMatchObject({ name: 'knowl_feedback', arguments: { itemId: 'p1', useful: false } });
  });
  it('list rows carry a status: the archived merge is told apart', async () => {
    const w = world({ answers: { knowl_query: [text([row('p1', 'project')]), text([row('h1', 'project')])], knowl_update: [text('Successfully updated item h1 (fresh)')] } });
    const scope = { cwd: project() };
    const items = await w.backend.list(scope, { limit: 10, hidden: true });
    expect(items.map((i) => [i.id, i.status])).toEqual([['p1', 'active'], ['h1', 'archived']]);
    await expect(w.backend.hide(scope, 'h1', false)).resolves.toBeUndefined();
  });
});

describe('11 settings and the program path', () => {
  it('lists the three settings with their types, defaults and words; there is no hooks setting and the off choice says Off', () => {
    const b = world().backend;
    expect(b.settings.map((s) => [s.key, s.type, s.default])).toEqual([['program', 'path', ''], ['tools', 'choice', 'all'], ['embeddings', 'boolean', false]]);
    expect(b.settings.find((s) => s.key === 'embeddings')!.shownWith).toBe('program');
    expect(b.settings.find((s) => s.key === 'tools')!.choices!.map((c) => c.label)).toEqual(['All tools', 'Off']);
    expect(b.settings.find((s) => s.key === 'tools')!.choices!.map((c) => c.value)).toEqual(['all', 'off']);
    expect(b.settings.find((s) => s.key === 'embeddings')!.words).toBe('Let your Knowl download its search model (about 53 MB from huggingface.co).');
  });
  it('check refuses a relative path, a bad character, a wrong package and a long path; accepts a good one', () => {
    const b = world().backend;
    const good = program();
    expect(b.check('program', good)).toBeUndefined();
    expect(b.check('program', '')).toBeUndefined();
    expect(b.check('program', path.join('dist', 'index.js'))).toBeTruthy();
    expect(b.check('program', path.join(tmp(), 'a%b', 'dist', 'index.js'))).toBeTruthy();
    expect(b.check('program', good.replace('dist', 'di$st'))).toBeTruthy();
    expect(b.check('program', program({ name: 'left-pad' }))).toBeTruthy();
    expect(b.check('program', path.join(tmp(), 'x'.repeat(400), 'dist', 'index.js'))).toBeTruthy();
    expect(b.check('program', path.join(tmp(), 'missing', 'dist', 'index.js'))).toBeTruthy();
  });
  it('a set program is the one spawned; embeddings on lifts the model download guard only then', async () => {
    const p = program();
    const w = world();
    w.backend.configure({ program: p, embeddings: true }, LIMITS);
    await ready(w, project());
    expect(w.spawns[0]!.args[0]).toBe(p);
    expect(w.spawns[0]!.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBeUndefined();
    expect(w.spawns[0]!.env.KNOWL_NO_UPDATE_CHECK).toBe('1');
    const off = world();
    off.backend.configure({ program: p, embeddings: false }, LIMITS);
    await ready(off, project());
    expect(off.spawns[0]!.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBe('1');
    const bare = world();
    bare.backend.configure({ embeddings: true }, LIMITS);
    await ready(bare, project());
    expect(bare.spawns[0]!.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBe('1');
    expect(bare.spawns[0]!.args[0]).not.toBe(p);
  });
  it('changing the program stops the running children', async () => {
    const w = world();
    await ready(w, project());
    w.backend.configure({ program: program() }, LIMITS);
    await vi.waitFor(() => expect(w.spawns[0]!.closed).toBe(true));
  });
  it('settingsLines names the program in use and the licence, and speaks of apps, not Claude sessions', async () => {
    const w = world();
    const lines = (await w.backend.settingsLines()).map((l) => l.text);
    expect(lines[0]).toMatch(/^Knowl used by Reins: bundled \d+\.\d+\.\d+/);
    expect(lines).toContain('Knowl is open source under Apache-2.0.');
    expect(lines.some((l) => /npm i -g @dat999zx\/knowl/.test(l) && l.includes('>=5.28.4 <6.0.0'))).toBe(true);
    expect(lines.some((l) => l.includes('close the apps that use it') && !l.includes('Claude sessions'))).toBe(true);
    const own = project();
    fs.writeFileSync(path.join(own, '.mcp.json'), JSON.stringify({ mcpServers: { knowl: {} } }));
    expect((await w.backend.settingsLines({ cwd: own })).map((l) => l.text).some((l) => l.startsWith('This project has its own'))).toBe(false);
    const p = program({ version: '5.29.0' });
    w.backend.configure({ program: p }, LIMITS);
    expect((await w.backend.settingsLines()).map((l) => l.text)[0]).toBe(`Knowl used by Reins: installed 5.29.0 at ${p}`);
  });
  it('uses the global Knowl when it is newer than the bundled one and in range, else the bundled one', async () => {
    const bundled = JSON.parse(fs.readFileSync(createRequire(import.meta.url).resolve('@dat999zx/knowl/package.json'), 'utf8')).version as string;
    const [maj, min] = bundled.split('.').map(Number) as [number, number];
    const line = async (version: string) => {
      const prefix = tmp();
      const entry = globalKnowl({ npm_config_prefix: prefix });
      fs.mkdirSync(path.dirname(entry), { recursive: true });
      fs.writeFileSync(entry, '');
      fs.writeFileSync(path.join(path.dirname(entry), '..', 'package.json'), JSON.stringify({ version }));
      return (await world({}, { npm_config_prefix: prefix }).backend.settingsLines()).map((l) => l.text)[0];
    };
    expect(await line(`${maj}.${min + 1}.0`)).toBe(`Knowl used by Reins: your installed ${maj}.${min + 1}.0, newer than the bundled one`);
    expect(await line(bundled)).toBe(`Knowl used by Reins: bundled ${bundled}`);
    expect(await line('6.0.0')).toBe(`Knowl used by Reins: bundled ${bundled}`);
    expect((await world().backend.settingsLines()).map((l) => l.text)[0]).toBe(`Knowl used by Reins: bundled ${bundled}`);
  });
  it('finds the global Knowl where npm puts it', () => {
    expect(globalKnowl({ APPDATA: 'C:/U/AppData/Roaming' }, 'win32')).toBe(path.join('C:/U/AppData/Roaming', 'npm', 'node_modules', '@dat999zx', 'knowl', 'dist', 'index.js'));
    expect(globalKnowl({}, 'linux', '/usr/local/bin/node')).toBe(path.join('/usr/local', 'lib', 'node_modules', '@dat999zx', 'knowl', 'dist', 'index.js'));
    expect(globalKnowl({ npm_config_prefix: '/opt/n' }, 'linux')).toBe(path.join('/opt/n', 'lib', 'node_modules', '@dat999zx', 'knowl', 'dist', 'index.js'));
  });
  it('doctor reports versions and never spawns serve', async () => {
    const w = world();
    const lines = await w.backend.doctor();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]).toMatch(/^Knowl used by Reins: bundled /);
    expect(w.spawns.length).toBeGreaterThan(0);
    expect(w.spawns.every((s) => !s.args.includes('serve'))).toBe(true);
  });
});

describe('12 packaging facts and actions', () => {
  it('the memory mod is not a pack mod', () => {
    expect(packMods(PACK_DIR).map((m) => m.id)).not.toContain('memory-knowl');
  });
  it('writeTools are the write names and nothing else', () => {
    const mod = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/memory-knowl/mod.json', import.meta.url)), 'utf8')).knowl.write as string[];
    const got = world().backend.writeTools;
    expect(got).toEqual(mod);
    expect(got).toContain('knowl_store');
    expect(got.some((n) => n.startsWith('mcp__'))).toBe(false);
  });
  it('lists the six actions', () => {
    expect(world().backend.actions().map((a) => a.id)).toEqual(['check', 'backup', 'restart', 'find', 'bundled', 'license']);
  });
  it('license returns the bundled text, or the installed one cut at 64 KB', async () => {
    const bundled = await world().backend.act('license');
    expect(bundled.words).toBeTruthy();
    expect(bundled.lines!.join('\n')).toMatch(/Apache License/);
    const w = world();
    w.backend.configure({ program: program({ license: `${'L'.repeat(79)}\n`.repeat(900) }) }, LIMITS);
    const big = await w.backend.act('license');
    expect(big.lines![big.lines!.length - 1]).toBe('(cut at 64 KB)');
    expect(big.lines!.join('\n').length).toBeLessThanOrEqual(64 * 1024 + 20);
    expect(big.lines!.length).toBeGreaterThan(100);
    const small = world();
    small.backend.configure({ program: program({ license: 'tiny\n' }) }, LIMITS);
    expect((await small.backend.act('license')).lines).toEqual(['tiny']);
  });
  it('backup runs export into the Reins home; check runs doctor in the project root; neither runs serve', async () => {
    const w = world();
    const cwd = project();
    const b = await w.backend.act('backup', { cwd });
    const exp = w.spawns.find((s) => s.args[1] === 'export')!;
    expect(exp.cwd).toBe(cwd);
    expect(exp.args[2]!.startsWith(path.join(w.home, 'memory-backups'))).toBe(true);
    expect(b.words).toBeTruthy();
    const c = await w.backend.act('check', { cwd });
    expect(w.spawns.find((s) => s.args[1] === 'doctor')!.cwd).toBe(cwd);
    expect(c.words).toBeTruthy();
    expect(w.spawns.every((s) => !s.args.includes('serve'))).toBe(true);
    expect((await w.backend.act('backup')).words).toMatch(/project/i);
  });
  it('a backup never writes over another: a taken name and a second backup get their own', async () => {
    const w = world();
    const cwd = project();
    const dir = path.join(w.home, 'memory-backups');
    const taken = path.join(dir, `${path.basename(cwd)}-${new Date().toISOString().slice(0, 10)}.jsonl`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(taken, 'the notes of another project');
    await Promise.all([w.backend.act('backup', { cwd }), w.backend.act('backup', { cwd })]);
    const files = w.spawns.filter((s) => s.args[1] === 'export').map((s) => s.args[2]!);
    expect(new Set([taken, ...files]).size).toBe(3);
  });
  it('bundled and an unknown action answer in words', async () => {
    const w = world();
    expect(await w.backend.act('bundled')).toMatchObject({ words: expect.any(String), settings: { program: '' } });
    expect((await w.backend.act('zap')).words).toBeTruthy();
  });
});

describe('13 F1: the fixes of the whole-part review', () => {
  it('B2 a query asks for this repo only (scope local beside explain); with a workspace active an own row carries its repo name and is still own', async () => {
    const w = world({ answers: { knowl_query: [text([{ ...row('p1'), repo: 'this-repo' }])] } });
    const scope = { cwd: project() };
    const got = await w.backend.recall(scope, { text: 'port', limit: 5 }, new AbortController().signal);
    expect(w.calls[0]!.arguments).toMatchObject({ explain: true, scope: 'local' });
    expect(got.map((i) => [i.id, i.own])).toEqual([['p1', true]]);
  });
  it('N1 the lines run in the Reins home, never in the folder Reins was started from', async () => {
    vi.mocked(exec).mockClear();
    const w = world();
    await w.backend.settingsLines();
    await w.backend.act('find');
    await w.backend.doctor();
    const lines = vi.mocked(exec).mock.calls.filter((c) => /^(knowl --version|npm root -g)$/.test(String(c[0])));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const c of lines) expect((c[1] as { cwd?: string }).cwd).toBe(w.home);
  });
  it('N6 feedback for a note the backend never listed as its own is refused', async () => {
    const w = world({ answers: { knowl_feedback: [text('Thanks.')] } });
    await expect(w.backend.feedback!({ cwd: project() }, 'g1', { useful: true })).rejects.toThrow(/another store/);
    expect(w.calls.some((c) => c.name === 'knowl_feedback')).toBe(false);
  });
  it('N8 a run note is tagged with its session and agent, and get() gives them back', async () => {
    const full = { id: 'p1', category: 'state', title: 'T', content: 'C', status: 'active', tags: ['reins', 'run:r1', 'session:s9', 'agent:claude-opus', 'playbook:ship'] };
    const w = world({ answers: { knowl_query: [text([]), text([full])], knowl_store: [text('Successfully stored state newid1 (x)')], knowl_timeline: [text([])] } });
    const scope = { cwd: project() };
    await w.backend.write(scope, { purpose: 'outcome', title: 'T', text: 'C', inferred: false, by: { session: 's9', agent: 'claude-opus', runId: 'r1', workflow: 'ship' } });
    expect(w.calls.find((c) => c.name === 'knowl_store')!.arguments.tags).toEqual(['reins', 'run:r1', 'session:s9', 'agent:claude-opus', 'playbook:ship']);
    expect(await w.backend.get(scope, 'p1')).toMatchObject({ session: 's9', agent: 'claude-opus', runId: 'r1' });
  });
  it('N9 the bundled action hands the setting back (program empty); the words name no box', async () => {
    const r = await world().backend.act('bundled');
    expect(r.settings).toEqual({ program: '' });
    expect(r.words).not.toMatch(/box/i);
  });
  it('N10 the update advice for an installed Knowl says Reins holds its files and stops them with Memory off', async () => {
    const w = world();
    const bundled = (await w.backend.settingsLines()).map((l) => l.text).find((l) => l.startsWith('To update'))!;
    expect(bundled).not.toMatch(/Reins' own Knowl/);
    w.backend.configure({ program: program() }, LIMITS);
    const line = (await w.backend.settingsLines()).map((l) => l.text).find((l) => l.startsWith('To update'))!;
    expect(line).toMatch(/Reins' own Knowl process/);
    expect(line).toMatch(/stopped/);
    expect(line).toContain('npm i -g @dat999zx/knowl');
  });
  it('N11 a missing bundled Knowl fails the REAL groups when REINS_REQUIRE_REAL=1, and only then', () => {
    expect(() => checkReal(undefined, { REINS_REQUIRE_REAL: '1' })).toThrow(/REINS_REQUIRE_REAL/);
    expect(() => checkReal(undefined, {})).not.toThrow();
    expect(() => checkReal('/some/entry.js', { REINS_REQUIRE_REAL: '1' })).not.toThrow();
  });
});

describe('14 W4 A3: notes, the store key, the durable own set', () => {
  const noteW = { purpose: 'note' as const, title: 'Port is 8080', text: 'The dev server listens on 8080.', inferred: true, by: { session: 's1', agent: 'a1' } };
  const noFact = () => {
    const tools = JSON.parse(JSON.stringify(TOOLS)) as typeof TOOLS;
    const cat = (tools.find((t) => t.name === 'knowl_store')!.inputSchema as any).properties.category;
    cat.enum = cat.enum.filter((k: string) => k !== 'fact');
    return tools;
  };
  const ownFile = (home: string, cwd: string) => path.join(home, 'memory-knowl', 'own', createHash('sha256').update(keyOf(cwd)).digest('hex').slice(0, 16) + '.json');

  it('1 a note is a fact, inferred, tagged, local, with no conflict key and no query before it', async () => {
    const w = world({ answers: { knowl_store: [text('Successfully stored fact n1 (x)')] } });
    expect(await w.backend.write({ cwd: project() }, noteW)).toEqual({ id: 'n1', kind: 'fact' });
    expect(w.calls).toHaveLength(1);
    expect(w.calls[0]).toMatchObject({ name: 'knowl_store', arguments: { category: 'fact', title: 'Port is 8080', content: 'The dev server listens on 8080.', provenance: 'inferred', tags: ['reins', 'session:s1', 'agent:a1'], local: true } });
    for (const k of ['conflictKey', 'conflictExclusive', 'supersedes']) expect(w.calls[0]!.arguments).not.toHaveProperty(k);
  });
  it('2 without a fact kind in the live enum a note is skipped and can lacks note; with it, can has note', async () => {
    const w = world({ tools: noFact(), answers: { knowl_store: [text('Successfully stored fact n1 (x)')] } });
    const cwd = project();
    expect((await ready(w, cwd)).can).not.toContain('note');
    expect(await w.backend.write({ cwd }, noteW)).toEqual({ skipped: 'This Knowl has no kind for notes.' });
    expect(w.calls).toHaveLength(0);
    expect((await ready(world(), project())).can).toContain('note');
  });
  it('3 an unknown purpose is skipped and sends no store call', async () => {
    const w = world({ answers: { knowl_store: [text('Successfully stored fact n1 (x)')] } });
    const r = await w.backend.write({ cwd: project() }, { ...noteW, purpose: 'other' as never });
    expect(r).toHaveProperty('skipped');
    expect(w.calls.some((c) => c.name === 'knowl_store')).toBe(false);
  });
  it('4 a duplicate answer gives duplicate true and the id is still own', async () => {
    const w = world({ answers: { knowl_store: [text('NOT STORED: this is already known as item dup1')], knowl_update: [text('Successfully updated item dup1 (x)')] } });
    const scope = { cwd: project() };
    expect(await w.backend.write(scope, noteW)).toEqual({ id: 'dup1', kind: 'fact', duplicate: true });
    await expect(w.backend.hide(scope, 'dup1', true)).resolves.toBeUndefined();
    // present case: a new store carries no duplicate member
    const v = world({ answers: { knowl_store: [text('Successfully stored fact n2 (x)')] } });
    expect(await v.backend.write({ cwd: project() }, noteW)).not.toHaveProperty('duplicate');
  });
  it('5 health serves the store key whatever the state; start does not; a plain folder has none', async () => {
    const w = world();
    const cwd = project();
    expect(await w.backend.health({ cwd })).toMatchObject({ state: 'stopped', store: keyOf(cwd) });
    const started = await ready(w, cwd);
    expect(started).not.toHaveProperty('store');
    expect(await w.backend.health({ cwd })).toMatchObject({ state: 'ready', store: keyOf(cwd) });
    const main = project();
    const gd = path.join(main, '.git', 'worktrees', 'wt');
    fs.mkdirSync(gd, { recursive: true });
    fs.writeFileSync(path.join(gd, 'commondir'), '../..\n');
    const wt = tmp();
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gd}\n`);
    expect((await w.backend.health({ cwd: wt })).store).toBe(keyOf(main));
    const plain = await w.backend.health({ cwd: tmp() });
    expect(plain.state).toBe('unsupported');
    expect(plain).not.toHaveProperty('store');
  });
  it('6 get says hidden and live from the status', async () => {
    const full = (id: string, status: string) => ({ id, category: 'fact', title: 'T', content: 'C', status, tags: [] });
    const w = world({ answers: { knowl_query: [text([full('a', 'archived')]), text([full('b', 'active')]), text([full('c', 'superseded')])], knowl_timeline: [text([])] } });
    const scope = { cwd: project() };
    expect(await w.backend.get(scope, 'a')).toMatchObject({ hidden: true, live: false });
    expect(await w.backend.get(scope, 'b')).toMatchObject({ hidden: false, live: true });
    expect(await w.backend.get(scope, 'c')).toMatchObject({ hidden: false, live: false });
  });
  it('7 the own set outlives the backend: a new backend on the same home still hides a listed id', async () => {
    const cwd = project();
    const w = world({ answers: { knowl_query: [text([row('p1', 'project')])], knowl_update: [text('Successfully updated item p1 (x)')], knowl_timeline: [text([])] } });
    await w.backend.list({ cwd }, { limit: 5 });
    const file = ownFile(w.home, cwd);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(['p1']);
    const b2 = knowlBackend(w.host);
    backends.push(b2);
    expect(await b2.get({ cwd }, 'p1')).toMatchObject({ id: 'p1', own: true });
    await expect(b2.hide({ cwd }, 'p1', true)).resolves.toBeUndefined();
    // a file that does not parse reads as empty
    fs.writeFileSync(file, 'not json');
    const b3 = knowlBackend(w.host);
    backends.push(b3);
    await expect(b3.hide({ cwd }, 'p1', true)).rejects.toThrow(/another store/);
  });
  it('7b the file is written only for a new id, once per call, at most 5,000 ids, oldest first', async () => {
    const cwd = project();
    const w = world({ answers: { knowl_query: [text([row('p1', 'project')]), text([row('p1', 'project')]), text([row('p1', 'project'), row('p2', 'project')])] } });
    await w.backend.list({ cwd }, { limit: 5 });
    const file = ownFile(w.home, cwd);
    fs.rmSync(file);
    await w.backend.list({ cwd }, { limit: 5 });
    expect(fs.existsSync(file)).toBe(false);
    await w.backend.list({ cwd }, { limit: 5 });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(['p1', 'p2']);
    const many = Array.from({ length: 5010 }, (_, i) => row(`m${i}`, 'project'));
    const v = world({ answers: { knowl_query: [text(many)] } });
    const there = project();
    await v.backend.list({ cwd: there }, { limit: 25 });
    const ids = JSON.parse(fs.readFileSync(ownFile(v.home, there), 'utf8')) as string[];
    expect(ids).toHaveLength(5000);
    expect(ids[0]).toBe('m10');
    expect(ids.at(-1)).toBe('m5009');
  });
});

describe('15 W5 B1: the folder it would create, and tool words', () => {
  it('1 creates is the repo .knowl when there is no config; none with a config; none for a plain folder', async () => {
    const w = world();
    const bare = project({ config: false });
    expect((await w.backend.health({ cwd: bare })).creates).toBe(path.join(bare, '.knowl'));
    expect(await w.backend.health({ cwd: project() })).not.toHaveProperty('creates');
    const plain = await w.backend.health({ cwd: tmp() });
    expect(plain.state).toBe('unsupported');
    expect(plain).not.toHaveProperty('creates');
    expect(w.spawns).toHaveLength(0);
  });
  it('2 toolText answers its own server from the words file before any start', () => {
    const w = world();
    expect(w.backend.toolText?.('knowl', 'knowl_query')).toBe("Search this project's memory");
    expect(w.spawns).toHaveLength(0);
    expect(w.backend.toolText?.('claude_ai_knowl', 'knowl_query')).toBeUndefined();
    expect(w.backend.toolText?.('knowl', 'no_such_tool')).toBeUndefined();
  });
  it('3 a tool the words file lacks gets the first line of its tools/list description once the child has started', async () => {
    const w = world();
    const first = (TOOLS.find((t) => t.name === 'knowl_drift') as unknown as { description: string }).description.split('\n')[0]!.trim().slice(0, 300);
    expect(w.backend.toolText?.('knowl', 'knowl_drift')).toBeUndefined();
    await ready(w, project());
    expect(w.backend.toolText?.('knowl', 'knowl_drift')).toBe(first);
    expect(w.backend.toolText?.('claude_ai_knowl', 'knowl_drift')).toBeUndefined();
  });
});

describe('16 W6 A5: user words, keyed notes, the not-by-Reins list', () => {
  const noteW = { purpose: 'note' as const, title: 'Port is 8080', text: 'The dev server listens on 8080.', by: { session: 's1' } };
  const stored = text('Successfully stored fact n1 (x)');
  it("a user's words are user_stated", async () => {
    const w = world({ answers: { knowl_store: [stored] } });
    await w.backend.write({ cwd: project() }, { ...noteW, inferred: false });
    expect(w.calls[0]!.arguments.provenance).toBe('user_stated');
  });
  it('an AI note stays inferred', async () => {
    const w = world({ answers: { knowl_store: [stored] } });
    await w.backend.write({ cwd: project() }, { ...noteW, inferred: true });
    expect(w.calls[0]!.arguments.provenance).toBe('inferred');
  });
  it('a keyed note supersedes the earlier one and answers replaced', async () => {
    const w = world({ answers: { knowl_query: [text([row('prev1', 'project')])], knowl_store: [stored] } });
    expect(await w.backend.write({ cwd: project() }, { ...noteW, inferred: true, key: 'port' })).toEqual({ id: 'n1', kind: 'fact', replaced: 'prev1' });
    expect(w.calls[0]).toMatchObject({ name: 'knowl_query', arguments: { tags: ['reins', 'key:port'], limit: 1 } });
    expect(w.calls[1]!.arguments).toMatchObject({ supersedes: 'prev1', conflictKey: 'reins/port', conflictExclusive: true, tags: ['reins', 'session:s1', 'key:port'] });
    const none = world({ answers: { knowl_query: [text([])], knowl_store: [stored] } });
    expect(await none.backend.write({ cwd: project() }, { ...noteW, inferred: true, key: 'port' })).toEqual({ id: 'n1', kind: 'fact' });
    expect(none.calls[1]!.arguments).not.toHaveProperty('supersedes');
  });
  it('an outcome with a key and no workflow is tagged key and not playbook:undefined', async () => {
    const w = world({ answers: { knowl_query: [text([])], knowl_store: [text('Successfully stored state o1 (x)')] } });
    await w.backend.write({ cwd: project() }, { purpose: 'outcome', title: 'job', text: 'It ran.', inferred: true, key: 'job-7', by: { session: 's1' } });
    expect(w.calls[0]).toMatchObject({ arguments: { tags: ['reins', 'key:job-7'] } });
    expect(w.calls[1]!.arguments.conflictKey).toBe('reins/job-7');
    expect(w.calls[1]!.arguments.tags).toEqual(['reins', 'session:s1', 'key:job-7']);
    expect(JSON.stringify(w.calls)).not.toContain('undefined');
  });
  it('a list with no byReins asks for Math.min(25, limit) and keeps every item; byReins true filters by tag', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ ...row(`r${i}`, 'project'), tags: i < 2 ? [] : ['reins'] }));
    const w = world({ answers: { knowl_query: [text(rows)] } });
    const scope = { cwd: project() };
    const got = await w.backend.list(scope, { limit: 7 });
    expect(w.calls[0]!.arguments.limit).toBe(7);
    expect(w.calls[0]!.arguments).not.toHaveProperty('tags');
    expect(got.length).toBeGreaterThan(2);   // the stub ignores limit; nothing is dropped by tag
    await w.backend.list(scope, { limit: 99 });
    expect(w.calls[1]!.arguments.limit).toBe(25);
    const was = await w.backend.list(scope, { byReins: false, limit: 7 });   // false is no filter any more
    expect(w.calls[2]!.arguments.limit).toBe(7);
    expect(was.length).toBeGreaterThan(2);
    const by = await w.backend.list(scope, { byReins: true, limit: 25 });
    expect(by.length).toBeGreaterThan(0);   // the stub ignores limit; Knowl itself cuts to 25
    expect(w.calls[3]!.arguments).toMatchObject({ tags: ['reins'], limit: 25 });
  });
});
describe('17 W6 A5: the fake backend', () => {
  const w = { purpose: 'note' as const, title: 'T', text: 'x', inferred: true, by: { session: 's1' } };
  const scope = { cwd: 'x' };
  it('a second write with the same key answers replaced', async () => {
    const fake = fakeMemory();
    const b = fake.factory({} as never);
    expect(await b.write(scope, { ...w, key: 'k' })).toEqual({ id: 'n_1', kind: 'alpha' });
    expect(await b.write(scope, { ...w, key: 'k' })).toEqual({ id: 'n_1', kind: 'alpha', replaced: 'n_1' });
    expect(fake.writes.map((x) => x.key)).toEqual(['k', 'k']);
  });
  it('a hidden item leaves recall', async () => {
    const fake = fakeMemory({ items: [{ id: 'a', kind: 'alpha', title: 'A', text: 'a', own: true }] });
    const b = fake.factory({} as never);
    const sig = new AbortController().signal;
    expect((await b.recall(scope, { text: 'a', limit: 5 }, sig)).map((i) => i.id)).toEqual(['a']);
    await b.hide(scope, 'a', true);
    expect(await b.recall(scope, { text: 'a', limit: 5 }, sig)).toEqual([]);
    expect(await b.list(scope, { limit: 5 })).toEqual([]);
    expect((await b.list(scope, { limit: 5, hidden: true })).map((i) => i.id)).toEqual(['a']);
  });
  it('list keeps only byReins items for true; no byReins lists every item', async () => {
    const fake = fakeMemory({ items: [{ id: 'a', kind: 'alpha', title: 'A', text: 'a', own: true, byReins: true }, { id: 'b', kind: 'alpha', title: 'B', text: 'b', own: true }] });
    const b = fake.factory({} as never);
    expect((await b.list(scope, { limit: 5, byReins: true })).map((i) => i.id)).toEqual(['a']);
    expect((await b.list(scope, { limit: 5 })).map((i) => i.id)).toEqual(['a', 'b']);
  });
});