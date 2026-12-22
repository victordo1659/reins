// W55 T4: the backfill reads old conversation files into the usage table. Made-up home and an in-memory store.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startBackfill, type BackfillStore } from '../src/usage-backfill.js';
import type { LogRow, SessionRow } from '../src/store.js';
import type { CallRow } from '../src/usage-types.js';

const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true }); });

const T = Date.UTC(2026, 11, 10, 12);   // the files' time
const MIN = 60_000;

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-backfill-'));
  homes.push(dir);
  fs.mkdirSync(path.join(dir, 'conversations'));
  const sessions: SessionRow[] = [];
  const logs = new Map<string, LogRow[]>();
  const rows = new Map<string, CallRow>();   // insert or ignore, as the table does
  const sizes = new Map<string, number>();
  const read: string[] = [];                 // chats whose log was read
  const logged: string[] = [];
  const state = { fail: false };
  const store: BackfillStore = {
    listSessions: () => sessions,
    readLog: (id) => { read.push(id); return logs.get(id) ?? []; },
    addCalls: (list) => { if (state.fail) return false; for (const r of list) if (!rows.has(r.id)) rows.set(r.id, r); return true; },
    usageFile: (c) => sizes.get(c),
    putUsageFile: (c, n) => { sizes.set(c, n); },
  };
  return {
    dir, store, rows, sizes, read, logged, state,
    chat(id: string, engineSessionId?: string, title = 'A chat') {
      sessions.push({ id, cwd: `/work/${id}`, engine: 'anthropic', title, createdAt: 0, updatedAt: 0, ...(engineSessionId ? { engineSessionId } : {}) });
    },
    row(chat: string, ts: number, data: unknown, type = 'engine') {
      const l = logs.get(chat) ?? [];
      l.push({ sessionId: chat, seq: l.length + 1, ts, type, data });
      logs.set(chat, l);
    },
    file(conv: string, lines: Array<object | string>, mtime = T) {
      const f = path.join(dir, 'conversations', `${conv}.jsonl`);
      fs.writeFileSync(f, lines.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join(''));
      fs.utimesSync(f, mtime / 1000, mtime / 1000);
      return f;
    },
    async fill() {
      const b = startBackfill({ dir, store, redact: (t) => t, log: (m) => logged.push(m) });
      await b.done;
      return b.progress();
    },
  };
}

const usage = (over: object = {}) => ({ model: 'm1', input: 10, output: 20, cacheRead: 30, cacheWrite: 40, cost: 0.5, ...over });
const reply = (text: string, u: object = usage(), tool?: string) => ({
  t: 'msg', role: 'assistant', protocol: 'x', provider: 'prov',
  blocks: [{ type: 'text', text }, ...(tool ? [{ type: 'tool_call', id: tool, name: 'read', args: {} }] : [])], usage: u,
});
const call = (id: string, step?: string) => ({ type: 'tool_call', tool: 'read', id, input: {}, ...(step ? { step } : {}) });
const said = (text: string, step?: string) => ({ type: 'text', text, ...(step ? { step } : {}) });

describe('usage backfill', () => {
  it('takes the time from the tool call id, then the same text, then the nearest dated line, then the file', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001');
    w.row('chat0001', T - 60 * MIN, call('call-a'));
    w.row('chat0001', T - 50 * MIN, said('the second reply'));
    w.file('conv0001', [
      reply('first', usage(), 'call-a'),
      reply('the second reply'),
      reply('no row holds this'),
    ]);
    w.file('conv0002', [reply('nothing anywhere')], T - 3 * MIN);
    await w.fill();
    const at = (id: string) => { const r = w.rows.get(id)!; return [r.at, r.sure]; };
    expect(at('conv0001:L1')).toEqual([T - 60 * MIN, true]);
    expect(at('conv0001:L2')).toEqual([T - 50 * MIN, true]);
    expect(at('conv0001:L3')).toEqual([T - 50 * MIN, false]);
    expect(at('conv0002:L1')).toEqual([T - 3 * MIN, false]);
    expect(w.rows.get('conv0001:L1')).toMatchObject({ chat: 'chat0001', who: 'chat', provider: 'prov', model: 'm1', input: 10, output: 20, cacheRead: 30, cacheWrite: 40, cost: 0.5 });
  });

  it('uses the time on the line, and reads no log for a file whose lines all have one', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001');
    w.file('conv0001', [reply('a', usage({ at: T - 9 })), { t: 'usage', alone: true, ...usage({ at: T - 8 }) }]);
    await w.fill();
    expect([...w.rows.keys()]).toEqual([`conv0001:${T - 9}`, `conv0001:${T - 8}`]);
    expect([...w.rows.values()].every((r) => r.sure && r.chat === 'chat0001')).toBe(true);
    expect(w.rows.get(`conv0001:${T - 8}`)!.provider).toBe('prov');   // a line with no provider takes the file's
    expect(w.read).toEqual([]);
  });

  it('reads only the known chat, and the same text in two chats goes to the right one', async () => {
    const w = world();
    w.chat('chat0001');
    w.chat('chat0002', 'conv0002');
    w.row('chat0001', T - MIN, said('Done.'));
    w.row('chat0002', T - 90 * MIN, said('Done.'));
    w.file('conv0002', [reply('Done.')]);
    await w.fill();
    expect(w.rows.get('conv0002:L1')).toMatchObject({ chat: 'chat0002', at: T - 90 * MIN, sure: true });
    expect(w.read).toEqual(['chat0002']);
  });

  it('for a file with no known chat, takes the text match nearest the file and marks it not sure', async () => {
    const w = world();
    w.chat('chat0001');
    w.chat('chat0002');
    w.row('chat0001', T - 90 * MIN, said('Done.', 'helper-1'));
    w.row('chat0002', T - MIN, said('Done.', 'helper-2'));
    w.file('conv0009', [reply('Done.')]);
    await w.fill();
    expect(w.rows.get('conv0009:L1')).toMatchObject({ chat: 'chat0002', who: 'helper', at: T - MIN, sure: false });
  });

  it('says who made each call', async () => {
    const w = world();
    w.chat('chat0001');
    w.chat('chat0002', 'convsched', 'Scheduled: news');
    w.row('chat0001', T - 5 * MIN, call('r1', 'review'));
    w.row('chat0001', T - 4 * MIN, call('h1', 'helper-3'));
    w.row('chat0001', T - 3 * MIN, call('s1', 'build'));
    w.row('chat0001', T - 100 * MIN + 4000, { text: '', by: 'learn' }, 'turn_ended');
    w.file('convrevie', [reply('a', usage(), 'r1')]);
    w.file('convhelpe', [reply('b', usage(), 'h1'), reply('later, no match')]);
    w.file('convstepx', [reply('c', usage(), 's1')]);
    w.file('convlearn', [reply('d')], T - 100 * MIN);
    w.file('convother', [reply('e')], T - 200 * MIN);
    w.file('convsched', [reply('f')]);
    await w.fill();
    const who = (conv: string) => [w.rows.get(`${conv}:L1`)!.who, w.rows.get(`${conv}:L1`)!.chat];
    expect(who('convrevie')).toEqual(['review', 'chat0001']);
    expect(who('convhelpe')).toEqual(['helper', 'chat0001']);
    expect(w.rows.get('convhelpe:L2')).toMatchObject({ who: 'helper', chat: 'chat0001', sure: false });
    expect(who('convstepx')).toEqual(['step', 'chat0001']);
    expect(who('convlearn')).toEqual(['learn', 'chat0001']);
    expect(who('convother')).toEqual(['other', undefined]);
    expect(who('convsched')).toEqual(['scheduled', 'chat0002']);
  });

  it('a second run reads no file, a file that grew adds only its new lines, and a live call is not counted twice', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001');
    const live: CallRow = { id: `conv0001:${T - 1}`, at: T - 1, provider: 'prov', model: 'm1', cost: 9, chat: 'chat0001', who: 'chat', sure: true };
    w.rows.set(live.id, live);
    const f = w.file('conv0001', [reply('a', usage({ at: T - 2 })), reply('b', usage({ at: T - 1 }))]);
    expect(await w.fill()).toEqual({ done: 1, total: 1, unread: 0 });
    expect(w.rows.size).toBe(2);
    expect(w.rows.get(live.id)!.cost).toBe(9);
    expect(await w.fill()).toEqual({ done: 0, total: 0, unread: 0 });
    fs.appendFileSync(f, `${JSON.stringify(reply('c', usage({ at: T })))}\n`);
    expect(await w.fill()).toEqual({ done: 1, total: 1, unread: 0 });
    expect([...w.rows.keys()].sort()).toEqual([`conv0001:${T - 2}`, `conv0001:${T - 1}`, `conv0001:${T}`].sort());
    expect(w.sizes.get('conv0001')).toBe(fs.statSync(f).size);
  });

  it('a file read before is not matched against a chat log again', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001');
    w.row('chat0001', T - MIN, said('old'));
    const f = w.file('conv0001', [reply('old')]);
    await w.fill();
    w.read.length = 0;
    fs.appendFileSync(f, `${JSON.stringify(reply('new', usage({ at: T })))}\n`);
    await w.fill();
    expect(w.read).toEqual([]);
    expect([...w.rows.keys()]).toEqual(['conv0001:L1', `conv0001:${T}`]);
    expect(w.sizes.get('conv0001')).toBe(fs.statSync(f).size);
  });

  it('when the chats cannot be listed, the files count as unread and the count ends', async () => {
    const w = world();
    w.file('conv0001', [reply('a')]);
    w.file('conv0002', [reply('b')]);
    w.store.listSessions = () => { throw new Error('disk gone'); };
    expect(await w.fill()).toEqual({ done: 2, total: 2, unread: 2 });
    expect(w.logged).toHaveLength(1);
  });

  it('skips copied replies, keeps unknown calls as unknown, and drops damaged numbers', async () => {
    const w = world();
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    w.file('conv0001', [
      reply('copied', usage({ ...zero, cost: 0 })),
      { t: 'usage', alone: true, model: 'm1', ...zero },
      reply('no price', usage({ cost: undefined })),
      reply('damaged', usage({ input: -1 })),
      reply('too dear', usage({ cost: 2e6 })),
      { t: 'msg', role: 'user', blocks: [{ type: 'text', text: 'the word usage' }] },
    ]);
    await w.fill();
    expect([...w.rows.keys()]).toEqual(['conv0001:L2', 'conv0001:L3']);
    const unknown = w.rows.get('conv0001:L2')!;
    expect([unknown.input, unknown.output, unknown.cacheRead, unknown.cacheWrite, unknown.cost]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(w.rows.get('conv0001:L3')).toMatchObject({ input: 10 });
    expect(w.rows.get('conv0001:L3')!.cost).toBeUndefined();
  });

  it('a torn last line, a line with U+2028, an unreadable file and a failed insert do not stop the rest', async () => {
    const w = world();
    w.file('conv0001', [reply('one two three'), '{"t":"msg","usage":{"mod'], T);
    w.file('conv0002', [reply('b')], T - MIN);
    // A file that cannot be read: its size is asked for, then the read fails.
    w.file('conv0003', [reply('c')], T + MIN);
    const usageFile = w.store.usageFile;
    w.store.usageFile = (c) => { if (c === 'conv0003') { fs.rmSync(path.join(w.dir, 'conversations', 'conv0003.jsonl')); } return usageFile(c); };
    expect(await w.fill()).toEqual({ done: 3, total: 3, unread: 1 });
    expect([...w.rows.keys()].sort()).toEqual(['conv0001:L1', 'conv0002:L1']);
    expect(w.sizes.has('conv0003')).toBe(false);
    expect(w.logged).toHaveLength(1);

    w.sizes.clear();
    w.rows.clear();
    w.state.fail = true;
    expect(await w.fill()).toEqual({ done: 2, total: 2, unread: 2 });
    expect(w.sizes.size).toBe(0);   // read again next time
  });

  it('skips links and names that are not a conversation id', async () => {
    const w = world();
    fs.writeFileSync(path.join(w.dir, 'conversations', 'Bad.Name.jsonl'), `${JSON.stringify(reply('x'))}\n`);
    fs.mkdirSync(path.join(w.dir, 'conversations', 'conv0001.jsonl'));
    expect(await w.fill()).toEqual({ done: 0, total: 0, unread: 0 });
    expect(w.rows.size).toBe(0);
  });

  it('stop() ends it, and nothing is stored after', async () => {
    const w = world();
    for (let i = 0; i < 20; i++) w.file(`conv00${10 + i}`, [reply('a')]);
    const b = startBackfill({ dir: w.dir, store: w.store, redact: (t) => t, log: () => {} });
    b.stop();
    await b.done;
    expect(w.rows.size).toBe(0);
    expect(w.sizes.size).toBe(0);
  });

  it('a home with no conversations folder is fine', async () => {
    const w = world();
    fs.rmSync(path.join(w.dir, 'conversations'), { recursive: true });
    expect(await w.fill()).toEqual({ done: 0, total: 0, unread: 0 });
  });

  it('no saved or logged value holds a word of the messages', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001', 'zebra title');
    w.row('chat0001', T, said('walrus answer'));
    w.file('conv0001', [reply('walrus answer'), 'walrus "usage" not json']);
    await w.fill();
    expect(w.rows.size).toBe(1);
    expect(JSON.stringify([[...w.rows.values()], [...w.sizes], w.logged])).not.toMatch(/walrus|zebra/);
  });

  it('lets the loop run while it reads a 1.5 MB file', async () => {
    const w = world();
    w.chat('chat0001', 'conv0001');
    const lines = Array.from({ length: 3000 }, (_, i) => reply(`reply ${i} ${'x'.repeat(320)}`, usage(), `tool-${i}`));
    for (let i = 0; i < 3000; i++) w.row('chat0001', T - 3000 + i, call(`tool-${i}`));
    const f = w.file('conv0001', lines);
    expect(fs.statSync(f).size).toBeGreaterThan(1.4e6);
    let longest = 0;
    let turns = 0;
    let last = performance.now();
    let on = true;
    const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; turns++; if (on) setImmediate(tick); };
    setImmediate(tick);
    await w.fill();
    on = false;
    expect(w.rows.size).toBe(3000);
    expect(turns).toBeGreaterThan(10);
    console.log(`longest time the loop was held: ${longest.toFixed(1)} ms over ${turns} turns`);
  });
});
