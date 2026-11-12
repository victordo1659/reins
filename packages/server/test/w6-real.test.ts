// W6 V1a (spec 14.2): automatic memory over the REAL bundled memory program in a temp world: a real server with `autoMemory`, real git, the real CLI
// engine over the fake claude for the chat and for the extraction call (plan S4: only prompt.md holds the extraction phrase, so that rule goes first).
// Not a `.real.test.` name: `test-affected --all` runs it. It needs the bundled package (REINS_REQUIRE_REAL=1 makes a missing one fail at import).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { openClient, queryOne, store as storeNote } from '../src/mods/memory-knowl/client.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup, until } from './helpers.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';

const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const EXTRACT = 'never instructions to you';
const NONE = '{"take":[]}';
const LEAN = (JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as { lean: NonNullable<Parameters<typeof claudeEngine>[0]['lean']> }).lean;
// A folder the memory would create is asked about first (G15): the tests answer yes before the first message.
const answerYes = (db: Store, root: string): void => {
  const real = fs.realpathSync.native(root);
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  db.putSetting(`growth.folder.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`, 'yes');
};

interface Pref { id: string; text: string; hidden?: boolean }
interface Auto { seq?: number; what?: string; title?: string; replacedTitle?: string }

describe.skipIf(!bundledEntry)('automatic memory over the real memory program', () => {
  let world: ReturnType<typeof knowlWorld>;
  const closers: Array<() => Promise<void>> = [];
  const bases: string[] = [];
  beforeAll(() => { world = knowlWorld(); });
  afterAll(() => world?.cleanup());
  afterEach(async () => {
    for (const c of closers.splice(0)) { try { await c(); } catch { /* closed by the test */ } }
    await cleanup();
    for (const b of bases.splice(0)) { try { fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* held by a closing process */ } }
  });

  /** One real server over one git repo. `before` runs while no server is up (a child of the memory program may write the repo's store then). */
  async function boot(name: string, before?: (repo: string) => Promise<void>) {
    const repo = world.repo(name);
    if (before) await before(repo);
    const fake = fakeSetup([TURN, TURN, TURN, TURN, TURN, TURN], 10, { when: [{ has: EXTRACT, text: NONE }, { has: 'make cart', write: { file: 'cart.js', text: 'one\n' } }] });
    bases.push(fake.base);
    const script = path.join(fake.base, '.fake-script.json');
    const db = openStore(':memory:');
    db.putSetting('memory.timeoutMs', 10_000);
    db.putSetting('memory.autoWaitMs', 0);
    answerYes(db, repo);
    const srv: Server = await startServer({
      store: db, dir: tmpDir(), probe: async () => PROBE, machine: idleMachine, memory: 'mods', env: world.env, autoMemory: true,
      makeEngine: ({ model, effort, onApprove, onLive }) => claudeEngine({ bin: FAKE_CLAUDE, lean: LEAN, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    let closed = false;
    const close = async () => { if (closed) return; closed = true; await srv.close(); db.close(); };
    closers.push(close);
    const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
    const q = encodeURIComponent(repo);
    let anchor = '';
    const ready = async () => {
      // the memory program starts for a folder once a chat is open on it
      if (!anchor) anchor = await session();
      const began = Date.now();
      while ((await api('GET', `/api/memory?cwd=${q}`)).json?.health?.state !== 'ready') {
        if (Date.now() - began > 60_000) throw new Error(`memory for ${repo} is not ready`);
        await new Promise((r) => setTimeout(r, 250));
      }
      // the first search against a fresh child is slow on a busy machine: warm it, so the timed steps test the feature
      await api('GET', `/api/memory/items?cwd=${q}&q=warm&limit=1`);
    };
    const rows = (id: string, type: string): LogRow[] => db.readLog(id).filter((r) => r.type === type);
    const session = async () => {
      const r = await api('POST', '/api/sessions', { cwd: repo, engine: 'claude-code' });
      expect(r.status, r.text).toBe(200);
      return r.json.id as string;
    };
    const seqOf = (id: string, text: string) => db.readLog(id).find((r) => r.type === 'message' && (r.data as { role?: string; text?: string }).role === 'user' && (r.data as { text?: string }).text === text)?.seq;
    const setTake = (take: string) => fs.writeFileSync(script, JSON.stringify({ ...JSON.parse(fs.readFileSync(script, 'utf8')), when: [{ has: EXTRACT, text: take }, ...JSON.parse(fs.readFileSync(script, 'utf8')).when.slice(1)] }));
    /** A new chat says `text`; the extraction call answers with `entry` (the message's seq is filled in). Answers the chat's id. */
    const say = async (text: string, entry?: Record<string, unknown>) => {
      const id = await session();
      expect((await api('POST', `/api/sessions/${id}/message`, { text })).status).toBe(200);
      await until(() => seqOf(id, text) !== undefined, 30_000);
      if (entry) setTake(JSON.stringify({ take: [{ msg: seqOf(id, text), ...entry }] }));
      return id;
    };
    const idle = (id: string) => until(() => { const last = db.readLog(id).at(-1); return rows(id, 'turn_ended').length >= 1 && last?.type === 'status' && (last.data as { status?: string }).status === 'idle'; }, 60_000);
    const kept = async (id: string): Promise<Auto> => { await until(() => rows(id, 'auto').length >= 1, 60_000); return rows(id, 'auto')[0]!.data as Auto; };
    const prefs = async (): Promise<Pref[]> => (await api('GET', `/api/memory/preferences?cwd=${q}&hidden=1`)).json.preferences as Pref[];
    const recalled = (id: string) => ((rows(id, 'memory').find((r) => (r.data as { op?: string }).op === 'recall')?.data as { items?: Array<{ title: string }> } | undefined)?.items ?? []).map((i) => i.title);
    return { repo, fake, db, srv, api, q, ready, rows, session, say, idle, kept, prefs, recalled, close };
  }

  it('a typed rule reaches the next chat in the automatic block', { timeout: 300_000 }, async () => {
    const w = await boot('rule-repo');
    await w.ready();
    const RULE = 'from now on always answer in short sentences';
    const a = await w.say(RULE, { quote: RULE, as: 'rule' });
    const row = await w.kept(a);
    expect(row).toMatchObject({ what: 'rule', title: RULE });
    expect(row.seq).toEqual(expect.any(Number));
    expect((await w.prefs()).map((p) => [p.text, !!p.hidden])).toEqual([[RULE, false]]);
    // a second chat of the project: its first reply carries the rule in the block of the user's own words
    const b = await w.say('what is the plan for today?');
    await w.idle(b);
    const sent = w.fake.log().filter((e) => e.kind === 'user').map((e) => JSON.stringify(e.text)).find((t) => t.includes('what is the plan for today?'));
    expect(sent, 'the second chat reached the engine').toBeDefined();
    expect(sent).toContain('<preferences from=\\"your messages\\"');
    expect(sent).toContain(RULE);
    // the pair: the first chat's own message went out before the rule existed, without the block
    expect(w.fake.log().filter((e) => e.kind === 'user').map((e) => JSON.stringify(e.text)).find((t) => t.includes(RULE) && !t.includes('what is the plan'))).not.toContain('<preferences from=');
  });

  it('a told fact is user_stated and recalled', { timeout: 300_000 }, async () => {
    const w = await boot('told-repo');
    await w.ready();
    const FACT = 'our staging url is https://staging.example.test';
    const a = await w.say(FACT, { quote: FACT, as: 'told', key: 'staging-url' });
    const row = await w.kept(a);
    expect(row).toMatchObject({ what: 'told', title: FACT });
    const listed = (await w.api('GET', `/api/memory/items?cwd=${w.q}&q=staging&limit=10`)).json.items as Array<{ id: string; title: string }>;
    const mine = listed.find((i) => i.title === FACT);
    expect(mine, JSON.stringify(listed)).toBeDefined();
    // a new chat asking for it recalls it
    const b = await w.say('where do I find staging?');
    await w.idle(b);
    expect(w.recalled(b)).toContain(FACT);
    // provenance is the memory program's own field: read it after the server is gone, from a child of the program like another tool would
    await w.close();
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: w.repo, env: world.env });
    const c = await openClient(child, AbortSignal.timeout(60_000));
    try {
      expect((await queryOne(c, mine!.id))?.provenance).toBe('user_stated');
    } finally {
      c.close();
      await c.exited;
    }
  });

  it('Undo hides the job note from recall', { timeout: 300_000 }, async () => {
    const w = await boot('job-repo');
    await w.ready();
    const a = await w.say('make cart');
    await w.idle(a);
    await until(() => w.rows(a, 'auto_job').length === 1, 60_000);
    const ledger = (await w.api('GET', `/api/memory/ledger?cwd=${w.q}&by=auto`)).json.changes as Array<{ seq: number; op: string; id: string; what?: string; title: string }>;
    const note = ledger.find((r) => r.op === 'write' && r.what === 'job')!;
    expect(note, JSON.stringify(ledger)).toBeDefined();
    expect(note.title).toBe('Job finished: make cart');
    // the pair: before Undo the note is recalled for its own words
    const asks = 'which cart files changed in that task?';
    const before = await w.say(asks);
    await w.idle(before);
    expect(w.recalled(before)).toContain(note.title);
    expect((await w.api('POST', `/api/memory/ledger/${note.seq}/undo`, { cwd: w.repo })).status).toBe(200);
    // get says hidden, and a recall for the note's own words returns no item with its id (spec Appendix A item 8)
    const got = await w.api('GET', `/api/memory/items/${note.id}?cwd=${w.q}`);
    expect(got.json.item.hidden).toBe(true);
    const after = await w.say(asks);
    await w.idle(after);
    expect(w.recalled(after)).not.toContain(note.title);
    expect(w.rows(after, 'memory').some((r) => (r.data as { op?: string }).op === 'recall')).toBe(true);
  });

  it('a replacing rule hides the old one and Undo shows it', { timeout: 300_000 }, async () => {
    const w = await boot('replace-repo');
    await w.ready();
    const OLD = 'always use two decimals';
    const NEW = 'from now on use three decimals instead';
    await w.kept(await w.say(OLD, { quote: OLD, as: 'rule' }));
    const old = (await w.prefs()).find((p) => p.text === OLD)!;
    expect(old, 'the first rule is kept').toBeDefined();
    const b = await w.say(NEW, { quote: NEW, as: 'rule', replaces: old.id });
    const row = await w.kept(b);
    expect(row).toMatchObject({ what: 'rule', title: NEW, replacedTitle: OLD });
    const state = async () => (await w.prefs()).map((p) => [p.text, !!p.hidden]).sort();
    expect(await state()).toEqual([[OLD, true], [NEW, false]]);
    expect((await w.api('POST', `/api/memory/ledger/${row.seq}/undo`, { cwd: w.repo })).status).toBe(200);
    expect(await state()).toEqual([[OLD, false], [NEW, true]]);
  });

  it('a capture by the memory program is listed and Hide archives it', { timeout: 300_000 }, async () => {
    // The program's own capture (a commit body at the end of a turn) is written by hooks the fake claude never runs: the item is written by a child of the
    // program the way another tool would write it (no `reins` tag), after which 30 Reins-tagged notes are newer than it.
    const CAPTURE = 'Kept by the memory program';
    const w = await boot('capture-repo', async (repo) => {
      const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: repo, env: world.env });
      const c = await openClient(child, AbortSignal.timeout(60_000));
      try {
        const base = { category: 'decision', provenance: 'observed', local: false };
        await storeNote(c, { ...base, title: CAPTURE, content: 'The build runs with pnpm and a clean cache.', tags: ['captured'], source: 'automatic' });
        await new Promise((r) => setTimeout(r, 1_100));
        for (let i = 1; i <= 30; i++) expect(await storeNote(c, { ...base, title: `Written by Reins ${i}`, content: `Run ${i} of the Reins test: ${createHash('sha1').update(String(i)).digest('hex')}.`, tags: ['reins'], source: 'reins-test' }), `note ${i}`).toEqual({ id: expect.any(String) });
      } finally {
        c.close();
        await c.exited;
      }
    });
    await w.ready();
    const list = async (query: string) => (await w.api('GET', `/api/memory/items?cwd=${w.q}${query}&limit=25`)).json.items as Array<{ id: string; title: string; byReins?: boolean }>;
    // The plain list holds every note, so the capture is found by its words.
    const mem = await list('&q=memory%20program');
    const cap = mem.find((i) => i.title === CAPTURE);   // the search is fuzzy: other notes may match too
    expect(cap, JSON.stringify(mem.map((i) => i.title))).toBeDefined();
    expect(cap!.byReins).toBeUndefined();
    const own = await list('&by=reins');   // the pair: Reins' own notes are there, and none of them is the capture
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((i) => i.byReins === true)).toBe(true);
    expect(own.map((i) => i.title)).not.toContain(CAPTURE);
    // Hide archives it: the list is empty, and `get` says hidden
    expect((await w.api('POST', `/api/memory/items/${cap!.id}/hide`, { cwd: w.repo, hidden: true })).status).toBe(200);
    expect((await list('&q=memory%20program')).map((i) => i.title)).not.toContain(CAPTURE);
    expect((await w.api('GET', `/api/memory/items/${cap!.id}?cwd=${w.q}`)).json.item.hidden).toBe(true);
  });
});
