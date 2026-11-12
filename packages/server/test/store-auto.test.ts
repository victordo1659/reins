// W6 A2: the automatic-memory tables and columns of the store, and the redacting wrapper that must pass them on (S16).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, redactingStore, KeyInIdentity } from '../src/store.js';

const KEY = 'sk-test-0123456789';
const redactor = { redactJson: <T>(x: T) => x, has: (s: string) => s.includes(KEY) };
const tmpDb = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-auto-')), 'reins.db');
const ledger = (over: Record<string, unknown> = {}) => ({ at: 1, store: 'k', op: 'write' as const, id: 'n1', title: 't', by: 'user' as const, ...over });

describe('store: automatic memory', () => {
  it('a watermark round trips per session and lane', () => {
    const file = tmpDb();
    const store = openStore(file);
    expect(store.autoSeen('s1', 'said')).toBeUndefined();
    store.putAutoSeen('s1', 'said', 4);
    store.putAutoSeen('s1', 'job', 9);
    store.putAutoSeen('s2', 'said', 1);
    expect(store.autoSeen('s1', 'said')).toBe(4);
    expect(store.autoSeen('s1', 'job')).toBe(9);
    expect(store.autoSeen('s2', 'said')).toBe(1);
    store.putAutoSeen('s1', 'said', 7);
    expect(store.autoSeen('s1', 'said')).toBe(7);
    store.close();
    const again = openStore(file);
    expect(again.autoSeen('s1', 'said')).toBe(7);
    again.close();
  });

  it('autoCalls answers every call at or after a time, of every store', () => {
    const store = openStore(':memory:');
    store.addAutoCall({ at: 10, store: 'a', usd: 0.01, ms: 5, ok: true });
    store.addAutoCall({ at: 20, store: 'b', ms: 6, ok: false });
    store.addAutoCall({ at: 30, store: 'a', usd: 0.02, ms: 7, ok: true });
    expect(store.autoCalls(20)).toEqual([
      { at: 20, store: 'b', ms: 6, ok: false },
      { at: 30, store: 'a', usd: 0.02, ms: 7, ok: true },
    ]);
    expect(store.autoCalls(10)).toHaveLength(3);
    expect(store.autoCalls(31)).toEqual([]);
    store.close();
  });

  it('a ledger row keeps from, replaced and what', () => {
    const store = openStore(':memory:');
    const seq = store.addLedger(ledger({ by: 'auto', from: { sessionId: 's1', seq: 3 }, replaced: 'p_old', what: 'rule' }));
    const plain = store.addLedger(ledger());
    expect(store.getLedger(seq)).toMatchObject({ by: 'auto', from: { sessionId: 's1', seq: 3 }, replaced: 'p_old', what: 'rule' });
    const bare = store.getLedger(plain)!;
    expect(bare.from).toBeUndefined();
    expect(bare.replaced).toBeUndefined();
    expect(bare.what).toBeUndefined();
    store.close();
  });

  it('a preference keeps by auto', () => {
    const store = openStore(':memory:');
    const p = { id: 'p_1', store: 'k', text: 'use two decimals', createdAt: 1, updatedAt: 1, hidden: false };
    store.putPref({ ...p, by: 'auto' });
    store.putPref({ ...p, id: 'p_2' });
    expect(store.getPref('p_1')?.by).toBe('auto');
    expect(store.getPref('p_2')).toBeDefined();
    expect('by' in store.getPref('p_2')!).toBe(false);
    expect(store.listPrefs('k', false).map((x) => x.by)).toEqual(['auto', undefined]);
    store.close();
  });

  it('listLedger filters by by', () => {
    const store = openStore(':memory:');
    store.addLedger(ledger({ id: 'a', by: 'user' }));
    store.addLedger(ledger({ id: 'b', by: 'auto' }));
    store.addLedger(ledger({ id: 'c', by: 'auto' }));
    expect(store.listLedger('k', 10, 'auto').map((l) => l.id)).toEqual(['c', 'b']);
    expect(store.listLedger('k', 1, 'auto').map((l) => l.id)).toEqual(['c']);
    expect(store.listLedger('k', 10, 'user').map((l) => l.id)).toEqual(['a']);
    expect(store.listLedger('k', 10).map((l) => l.id)).toEqual(['c', 'b', 'a']);
    store.close();
  });

  it('an old database gains the new tables and columns', () => {
    const file = tmpDb();
    const old = new DatabaseSync(file);
    old.exec(`
      create table preferences (
        id text primary key, store text not null, text text not null, created_at integer not null,
        updated_at integer not null, hidden integer not null default 0, from_session text, from_seq integer
      );
      create table memory_ledger (
        seq integer primary key autoincrement, at integer not null, store text not null, op text not null,
        id text not null, title text not null, before text, by text not null, draft_id text, undone integer
      );
      insert into preferences (id, store, text, created_at, updated_at) values ('p_old', 'k', 'old rule', 1, 1);
      insert into memory_ledger (at, store, op, id, title, by) values (1, 'k', 'write', 'n0', 'old', 'user');
    `);
    old.close();
    const store = openStore(file);
    expect(store.getPref('p_old')).toMatchObject({ text: 'old rule' });
    expect(store.listLedger('k', 10).map((l) => l.id)).toEqual(['n0']);
    store.putPref({ id: 'p_new', store: 'k', text: 'new', createdAt: 2, updatedAt: 2, hidden: false, by: 'auto' });
    const seq = store.addLedger(ledger({ id: 'n2', by: 'auto', from: { sessionId: 's', seq: 1 }, replaced: 'p_old', what: 'told' }));
    store.putAutoSeen('s', 'said', 2);
    store.addAutoCall({ at: 5, store: 'k', usd: 0.5, ms: 9, ok: true });
    expect(store.getPref('p_new')?.by).toBe('auto');
    expect(store.getLedger(seq)).toMatchObject({ from: { sessionId: 's', seq: 1 }, replaced: 'p_old', what: 'told' });
    expect(store.autoSeen('s', 'said')).toBe(2);
    expect(store.autoCalls(0)).toHaveLength(1);
    store.close();
  });
});

describe('redactingStore: automatic memory', () => {
  it("the redacting store's listLedger filters by by", () => {
    const store = redactingStore(openStore(':memory:'), redactor);
    store.addLedger(ledger({ id: 'a', by: 'user' }));
    store.addLedger(ledger({ id: 'b', by: 'auto' }));
    expect(store.listLedger('k', 10, 'auto').map((l) => l.id)).toEqual(['b']);
    expect(store.listLedger('k', 10).map((l) => l.id)).toEqual(['b', 'a']);
    store.close();
  });

  it('the redacting store refuses a saved key in addAutoCall and putAutoSeen', () => {
    const inner = openStore(':memory:');
    const store = redactingStore(inner, redactor);
    expect(() => store.addAutoCall({ at: 1, store: `k${KEY}`, ms: 1, ok: true })).toThrow(KeyInIdentity);
    expect(() => store.putAutoSeen(`s${KEY}`, 'said', 1)).toThrow(KeyInIdentity);
    expect(inner.autoCalls(0)).toEqual([]);
    expect(inner.autoSeen(`s${KEY}`, 'said')).toBeUndefined();
    store.addAutoCall({ at: 1, store: 'k', ms: 1, ok: true });
    store.putAutoSeen('s', 'said', 1);
    expect(inner.autoCalls(0)).toHaveLength(1);
    expect(inner.autoSeen('s', 'said')).toBe(1);
    inner.close();
  });

  it('the redacting store hides a call of a store that holds a saved key, read back later', () => {
    const inner = openStore(':memory:');
    inner.addAutoCall({ at: 1, store: `k${KEY}`, ms: 1, ok: true });
    inner.addAutoCall({ at: 2, store: 'k', ms: 1, ok: true });
    const store = redactingStore(inner, redactor);
    expect(store.autoCalls(0).map((c) => c.at)).toEqual([2]);
    inner.close();
  });
});
