// REAL group (O3): the bundled Knowl as a child process, in a temp world with its own HOME and KNOWL_HOME and a temp git repo.
// It skips cleanly when the package is not installed. RECORD=1 rewrites the two fixtures; REINS_KNOWL_CANARY=1 accepts a newer Knowl with more tools.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkCall, context, feedback, openClient, query, queryOne, store, timeline, ToolError, update, type Answer, type Client, type Tool } from '../src/mods/memory-knowl/client.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const TOOLS_FILE = path.join(FIXTURES, 'knowl-tools-5.28.1.json');
const ANSWERS_FILE = path.join(FIXTURES, 'knowl-answers-5.28.1.json');
/** The fields the client sends, per tool: the schema of each is pinned. */
const SENT: Record<string, string[]> = {
  knowl_store: ['category', 'title', 'content', 'tags', 'source', 'affectedPaths', 'provenance', 'conflictKey', 'conflictExclusive', 'supersedes', 'local'],
  knowl_query: ['query', 'id', 'status', 'tags', 'limit'],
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
