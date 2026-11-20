// W4 A2: the four growth tables and their store methods, plain and behind redactingStore.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Draft, LedgerRow, Preference } from '../src/growth-types.js';
import { Redactor } from '../src/secrets.js';
import { KeyInIdentity, openStore, redactingStore } from '../src/store.js';

const KEY = 'sk-test-0123456789abcdef';
const MARK = '[key X_API_KEY]';
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-growth-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const S = 'store-a';
const draft = (id: string, over: Partial<Draft> = {}): Draft => ({
  id, store: S, cwd: '/p', by: 'user', state: 'open', title: 'T ' + id, createdAt: 100, body: { what: 'note', title: 'n', text: 'x' }, ...over,
});
const pref = (id: string, over: Partial<Preference> = {}): Preference => ({ id, store: S, text: 'p ' + id, createdAt: 1, updatedAt: 1, hidden: false, ...over });
const ledger = (over: Partial<Omit<LedgerRow, 'seq'>> = {}): Omit<LedgerRow, 'seq'> => ({ at: 1, store: S, op: 'write', id: 'n1', title: 't', by: 'user', ...over });
const cols = (db: DatabaseSync, t: string) => (db.prepare(`pragma table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);

describe('tables', () => {
  it('a fresh DB has the four tables; by and before parse as column names', () => {
    const file = path.join(dir, 'a.db');
    openStore(file).close();
    const db = new DatabaseSync(file);
    expect(cols(db, 'drafts')).toContain('by');
    expect(cols(db, 'memory_ledger')).toEqual(expect.arrayContaining(['by', 'before', 'draft_id', 'undone']));
    expect(cols(db, 'preferences')).toContain('from_seq');
    expect(cols(db, 'memory_usage')).toContain('kept_at');
    db.close();
  });
  it('a DB made by W3 code gains them and keeps its rows', () => {
    const file = path.join(dir, 'w3.db');
    const s = openStore(file);
    s.createSession({ id: 's1', cwd: '/p', engine: 'e' });
    s.close();
    const db = new DatabaseSync(file);
    for (const t of ['drafts', 'preferences', 'memory_usage', 'memory_ledger']) db.exec(`drop table ${t}`);
    db.close();
    const again = openStore(file);
    expect(again.getSession('s1')?.cwd).toBe('/p');
    again.putDraft(draft('d_00000001'));
    expect(again.getDraft('d_00000001')?.title).toBe('T d_00000001');
    again.close();
  });
});

describe('drafts', () => {
  it('round-trips every field; lists open drafts of one store newest first; counts open only', () => {
    const s = openStore(':memory:');
    const full = draft('d_00000001', {
      by: 'agent', title: 'Full', createdAt: 100, decidedAt: 5, sessionId: 'sx', runId: 'rx', words: 'w',
      body: { what: 'workflow', from: { sessionId: 'sx', runId: 'rx', status: 'failed', workflow: 'w.reins.md' }, name: 'n', scope: 'project', task: 't', keep: ['a'], text: 'T' },
    });
    s.putDraft(full);
    expect(s.getDraft('d_00000001')).toEqual(full);
    s.putDraft(draft('d_00000002', { createdAt: 300 }));
    s.putDraft(draft('d_00000003', { createdAt: 200, by: 'agent' }));
    s.putDraft(draft('d_00000004', { createdAt: 400, state: 'discarded' }));
    s.putDraft(draft('d_00000005', { store: 'other' }));
    expect(s.listDrafts(S, ['open']).map((d) => d.id)).toEqual(['d_00000002', 'd_00000003', 'd_00000001']);
    expect(s.listDrafts(S, ['open', 'discarded']).map((d) => d.id)).toEqual(['d_00000004', 'd_00000002', 'd_00000003', 'd_00000001']);
    expect(s.countDrafts(S)).toBe(3);
    expect(s.countDrafts(S, 'agent')).toBe(2);
    expect(s.getDraft('nope')).toBeUndefined();
    s.putDraft({ ...full, title: 'Again' });
    expect(s.getDraft('d_00000001')?.title).toBe('Again');
  });
  it('setDraftState is a compare-and-set and applies its patch', () => {
    const s = openStore(':memory:');
    s.putDraft(draft('d_00000001'));
    expect(s.setDraftState('d_00000001', 'open', 'applying')).toBe(true);
    expect(s.setDraftState('d_00000001', 'open', 'applying')).toBe(false);
    const body = { what: 'note' as const, title: 'b', text: 'c' };
    expect(s.setDraftState('d_00000001', 'applying', 'approved', { words: 'ok', decidedAt: 9, body, title: 'New' })).toBe(true);
    expect(s.getDraft('d_00000001')).toMatchObject({ state: 'approved', words: 'ok', decidedAt: 9, body, title: 'New' });
  });
  it('resetApplying and pruneDrafts', () => {
    const s = openStore(':memory:');
    s.putDraft(draft('d_00000001', { state: 'applying' }));
    s.putDraft(draft('d_00000002', { state: 'applying', store: 'other' }));
    s.putDraft(draft('d_00000003'));
    s.putDraft(draft('d_00000004', { state: 'approved', decidedAt: 10 }));
    s.putDraft(draft('d_00000005', { state: 'discarded', decidedAt: 50 }));
    expect(s.resetApplying('w')).toBe(2);
    expect(s.getDraft('d_00000001')).toMatchObject({ state: 'open', words: 'w' });
    expect(s.resetApplying('w')).toBe(0);
    expect(s.pruneDrafts(20)).toBe(1);
    expect(s.getDraft('d_00000004')).toBeUndefined();
    expect(s.getDraft('d_00000003')).toBeDefined();
    expect(s.getDraft('d_00000005')).toBeDefined();
  });
  it('a body that does not parse reads as a discarded note', () => {
    const file = path.join(dir, 'bad.db');
    const s = openStore(file);
    s.putDraft(draft('d_00000001', { title: 'Keep me' }));
    const raw = new DatabaseSync(file);
    raw.prepare('update drafts set body = ? where id = ?').run('{nope', 'd_00000001');
    raw.close();
    expect(s.getDraft('d_00000001')).toMatchObject({ state: 'discarded', words: 'This draft could not be read.', body: { what: 'note', title: 'Keep me', text: '' } });
    expect(s.listDrafts(S, ['discarded']).map((d) => d.id)).toEqual(['d_00000001']);
    s.close();
  });
});

/** Old preference rows put in by SQL: the store no longer writes them, only reads. */
const seedPrefs = (file: string, rows: Preference[]) => {
  openStore(file).close();
  const raw = new DatabaseSync(file);
  const put = raw.prepare('insert into preferences (id, store, text, created_at, updated_at, hidden, from_session, from_seq, "by") values (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const p of rows) put.run(p.id, p.store, p.text, p.createdAt, p.updatedAt, p.hidden ? 1 : 0, p.from?.sessionId ?? null, p.from?.seq ?? null, p.by ?? null);
  raw.close();
};

describe('preferences', () => {
  it('lists visible or all, oldest first, of one store', () => {
    const file = path.join(dir, 'prefs.db');
    seedPrefs(file, [pref('p_00000002', { createdAt: 20 }), pref('p_00000001', { createdAt: 10, from: { sessionId: 's', seq: 4 } }), pref('p_00000003', { createdAt: 30, hidden: true }), pref('p_00000009', { store: 'other' })]);
    const s = openStore(file);
    expect(s.listPrefs(S, false).map((p) => p.id)).toEqual(['p_00000001', 'p_00000002']);
    expect(s.listPrefs(S, true).map((p) => p.id)).toEqual(['p_00000001', 'p_00000002', 'p_00000003']);
    expect(s.listPrefs(S, true)[0]).toEqual(pref('p_00000001', { createdAt: 10, from: { sessionId: 's', seq: 4 } }));
    s.close();
  });
  it('the store has no call that writes or reads one preference', () => {
    const s = openStore(':memory:');
    for (const name of ['putPref', 'getPref', 'anyPrefs']) expect(s, name).not.toHaveProperty(name);
    s.close();
  });
});
describe('usage', () => {
  it('seen, used, mark, keep, drop', () => {
    const s = openStore(':memory:');
    s.touchUsage(S, [{ id: 'n1', title: 'one' }], 10, 'seen');
    s.touchUsage(S, [{ id: 'n1', title: 'one b' }], 20, 'seen');
    expect(s.listUsage(S)).toEqual([{ store: S, id: 'n1', title: 'one b', firstSeen: 10, recalls: 0, useful: 0, notUseful: 0 }]);
    s.touchUsage(S, [{ id: 'n1', title: 'one b' }], 30, 'used');
    s.markUsage(S, 'n1', true);
    s.markUsage(S, 'n1', false);
    s.markUsage(S, 'n1', false);
    expect(s.listUsage(S)[0]).toMatchObject({ lastUsed: 30, recalls: 1, useful: 1, notUseful: 2 });
    s.keepUsage(S, ['n1'], 40);
    expect(s.listUsage(S)[0]).toMatchObject({ keptAt: 40, notUseful: 0, useful: 1 });
    s.dropUsage(S, 'n1');
    expect(s.listUsage(S)).toEqual([]);
  });
  it('keeps the newest 5000 rows of a store', () => {
    const s = openStore(':memory:');
    s.touchUsage('other', [{ id: 'o', title: 't' }], 0, 'seen');
    for (let i = 0; i < 5001; i++) s.touchUsage(S, [{ id: 'n' + i, title: 't' }], i + 1, 'seen');
    const ids = s.listUsage(S).map((u) => u.id);
    expect(ids).toHaveLength(5000);
    expect(ids).not.toContain('n0');
    expect(ids).toContain('n1');
    expect(ids).toContain('n5000');
    expect(s.listUsage('other')).toHaveLength(1);
  });
});

describe('ledger', () => {
  it('seq grows, newest first, undo once, before round-trips', () => {
    const s = openStore(':memory:');
    const a = s.addLedger(ledger({ before: { title: 'o', text: 'ot', kind: 'k' }, draftId: 'd_00000001' }));
    const b = s.addLedger(ledger({ id: 'n2' }));
    expect(b).toBeGreaterThan(a);
    expect(s.listLedger(S, 50).map((r) => r.seq)).toEqual([b, a]);
    expect(s.listLedger(S, 1).map((r) => r.seq)).toEqual([b]);
    expect(s.getLedger(a)).toEqual({ ...ledger({ before: { title: 'o', text: 'ot', kind: 'k' }, draftId: 'd_00000001' }), seq: a });
    expect(s.undoLedger(a, 7)).toBe(true);
    expect(s.undoLedger(a, 8)).toBe(false);
    expect(s.getLedger(a)?.undone).toBe(7);
    expect(s.getLedger(999)).toBeUndefined();
  });
  it('keeps the newest 2000 rows per store', () => {
    const s = openStore(':memory:');
    s.addLedger(ledger({ store: 'other' }));
    const first = s.addLedger(ledger());
    for (let i = 0; i < 2000; i++) s.addLedger(ledger({ id: 'n' + i }));
    expect(s.listLedger(S, 5000)).toHaveLength(2000);
    expect(s.getLedger(first)).toBeUndefined();
    expect(s.listLedger('other', 10)).toHaveLength(1);
  });
});

describe('redactingStore', () => {
  const redactor = () => new Redactor({ home: dir, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] });
  const wrap = () => redactingStore(openStore(':memory:'), redactor());
  const D = 'd_00000001';

  it('content is redacted in and out, per method', () => {
    const s = wrap();
    s.putDraft(draft(D, { title: `t ${KEY}`, words: `w ${KEY}`, body: { what: 'note', title: `b ${KEY}`, text: `x ${KEY}` } }));
    const d = s.getDraft(D)!;
    expect(JSON.stringify(d)).not.toContain(KEY);
    expect(d.title).toBe(`t ${MARK}`);
    expect(d.words).toBe(`w ${MARK}`);
    expect(d.body).toMatchObject({ title: `b ${MARK}`, text: `x ${MARK}` });
    expect(JSON.stringify(s.listDrafts(S, ['open']))).not.toContain(KEY);

    expect(s.setDraftState(D, 'open', 'applying', { words: `a ${KEY}`, title: `c ${KEY}`, body: { what: 'note', title: KEY, text: KEY } })).toBe(true);
    expect(JSON.stringify(s.getDraft(D))).not.toContain(KEY);
    expect(s.getDraft(D)?.words).toBe(`a ${MARK}`);

    s.resetApplying(`r ${KEY}`);
    expect(s.getDraft(D)?.words).toBe(`r ${MARK}`);

    s.touchUsage(S, [{ id: 'n1', title: `u ${KEY}` }], 1, 'seen');
    expect(s.listUsage(S)[0]?.title).toBe(`u ${MARK}`);

    const q = s.addLedger(ledger({ title: `l ${KEY}`, before: { title: `bt ${KEY}`, text: `bx ${KEY}`, kind: 'k' } }));
    expect(JSON.stringify(s.getLedger(q))).not.toContain(KEY);
    expect(s.getLedger(q)?.before?.text).toBe(`bx ${MARK}`);
    expect(JSON.stringify(s.listLedger(S, 5))).not.toContain(KEY);
  });

  it('a preference row holding a key is redacted on the way out', () => {
    const file = path.join(dir, 'red.db');
    seedPrefs(file, [pref('p_00000001', { text: `p ${KEY}` })]);
    const raw = openStore(file);
    expect(redactingStore(raw, redactor()).listPrefs(S, true)[0]?.text).toBe(`p ${MARK}`);
    raw.close();
  });

  it('identity is refused on writes and passed through on lookups', () => {
    const s = wrap();
    const bad = (f: () => unknown) => expect(f).toThrow(KeyInIdentity);
    bad(() => s.putDraft(draft(KEY)));
    bad(() => s.putDraft(draft(D, { store: KEY })));
    bad(() => s.putDraft(draft(D, { cwd: KEY })));
    bad(() => s.putDraft(draft(D, { sessionId: KEY })));
    bad(() => s.putDraft(draft(D, { runId: KEY })));
    bad(() => s.touchUsage(S, [{ id: KEY, title: 't' }], 1, 'seen'));
    bad(() => s.touchUsage(KEY, [{ id: 'n', title: 't' }], 1, 'seen'));
    bad(() => s.keepUsage(S, ['ok', KEY], 1));
    bad(() => s.addLedger(ledger({ id: KEY })));
    bad(() => s.addLedger(ledger({ store: KEY })));
    // a good write still works after the refusals, and a lookup by a key finds nothing
    s.putDraft(draft(D));
    expect(s.getDraft(D)).toBeDefined();
    expect(s.getDraft(KEY)).toBeUndefined();
    expect(s.listDrafts(KEY, ['open'])).toEqual([]);
    expect(s.countDrafts(KEY)).toBe(0);
    expect(s.listPrefs(KEY, true)).toEqual([]);
    expect(s.listUsage(KEY)).toEqual([]);
    expect(s.listLedger(KEY, 5)).toEqual([]);
    expect(s.getLedger(1)).toBeUndefined();
  });

  it('pass-through methods reach the store', () => {
    const s = wrap();
    expect(s.pruneDrafts(1)).toBe(0);
    const q = s.addLedger(ledger());
    expect(s.undoLedger(q, 3)).toBe(true);
    s.putDraft(draft(D));
    expect(s.setDraftState(D, 'open', 'discarded')).toBe(true);
  });
});
