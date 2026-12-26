// REAL group (O3): the bundled Knowl as a child process, in a temp world with its own HOME and KNOWL_HOME and a temp git repo.
// It skips cleanly when the package is not installed. RECORD=1 rewrites the two fixtures; REINS_KNOWL_CANARY=1 accepts a newer Knowl with more tools.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkCall, context, enumOf, feedback, openClient, query, queryOne, store, timeline, ToolError, update, type Answer, type Client, type Tool } from '../src/mods/memory-knowl/client.js';
import { knowlBackend } from '../src/mods/memory-knowl/index.js';
import { memoryHost } from '../src/memory.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const TOOLS_FILE = path.join(FIXTURES, 'knowl-tools-5.28.1.json');
const ANSWERS_FILE = path.join(FIXTURES, 'knowl-answers-5.28.1.json');
/** The fields the client sends, per tool: the schema of each is pinned. */
const SENT: Record<string, string[]> = {
  knowl_store: ['category', 'title', 'content', 'tags', 'source', 'affectedPaths', 'provenance', 'conflictKey', 'conflictExclusive', 'supersedes', 'local'],
  knowl_query: ['query', 'id', 'status', 'tags', 'limit', 'explain', 'scope'],
  knowl_update: ['id', 'title', 'content', 'category', 'status'],
  knowl_context: ['tokenBudget'],
  knowl_feedback: ['itemId', 'useful'],
  knowl_timeline: ['itemId'],
};
const RECORD = process.env.RECORD === '1';
const CANARY = process.env.REINS_KNOWL_CANARY === '1';
/** What a schema says about a value, without the prose. */
const rules = (p: any) => ({ type: p?.type, enum: p?.enum, minimum: p?.minimum, maximum: p?.maximum, minLength: p?.minLength, maxLength: p?.maxLength, maxItems: p?.maxItems });
// Fixtures are plain ASCII: a dash or quote in a served text is written as a \u escape.
const save = (file: string, data: unknown) => fs.writeFileSync(file, JSON.stringify(data, null, 2).replace(/[^\n -~]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');

describe.skipIf(!bundledEntry)('the bundled Knowl, real process', () => {
  let world: ReturnType<typeof knowlWorld>;
  let repo: string;
  const kids: ChildProcessWithoutNullStreams[] = [];
  beforeAll(() => { world = knowlWorld(); repo = world.repo(); });
  afterAll(() => world?.cleanup());
  // Wait for each child to be gone: its database file is held until then, and the temp world cannot be removed.
  afterEach(async () => {
    await Promise.all(kids.splice(0).map((k) => (k.exitCode !== null || k.signalCode !== null ? undefined : new Promise<void>((res) => { k.once('close', () => res()); k.kill(); }))));
  });

  const open = async (): Promise<Client> => {
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: repo, env: world.env });
    kids.push(child);
    return openClient(child, AbortSignal.timeout(60_000));
  };

  it('1 tools/list matches the fixture on the names and on every field the client sends', { timeout: 90_000 }, async () => {
    const c = await open();
    if (RECORD) save(TOOLS_FILE, { version: c.serverVersion, tools: c.tools });
    if (CANARY) console.log(`Knowl ${c.serverVersion}`);
    const want = JSON.parse(fs.readFileSync(TOOLS_FILE, 'utf8')).tools as Tool[];
    const names = c.tools.map((t) => t.name).sort();
    if (CANARY) expect(names).toEqual(expect.arrayContaining(want.map((t) => t.name)));
    else expect(names).toEqual(want.map((t) => t.name).sort());
    for (const [tool, fields] of Object.entries(SENT)) {
      const live: any = c.tools.find((t) => t.name === tool)?.inputSchema;
      const fix: any = want.find((t) => t.name === tool)?.inputSchema;
      expect(live, tool).toBeDefined();
      expect(live.required ?? [], `${tool} required`).toEqual(fix.required ?? []);
      for (const f of fields) {
        if (CANARY) expect(rules(live.properties[f]), `${tool}.${f}`).toEqual(rules(fix.properties[f]));
        else expect(live.properties[f], `${tool}.${f}`).toEqual(fix.properties[f]);
      }
    }
    c.close();
  });

  it('2 the call sequence: store, duplicate, conflict, supersede, read, archive, list archived, restore, feedback, timeline, context', { timeout: 120_000 }, async () => {
    const c = await open();
    const seen: Record<string, Answer> = {};
    const raw = c.call.bind(c);
    let label = '';
    c.call = async (n, i, s) => { const r = await raw(n, i, s); seen[label] ??= r; return r; };
    const base = { category: 'fact', tags: ['reins-test'], source: 'reins-test', provenance: 'observed', conflictKey: 'reins-test/port', conflictExclusive: true, local: false };
    const alpha = { ...base, title: 'Reins test port alpha', content: 'The reins test service listens on port 4100.' };

    label = 'storeOk';
    const first = await store(c, alpha);
    expect(first).toEqual({ id: expect.stringMatching(/^[A-Za-z0-9_-]+$/) });
    const a = (first as { id: string }).id;
    // A verbatim repeat is a duplicate only when no exclusive key is involved: with one, Knowl answers a conflict.
    const plain = { category: 'fact', title: 'Reins test plain note', content: 'A plain note that holds no exclusive key.', tags: ['reins-test'], source: 'reins-test', provenance: 'observed', local: false };
    const p = await store(c, plain);
    label = 'storeDuplicate';
    expect(await store(c, plain)).toEqual({ id: (p as { id: string }).id, duplicate: true });
    label = 'storeConflict';
    expect(await store(c, { ...base, title: 'Reins test port beta', content: 'The reins test service listens on port 4200.' })).toEqual({ conflict: true });
    label = 'storeSupersedes';
    const second = await store(c, { ...base, title: 'Reins test port beta', content: 'The reins test service listens on port 4200.', supersedes: a });
    expect(second).toEqual({ id: expect.any(String) });
    const b = (second as { id: string }).id;
    expect(b).not.toBe(a);
    label = 'queryById';
    const one = await queryOne(c, b);
    expect(one).toMatchObject({ id: b, title: 'Reins test port beta', status: 'active' });
    expect((await queryOne(c, a))?.status).toBe('superseded');
    label = 'update';
    expect(await update(c, { id: b, status: 'archived' })).toEqual({ id: b });
    label = 'queryList';
    const archived = await query(c, { query: 'reins test port', status: 'archived', limit: 10 });
    expect(archived.map((r) => r.id)).toContain(b);
    expect(archived.every((r) => r.namespace === 'project' || r.namespace === undefined)).toBe(true);
    // Appendix A5, recorded as observed: a query with no status leaves archived items out.
    label = 'queryDefault';
    expect((await query(c, { query: 'reins test port', limit: 10 })).map((r) => r.id)).not.toContain(b);
    expect(await update(c, { id: b, status: 'active' })).toEqual({ id: b });
    expect((await query(c, { query: 'reins test port', limit: 10 })).map((r) => r.id)).toContain(b);
    label = 'feedback';
    await expect(feedback(c, b, true)).resolves.toBeUndefined();
    label = 'timeline';
    const t = await timeline(c, b);
    expect(Array.isArray(t.entries)).toBe(true);
    expect(typeof t.more).toBe('boolean');
    label = 'context';
    const ctx = await context(c, 500);
    expect(Array.isArray(ctx.sections)).toBe(true);
    label = 'notFound';
    const nope = await c.call('knowl_query', { id: 'nope' });
    expect(nope.isError).toBe(true);
    await expect(queryOne(c, 'nope')).rejects.toBeInstanceOf(ToolError);
    // Appendix A5, tags: recorded as observed (AND: only the item holding both).
    await store(c, { category: 'fact', title: 'Reins test tags both', content: 'This item has both tags: tag-one and tag-two.', tags: ['tag-one', 'tag-two'], source: 'reins-test', provenance: 'observed', local: false });
    await store(c, { category: 'fact', title: 'Reins test tags one', content: 'This item has one tag: tag-one only.', tags: ['tag-one'], source: 'reins-test', provenance: 'observed', local: false });
    label = 'tagsAnd';
    const both = await query(c, { query: 'reins test tags', tags: ['tag-one', 'tag-two'], limit: 10 });
    expect(both.map((r) => r.title)).toEqual(['Reins test tags both']);
    // Recorded as observed on 5.28.1 (the spec assumed a `namespace` on every row): a global note comes back in the same
    // list as the project's notes and NO row carries a namespace, so the client cannot tell whose a row is.
    expect((await c.call('knowl_store', { category: 'fact', title: 'Reins test global note', content: 'A global note about the reins test.', namespace: 'global' })).isError).toBeUndefined();
    // The raw default read layers the global store in and labels nothing: the reason client.query() sends explain:true.
    const rawText = String((await c.call('knowl_query', { query: 'reins test', limit: 10 })).content?.[0]?.text ?? '');
    expect(rawText).toContain('Reins test global note');
    expect(JSON.parse(rawText).every((r: { namespace?: string }) => r.namespace === undefined)).toBe(true);
    // client.query() is the single-store read: the global note never comes back, with text or without.
    expect((await query(c, { query: 'reins test', limit: 10 })).map((r) => r.title)).not.toContain('Reins test global note');
    expect((await query(c, { limit: 25 })).map((r) => r.title)).not.toContain('Reins test global note');
    expect(() => checkCall(c.tools, 'knowl_query', { query: 'x' })).not.toThrow();
    if (RECORD) save(ANSWERS_FILE, { version: c.serverVersion, answers: seen });
    c.close();
  });

  it('3 the child exits within 3 s of stdin ending', { timeout: 30_000 }, async () => {
    const c = await open();
    c.close();
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<string>((res) => { timer = setTimeout(() => res('slow'), 3000); });
    const out = await Promise.race([c.exited.then(() => 'exited'), slow]);
    clearTimeout(timer);
    expect(out).toBe('exited');
  });
});

// C2b: the backend itself against the real process.
describe.skipIf(!bundledEntry)('the Knowl backend over the bundled Knowl', () => {
  let world: ReturnType<typeof knowlWorld>;
  const backends: MemoryBackend[] = [];
  const children: ChildProcessWithoutNullStreams[] = [];
  beforeAll(() => { world = knowlWorld(); });
  afterAll(() => world?.cleanup());
  afterEach(async () => {
    for (const b of backends.splice(0)) await b.stopAll();
    children.length = 0;
  });
  const quiet = new AbortController().signal;
  /** The factory of the real mod over a host whose helper env is the world env; every child it spawns is recorded. */
  const make = () => {
    const base = memoryHost({ home: path.join(world.root, 'reins-home'), helperEnv: () => world.env });
    const host: MemoryHost = { ...base, spawnNode: (args, o) => { const c = base.spawnNode(args, o); children.push(c); return c; } };
    const b = knowlBackend(host);
    backends.push(b);
    return b;
  };
  /** One raw client on a repo, to seed notes the way another tool would; closed and awaited before the backend starts. */
  const seed = async (cwd: string, calls: Array<{ name: string; input: Record<string, unknown> }>): Promise<string[]> => {
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd, env: world.env });
    const c = await openClient(child, AbortSignal.timeout(60_000));
    const ids: string[] = [];
    for (const k of calls) {
      const a = await c.call(k.name, k.input);
      expect(a.isError, String(a.content?.[0]?.text)).toBeUndefined();
      ids.push(/^Successfully stored \S+ ([A-Za-z0-9_-]+)/.exec(String(a.content?.[0]?.text))?.[1] ?? '');
    }
    c.close();
    await c.exited;
    return ids;
  };

  it('4 health.kinds are the live category enum', { timeout: 120_000 }, async () => {
    const b = make();
    const repo = world.repo('kinds-repo');
    const h = await b.start({ cwd: repo }, quiet);
    expect(h.state, h.words).toBe('ready');
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: repo, env: world.env });
    const c = await openClient(child, AbortSignal.timeout(60_000));
    expect(h.kinds).toEqual(enumOf(c.tools, 'knowl_store', 'category'));
    expect(h.statuses).toEqual(enumOf(c.tools, 'knowl_update', 'status'));
    c.close();
    await c.exited;
  });

  it('5 a linked worktree makes .knowl in the main checkout, not in the worktree', { timeout: 120_000 }, async () => {
    const b = make();
    const repo = world.repo('main-repo');
    const wt = world.worktree(repo, 'wt-one');
    expect(fs.existsSync(path.join(repo, '.knowl'))).toBe(false);
    const h = await b.start({ cwd: wt }, quiet);
    expect(h.state, h.words).toBe('ready');
    expect(fs.existsSync(path.join(repo, '.knowl'))).toBe(true);
    expect(fs.existsSync(path.join(wt, '.knowl'))).toBe(false);
    expect(h.notice).toContain(path.join(repo, '.knowl'));
  });

  it('6 a plain folder is unsupported, no child runs, stopAll is at once', { timeout: 30_000 }, async () => {
    const b = make();
    const h = await b.start({ cwd: world.plain('no-repo') }, quiet);
    expect(h).toMatchObject({ state: 'unsupported', words: 'Memory needs a git repository here.' });
    expect(children).toHaveLength(0);
    await b.stopAll();
  });

  it('6b the folder of the chats without a project has a store of its own, with no git and no other file (W66)', { timeout: 120_000 }, async () => {
    const plain = world.plain('Chats');
    const b = knowlBackend({ ...memoryHost({ home: path.join(world.root, 'reins-home'), helperEnv: () => world.env, plainFolder: plain }) });
    backends.push(b);
    const h = await b.start({ cwd: plain }, quiet);
    expect(h.state, h.words).toBe('ready');
    expect(await b.callTool!({ cwd: plain }, 'knowl_store', { category: 'fact', title: 'Quick marker', content: 'The quick marker is blue.' }, quiet)).toMatch(/^Successfully stored/);
    expect(await b.callTool!({ cwd: plain }, 'knowl_query', { query: 'quick marker' }, quiet)).toContain('The quick marker is blue.');
    expect(fs.readdirSync(plain)).toEqual(['.knowl']);
  });

  it('7 stopAll resolves only after the child has exited; a written note is recalled by its title', { timeout: 120_000 }, async () => {
    const b = make();
    const scope = { cwd: world.repo('write-repo') };
    const h = await b.start(scope, quiet);
    expect(h.state, h.words).toBe('ready');
    const w = await b.write(scope, { purpose: 'outcome', title: 'Zephyr pipeline ended well', text: 'The zephyr pipeline ran three steps and passed.', inferred: false, by: { session: 's1', runId: 'r1', workflow: 'zephyr' } });
    expect(w).toEqual({ id: expect.any(String), kind: expect.any(String) });
    expect(h.kinds).toContain((w as { kind: string }).kind);
    const got = await b.recall(scope, { text: 'zephyr pipeline', limit: 3 }, quiet);
    expect(got.map((i) => i.title)).toContain('Zephyr pipeline ended well');
    // a second run of the same playbook replaces the first note
    const again = await b.write(scope, { purpose: 'outcome', title: 'Zephyr pipeline ended well', text: 'The second run: four steps.', inferred: false, by: { session: 's1', runId: 'r2', workflow: 'zephyr' } });
    expect(again).toEqual({ id: expect.any(String), kind: expect.any(String) });
    expect((await b.recall(scope, { text: 'zephyr pipeline', limit: 5 }, quiet)).filter((i) => i.title === 'Zephyr pipeline ended well')).toHaveLength(1);
    const child = children[0]!;
    await b.stopAll();
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });

  it('7b two projects share one process and never see each other', { timeout: 120_000 }, async () => {
    const b = make();
    const a = { cwd: world.repo('share-a') };
    const other = { cwd: world.repo('share-b') };
    for (const s of [a, other]) { const h = await b.start(s, quiet); expect(h.state, h.words).toBe('ready'); }
    expect(children).toHaveLength(1);
    await b.write(a, { purpose: 'outcome', title: 'Quokka rollout ended well', text: 'The quokka rollout passed in project A.', inferred: false, by: { session: 's1', runId: 'r1', workflow: 'quokka' } });
    expect((await b.recall(a, { text: 'quokka rollout', limit: 5 }, quiet)).map((i) => i.title)).toContain('Quokka rollout ended well');
    expect((await b.recall(other, { text: 'quokka rollout', limit: 5 }, quiet)).map((i) => i.title)).not.toContain('Quokka rollout ended well');
    expect((await b.list(other, { limit: 25 })).map((i) => i.title)).not.toContain('Quokka rollout ended well');
    await b.stopAll();
  });

  it('8 the global store never reaches recall, list, the pack, or an edit', { timeout: 180_000 }, async () => {
    const repo = world.repo('global-repo');
    const [globalId, projectId] = await seed(repo, [
      { name: 'knowl_store', input: { category: 'decision', title: 'Reins zebra global marker', content: 'A zebra note that lives in the owner global store.', namespace: 'global' } },
      { name: 'knowl_store', input: { category: 'decision', title: 'Reins walrus project marker', content: 'A walrus note that lives in this project.', tags: ['reins'] } },
    ]);
    expect(globalId).toBeTruthy();
    const b = make();
    const scope = { cwd: repo };
    const h = await b.start(scope, quiet);
    expect(h.state, h.words).toBe('ready');
    const text = (items: Array<{ id: string; title: string; text: string }>) => JSON.stringify(items.map((i) => [i.id, i.title, i.text]));
    // present: the project's own note comes back through every read; absent: the global one
    const recalled = await b.recall(scope, { text: 'marker', limit: 10 }, quiet);
    expect(recalled.map((i) => i.id)).toContain(projectId);
    expect(text(recalled)).not.toMatch(/zebra/);
    expect(recalled.map((i) => i.id)).not.toContain(globalId);
    const filters = [{ limit: 25 }, { limit: 25, hidden: true }, { limit: 25, byReins: true }, { limit: 25, kind: 'decision' }, { limit: 25, text: 'marker' }, { limit: 25, text: 'zebra' }, { limit: 25, text: 'zebra', hidden: true }];
    for (const q of filters) {
      const items = await b.list(scope, q);
      expect(items.map((i) => i.id), JSON.stringify(q)).not.toContain(globalId);
      expect(text(items), JSON.stringify(q)).not.toMatch(/zebra/);
      expect(items.every((i) => i.own), JSON.stringify(q)).toBe(true);
    }
    expect((await b.list(scope, { limit: 25 })).map((i) => i.id)).toContain(projectId);
    // the pack: what knowl_context answered for this project (seen on 5.28.1, recorded in the report)
    const pack = await b.pack(scope, { tokens: 1000 }, quiet);
    expect(pack.text).not.toMatch(/zebra/);
    expect(pack.titles.join('|')).not.toMatch(/zebra/);
    expect(pack.text).toMatch(/walrus/);
    // an edit or hide of an id the backend never listed as its own is refused, whichever store the id lives in
    const words = "This note is in another store; Reins edits only this project's notes.";
    await expect(b.hide(scope, globalId, true)).rejects.toThrow(words);
    await expect(b.edit(scope, globalId, { title: 'taken over' })).rejects.toThrow(words);
    // present: the project's own id is accepted
    await expect(b.hide(scope, projectId, true)).resolves.toBeUndefined();
    const hidden = await b.list(scope, { limit: 25, hidden: true });
    expect(hidden.find((i) => i.id === projectId)?.status).toBe('archived');
    await expect(b.hide(scope, projectId, false)).resolves.toBeUndefined();
  });

  it('9 a linked peer repo never reaches recall, list or an edit (scope local)', { timeout: 240_000 }, async () => {
    const repo = world.repo('ws-own');
    const peer = world.repo('ws-peer');
    const knowl = (cwd: string, ...args: string[]) => execFileSync(process.execPath, [bundledEntry!, ...args], { cwd, env: world.env, stdio: 'pipe' });
    // serve makes each repo's store on first use, and a repo needs one to join a workspace; joining shares what the repo writes from then on
    const first = { name: 'knowl_store', input: { category: 'fact', title: 'Reins first note', content: 'Makes the store.' } };
    await seed(peer, [first]);
    await seed(repo, [first]);
    knowl(repo, 'workspace', 'init', 'product');
    knowl(repo, 'workspace', 'add', 'product');
    knowl(peer, 'workspace', 'add', 'product');
    const [peerId] = await seed(peer, [{ name: 'knowl_store', input: { category: 'decision', title: 'Reins pelican peer marker', content: 'A pelican note that lives in the linked peer repo.' } }]);
    const [ownId] = await seed(repo, [{ name: 'knowl_store', input: { category: 'decision', title: 'Reins heron own marker', content: 'A heron note that lives in this repo.' } }]);
    // The control: with explain alone the workspace answers, so the peer note comes back. Without it the test below proves nothing.
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: repo, env: world.env });
    const c = await openClient(child, AbortSignal.timeout(60_000));
    const raw = String((await c.call('knowl_query', { query: 'marker', limit: 10, explain: true })).content?.[0]?.text ?? '');
    // ...and in a different shape (rows grouped by repo): the scope is what keeps the answer to this repo, as a flat list
    expect(JSON.parse(raw)).not.toBeInstanceOf(Array);
    c.close();
    await c.exited;
    expect(raw, 'the linked workspace did not answer: the control is void').toContain('pelican');
    const b = make();
    const scope = { cwd: repo };
    expect((await b.start(scope, quiet)).state).toBe('ready');
    const recalled = await b.recall(scope, { text: 'marker', limit: 10 }, quiet);
    expect(recalled.map((i) => i.id)).toContain(ownId);
    expect(JSON.stringify(recalled)).not.toMatch(/pelican/);
    for (const q of [{ limit: 25 }, { limit: 25, text: 'marker' }, { limit: 25, hidden: true }]) {
      const items = await b.list(scope, q);
      expect(JSON.stringify(items), JSON.stringify(q)).not.toMatch(/pelican/);
      expect(items.every((i) => i.own), JSON.stringify(q)).toBe(true);
    }
    await expect(b.hide(scope, peerId, true)).rejects.toThrow(/another store/);
  });
});
