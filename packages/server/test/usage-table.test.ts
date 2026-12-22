// W55: one row per model call, and the report the Usage page reads.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, redactingStore } from '../src/store.js';
import { report, BadUsageQuestion } from '../src/usage-report.js';
import type { CallRow } from '../src/usage-types.js';

// A zone with clock changes: 2026-03-29 and 2026-10-25.
const tz = process.env.TZ;
beforeAll(() => { process.env.TZ = 'Europe/Berlin'; });
afterAll(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

const tmps: string[] = [];
const stores: Array<{ close(): void }> = [];
const tmpDb = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-usage-')); tmps.push(d); return path.join(d, 'r.db'); };
const open = (file = ':memory:') => { const s = openStore(file); stores.push(s); return s; };
afterEach(() => {
  vi.restoreAllMocks();
  for (const s of stores.splice(0)) s.close();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

const at = (month: number, day: number, h = 12, min = 0) => new Date(2026, month - 1, day, h, min).getTime();
let n = 0;
const call = (over: Partial<CallRow> = {}): CallRow => ({
  id: `c:${++n}`, at: at(12, 22), provider: 'p', model: 'm', who: 'chat', chat: 'a', cwd: 'C:\\p', sure: true,
  input: 10, output: 20, cacheRead: 30, cacheWrite: 40, cost: 1, ...over,
});
const ask = (s: ReturnType<typeof openStore>, days = 7, now = at(12, 22, 18)) => report(s, { days, now, labelOf: (m) => m.toUpperCase() });
const calls = (r: ReturnType<typeof ask>) => r.days.reduce((t, d) => t + d.calls, 0);

describe('usage table', () => {
  it('counts the same row once', () => {
    const s = open();
    const row = call();
    expect(s.addCalls([row, row])).toBe(true);
    expect(s.addCalls([row])).toBe(true);
    expect(calls(ask(s))).toBe(1);
  });

  it('adds an unknown cost or token count to noCost and noTokens, not to the sums', () => {
    const s = open();
    s.addCalls([call(), call({ cost: undefined }), call({ input: undefined, output: undefined, cacheRead: undefined, cacheWrite: undefined, cost: undefined })]);
    expect(ask(s).days).toEqual([{ day: '2026-12-22', model: 'm', label: 'M', calls: 3, input: 20, output: 40, cacheRead: 60, cacheWrite: 80, cost: 1, noTokens: 1, noCost: 2 }]);
  });

  it('takes 7 days as today and the 6 before it, in local time, over a clock change', () => {
    expect(new Date(2026, 2, 28).getTimezoneOffset()).not.toBe(new Date(2026, 2, 30).getTimezoneOffset());
    for (const [month, day, first] of [[4, 1, [3, 26]], [10, 28, [10, 22]]] as const) {
      const s = open();
      s.addCalls([
        call({ at: at(first[0], first[1] - 1, 23, 59), model: 'before' }),
        call({ at: at(first[0], first[1], 0, 1), model: 'first' }),
        call({ at: at(month, day, 0, 1), model: 'today' }),
        call({ at: at(month, day + 1, 0, 1), model: 'after' }),
      ]);
      const r = ask(s, 7, at(month, day, 0, 30));
      expect(r.days.map((d) => d.model)).toEqual(['first', 'today']);
      expect([r.from, r.to]).toEqual([`2026-${String(first[0]).padStart(2, '0')}-${first[1]}`, `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`]);
    }
  });

  it('takes 30 and 90 days', () => {
    const s = open();
    expect(ask(s, 30).from).toBe('2026-11-23');
    expect(ask(s, 90).from).toBe('2026-09-24');
  });

  it('refuses another number of days with plain words', () => {
    const s = open();
    expect(() => ask(s, 8)).toThrow(BadUsageQuestion);
    expect(() => ask(s, NaN)).toThrow('Usage can be shown for 7, 30 or 90 days.');
  });

  it('lists every who, always, with its words', () => {
    const s = open();
    s.addCalls([call({ who: 'review' })]);
    expect(ask(s).who.map((w) => [w.who, w.label, w.calls])).toEqual([
      ['chat', 'Your chats', 0], ['scheduled', 'Scheduled chats', 0], ['helper', 'Helpers', 0], ['step', 'Playbook steps', 0],
      ['review', 'Reviews', 1], ['learn', 'Learning', 0], ['other', 'Not known', 0],
    ]);
  });

  it('keeps the top 10 chats by cost then tokens, and groups calls with no chat by who', () => {
    const s = open();
    s.addCalls([
      ...Array.from({ length: 12 }, (_, i) => call({ chat: `k${i}`, cwd: `C:\\${i}`, cost: i + 1 })),
      call({ chat: 'k11', cwd: 'C:\\11', who: 'helper', cost: 1, at: at(12, 21) }),
      call({ chat: undefined, cwd: undefined, who: 'step', cost: 100 }),
      call({ chat: undefined, cwd: 'C:\\x', who: 'step', cost: 100 }),
      call({ chat: undefined, cwd: undefined, who: 'other', cost: 50 }),
      call({ chat: 'big', cost: 12.5, input: 1 }),
      call({ chat: 'bigger', cost: 12.5, input: 1000 }),
    ]);
    const r = ask(s);
    expect(r.chats.map((c) => [c.chat, c.who, c.cost])).toEqual([
      [null, 'step', 200], [null, 'other', 50], ['k11', undefined, 13], ['bigger', undefined, 12.5], ['big', undefined, 12.5],
      ['k10', undefined, 11], ['k9', undefined, 10], ['k8', undefined, 9], ['k7', undefined, 8], ['k6', undefined, 7],
    ]);
    expect([r.chats[0].cwd, r.chats[2].cwd, r.chats[2].calls]).toEqual([null, 'C:\\11', 2]);
    expect(r.chatCount).toBe(14);
  });

  it('counts the calls whose day is a guess, in the range only', () => {
    const s = open();
    expect(ask(s).unsure).toBe(0);
    s.addCalls([call({ sure: false }), call(), call({ sure: false, at: at(1, 1) })]);
    expect(ask(s).unsure).toBe(1);
  });

  it('keeps a chat\'s rows after the chat is deleted', () => {
    const s = open();
    s.createSession({ id: 'a', cwd: 'C:\\p', engine: 'e' });
    s.addCalls([call()]);
    s.deleteSession('a');
    expect(ask(s).chats.map((c) => c.chat)).toEqual(['a']);
  });

  it('remembers how much of a file was read', () => {
    const s = open();
    expect(s.usageFile('x')).toBeUndefined();
    s.putUsageFile('x', 10);
    s.putUsageFile('x', 25);
    expect(s.usageFile('x')).toBe(25);
  });

  it('does not throw when an insert fails: it says false, keeps none of the batch, and works again later', () => {
    const file = tmpDb();
    const s = open(file);
    const db = new DatabaseSync(file);
    db.exec("create trigger full before insert on usage_calls when new.model = 'bad' begin select raise(abort, 'database or disk is full'); end");
    db.close();
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(s.addCalls([call(), call({ model: 'bad' })])).toBe(false);
    expect(s.addCalls([call({ model: 'bad' })])).toBe(false);
    expect(calls(ask(s))).toBe(0);
    expect(s.addCalls([call()])).toBe(true);
    expect(calls(ask(s))).toBe(1);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('usage table cannot be written'))).toHaveLength(1);
  });

  it('adds the tables to a database made before them', () => {
    const file = tmpDb();
    openStore(file).close();
    const db = new DatabaseSync(file);
    db.exec('drop table if exists usage_calls; drop table if exists usage_files');
    db.close();
    const s = open(file);
    expect(s.addCalls([call()])).toBe(true);
    s.putUsageFile('x', 1);
    expect(s.usageFile('x')).toBe(1);
  });

  it('has no column that could hold message text, and an index that covers the sums', () => {
    const file = tmpDb();
    open(file);
    const db = new DatabaseSync(file);
    const cols = (t: string) => (db.prepare(`pragma table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('usage_calls')).toEqual(['id', 'at', 'day', 'chat', 'cwd', 'who', 'provider', 'model', 'input', 'output', 'cache_read', 'cache_write', 'cost', 'sure']);
    expect(cols('usage_files')).toEqual(['conv', 'size']);
    expect((db.prepare('pragma index_info(usage_calls_read)').all() as Array<{ name: string }>).map((c) => c.name))
      .toEqual(['day', 'model', 'who', 'chat', 'cwd', 'input', 'output', 'cache_read', 'cache_write', 'cost']);
    db.close();
  });
});

describe('usage table behind the redactor', () => {
  const KEY = 'sk-secret';
  const hide = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v).replaceAll(KEY, '[key]')));
  const redactor = (known: () => boolean) => ({ has: (t: string) => known() && t.includes(KEY), redactJson: <T>(v: T) => (known() ? hide(v) : v) });

  it('saves a folder with a key as null, hides it in a model name, and drops a row whose id or chat holds one', () => {
    const raw = open();
    const s = redactingStore(raw, redactor(() => true));
    expect(s.addCalls([
      call({ cwd: `C:\\${KEY}`, model: `m-${KEY}` }), call({ id: `${KEY}:1` }), call({ chat: KEY }),
    ])).toBe(true);
    const r = ask(raw);
    expect(r.chats.map((c) => [c.chat, c.cwd, c.calls])).toEqual([['a', null, 1]]);
    expect(r.days.map((d) => d.model)).toEqual(['m-[key]']);
  });

  it('redacts the sums for a key that became known after the rows were saved', () => {
    const raw = open();
    let known = false;
    const s = redactingStore(raw, redactor(() => known));
    s.addCalls([call({ cwd: `C:\\${KEY}`, model: KEY })]);
    known = true;
    expect(JSON.stringify(ask(s))).not.toContain(KEY);
    expect(() => s.putUsageFile(KEY, 1)).toThrow();
  });
});
