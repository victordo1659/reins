// W63: the log of a chat in use is parsed and redacted once, and only new rows are read after that. What must stay true: the same rows as a plain
// read, a key learned later is out of rows that were already held, and past the limit only the chat in use is held.
import { afterEach, describe, expect, it } from 'vitest';
import { Redactor, setKey } from '../src/secrets.js';
import { openStore, redactingStore, type Store } from '../src/store.js';
import { tempHome } from './mods-harness.js';

const KEY = 'sk-kept-logs-0123456789';
const homes: Array<{ cleanup(): void }> = [];
afterEach(() => { for (const h of homes.splice(0)) h.cleanup(); });

function world(keep?: number) {
  const t = tempHome();
  homes.push(t);
  const redactor = new Redactor({ home: t.home, env: {}, keyEnvNames: () => [] });
  const inner = openStore(':memory:');
  const asked: number[] = [];   // how many rows each read took out of the database
  const counted = { ...inner, readLog: (id: string, after?: number, limit?: number) => { const r = inner.readLog(id, after, limit); asked.push(r.length); return r; } } as Store;
  const store = redactingStore(counted, redactor, keep);
  for (const id of ['a', 'b']) store.createSession({ id, cwd: '/c', engine: 'e' });
  return { home: t.home, redactor, inner, store, asked };
}

describe('the kept log', () => {
  it('gives what a plain read gives, for the whole log and for a tail, while rows are added', () => {
    const { store, inner } = world();
    for (let i = 0; i < 5; i++) {
      store.appendLog('a', { type: 'note', data: { text: `row ${i}` } });
      expect(store.readLog('a')).toEqual(inner.readLog('a'));
      for (const after of [0, 1, i, i + 1, 99]) expect(store.readLog('a', after)).toEqual(inner.readLog('a', after));
    }
    expect(store.readLog('nobody')).toEqual([]);
  });

  it('gives at most `limit` rows, held or not, and does not read a whole chat for a small piece of it', () => {
    const { store, inner, asked } = world();
    for (let i = 0; i < 50; i++) store.appendLog('a', { type: 'note', data: { text: `row ${i}` } });
    const pieces = () => [0, 1, 20, 45, 50, 99].map((after) => store.readLog('a', after, 10));
    const want = [0, 1, 20, 45, 50, 99].map((after) => inner.readLog('a', after).slice(0, 10));
    expect(pieces()).toEqual(want);
    expect(Math.max(...asked)).toBe(10);
    store.readLog('a');   // now held
    expect(pieces()).toEqual(want);
  });

  it('takes only the new rows from the database', () => {
    const { store, asked } = world();
    for (let i = 0; i < 100; i++) store.appendLog('a', { type: 'note', data: { text: 'x' } });
    store.readLog('a');
    asked.length = 0;
    store.appendLog('a', { type: 'note', data: { text: 'new' } });
    expect(store.readLog('a')).toHaveLength(101);
    expect(store.readLog('a')).toHaveLength(101);
    expect(asked.reduce((n, x) => n + x, 0)).toBeLessThanOrEqual(3);
  });

  it('a key learned after the rows were read is out of them at the next read', () => {
    const { store, redactor, home } = world();
    store.appendLog('a', { type: 'note', data: { text: `before ${KEY}` } });
    expect(JSON.stringify(store.readLog('a'))).toContain(KEY);   // not a key yet
    setKey(home, 'p', KEY);
    redactor.refresh();
    expect(JSON.stringify(store.readLog('a'))).not.toContain(KEY);
    expect(JSON.stringify(store.readLog('a', 0))).not.toContain(KEY);
  });

  it('a value a send is about to use is masked at once too', () => {
    const { store, redactor } = world();
    store.appendLog('a', { type: 'note', data: { text: `before ${KEY}` } });
    store.readLog('a');
    const release = redactor.hold(KEY, 'P');
    expect(JSON.stringify(store.readLog('a'))).not.toContain(KEY);
    release!();
  });

  it('the caller may change the array it got, and a deleted chat is gone', () => {
    const { store } = world();
    store.appendLog('a', { type: 'note', data: { text: 'one' } });
    store.readLog('a').length = 0;
    expect(store.readLog('a')).toHaveLength(1);
    store.deleteSession('a');
    expect(store.readLog('a')).toEqual([]);
  });

  it('past the limit the chat not used for longest goes, but the chat in use is held however large it is', () => {
    const { store, asked } = world(600);
    const text = 'x'.repeat(300);
    store.appendLog('a', { type: 'note', data: { text } });
    store.appendLog('b', { type: 'note', data: { text } });
    store.readLog('a');
    store.readLog('b');   // both do not fit: `a` goes
    asked.length = 0;
    expect(store.readLog('a')).toHaveLength(1);
    expect(asked[0]).toBe(1);   // read again from the database
    store.appendLog('a', { type: 'note', data: { text: text.repeat(4) } });
    expect(store.readLog('a')).toHaveLength(2);
    asked.length = 0;
    expect(store.readLog('a')).toHaveLength(2);
    expect(Math.max(...asked)).toBeLessThanOrEqual(1);   // held: a chat over the limit was read whole at every step (a real one of 50 MB, 1 s each time)
    store.readLog('b');
    asked.length = 0;
    store.readLog('a');
    expect(asked[0]).toBe(2);   // `b` came into use, so `a` went
  });
});
