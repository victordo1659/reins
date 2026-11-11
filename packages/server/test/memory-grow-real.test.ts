// REAL group (W4 E1): the write path, the store key, hide and undo and usage over the bundled backend and the real Knowl, in a temp world.
// It skips cleanly when the package is not installed (REINS_REQUIRE_REAL=1 makes a missing package fail at import).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDrafts } from '../src/drafts.js';
import { folderKey } from '../src/growth-types.js';
import { createMemory, memoryHost, type MemoryService } from '../src/memory.js';
import { knowlBackend } from '../src/mods/memory-knowl/index.js';
import { openStore, type Store } from '../src/store.js';
import { until } from './helpers.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';

const TITLE = 'Prefer libsql for local stores';
const TEXT = 'Local stores use libsql; it needs no server and no daemon.';
// G15: a folder the memory would create is asked about first; these tests answer yes before the first message.
const answerYes = (db: Store, root: string): void => {
  const real = fs.realpathSync.native(root);
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  db.putSetting(`growth.folder.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`, 'yes');
};

describe.skipIf(!bundledEntry)('the write path, the store key and usage over the real Knowl', () => {
  let world: ReturnType<typeof knowlWorld>;
  const live: MemoryService[] = [];
  const stores: Store[] = [];
  beforeAll(() => { world = knowlWorld(); });
  afterAll(() => world?.cleanup());
  afterEach(async () => {
    for (const m of live.splice(0)) await m.stopAll();
    for (const s of stores.splice(0)) s.close();
  });

  const service = (store: Store, open: string[]): MemoryService => {
    const mem = createMemory({
      store, found: { id: 'bundled', factory: knowlBackend }, host: memoryHost({ home: path.join(world.root, 'reins-home'), helperEnv: () => world.env }), openCwds: () => open,
    });
    live.push(mem);
    return mem;
  };
  const ready = async (mem: MemoryService, cwd: string) => {
    const began = Date.now();
    while ((await mem.view(cwd)).health?.state !== 'ready') {
      if (Date.now() - began > 60_000) throw new Error(`memory for ${cwd} is not ready`);
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  const logged: Array<{ type: string; data: unknown }> = [];
  const turn = (cwd: string, text: string, sessionId = 's1') => ({ sessionId, cwd, owner: '', text, fresh: true, log: (type: string, data: unknown) => { logged.push({ type, data }); }, signal: new AbortController().signal });

  it('1 to 5: one store key per repo and worktree, a note draft approved, a restart, usage, the same-title probe', { timeout: 300_000 }, async () => {
    const repo = world.repo('grow-repo');
    const wt = world.worktree(repo, 'grow-wt');
    const db = openStore(':memory:');
    stores.push(db);
    db.putSetting('memory.timeoutMs', 10_000);
    answerYes(db, repo);
    const open = [repo, wt];
    let mem = service(db, open);
    mem.warm(repo);
    await ready(mem, repo);

    // 1. both folders resolve to one store, and the key survives stopAll
    const key = await mem.storeOf(repo);
    expect(folderKey(wt)).not.toBe(key);    // the folder key alone would split the two
    expect(await mem.storeOf(wt)).toBe(key);
    await mem.stopAll();
    mem = service(db, open);
    expect(await mem.storeOf(wt)).toBe(key);
    expect(await mem.storeOf(repo)).toBe(key);
    mem.warm(repo);
    await ready(mem, repo);

    // 2. a note draft approved through decide lands as an own note written by Reins
    const drafts = createDrafts({ store: db, home: path.join(world.root, 'reins-home'), memory: mem, openCwds: () => open });
    const asked = await drafts.proposeNote({ sessionId: 's1', cwd: repo, title: TITLE, text: TEXT, log: () => undefined });
    expect(asked.isError, asked.words).toBeUndefined();
    const made = db.listDrafts(key, ['open']);
    expect(made).toHaveLength(1);
    const approved = await drafts.decide(made[0]!.id, wt, 'approved');
    expect('draft' in approved ? approved.draft.words : approved, JSON.stringify(approved)).toBeDefined();
    expect('draft' in approved && approved.draft.state, JSON.stringify(approved)).toBe('approved');
    const listed = await mem.items(repo, { byReins: true, limit: 10 });
    if (!('items' in listed)) throw new Error(listed.error);
    const mine = listed.items.filter((i) => i.title === TITLE);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.own).toBe(true);
    const id = mine[0]!.id;
    const fromWorktree = await mem.items(wt, { byReins: true, limit: 10 });
    expect('items' in fromWorktree && fromWorktree.items.map((i) => i.id)).toContain(id);

    // 3. RESTART: a new backend and service over the same home; the note is still own, hide works, undo shows it again
    await mem.stopAll();
    mem = service(db, open);
    mem.warm(repo);
    await ready(mem, repo);
    const got = await mem.item(repo, id);
    expect(got && 'item' in got && got.item.own).toBe(true);
    expect(await mem.hide(repo, id, true)).toBeUndefined();
    const hid = await mem.item(repo, id);
    expect(hid && 'item' in hid && hid.item.hidden).toBe(true);
    const rows = await mem.ledger(repo, 10);
    if (!Array.isArray(rows)) throw new Error(rows.error);
    const hideRow = rows.find((r) => r.op === 'hide' && r.id === id);
    expect(hideRow, JSON.stringify(rows)).toBeDefined();
    expect(await mem.undo(repo, hideRow!.seq)).toBeUndefined();
    const shown = await mem.items(repo, { limit: 10 });
    expect('items' in shown && shown.items.map((i) => i.id)).toContain(id);
    const after = await mem.item(repo, id);
    expect(after && 'item' in after && after.item.hidden).toBeFalsy();

    // The first search against a fresh child has taken longer than the 10 s recall limit in 2 of about 14 busy runs (W3 memory-real, W4 here): warm it first so this step tests `used`, not search start-up.
    await mem.items(repo, { text: 'libsql', limit: 1 });

    // 4. a turn that recalls the note records `used`
    expect(db.listUsage(key).find((u) => u.id === id)?.lastUsed).toBeUndefined();
    const sent = await mem.beforeTurn(turn(repo, 'which local stores should I prefer, libsql or something else?'));
    expect(sent, JSON.stringify(logged)).toContain(TITLE);
    await until(() => db.listUsage(key).find((u) => u.id === id)?.lastUsed !== undefined, 30_000);
    const used = db.listUsage(key).find((u) => u.id === id)!;
    expect(used.recalls).toBeGreaterThanOrEqual(1);
    expect(used.title).toBe(TITLE);

    // 5. probe (spec A4): a second note with the same title but other words
    const again = await mem.remember(repo, { purpose: 'note', title: TITLE, text: 'Libsql is also what the web app uses.', inferred: false, by: { session: 's1' } }, { by: 'user' });
    const all = await mem.items(repo, { limit: 25 });
    if (!('items' in all)) throw new Error(all.error);
    const same = all.items.filter((i) => i.title === TITLE);
    // Knowl 5.28.1 answers a same-title note with a new id, not a duplicate, and lists one note with the title afterwards: the new one replaces the old.
    expect(again).toEqual({ id: expect.any(String), kind: expect.any(String), seq: expect.any(Number) });
    expect('id' in again && again.id).not.toBe(id);
    expect(same.map((i) => i.id)).toEqual(['id' in again ? again.id : '']);
  });
});
