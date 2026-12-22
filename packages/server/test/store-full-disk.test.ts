// A full disk must not end the work: a failed chat-log write is dropped (warned once, counted), not thrown.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openSession, type MakeEngine } from '../src/session.js';
import { openStore, type LogRow } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { usePack } from './pack-helper.js';
import { bootLoop, cleanup, openStream } from './http-helpers.js';
import { until } from './helpers.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-full-')); tmps.push(d); return d; };
afterEach(() => { vi.restoreAllMocks(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

/** A second connection makes every log insert fail like a full disk: an ERR_SQLITE_ERROR from the insert. */
const fill = (file: string) => {
  const db = new DatabaseSync(file);
  db.exec("create trigger full before insert on session_log begin select raise(abort, 'database or disk is full'); end");
  db.close();
};

describe('a failed chat-log write is not fatal', () => {
  it('W58: the chat gets one red row per server run', async () => {
    const file = path.join(tmp(), 'r.db');
    const store = openStore(file);
    const w = await bootLoop([{ text: 'one' }, { text: 'two' }], { store });
    const id = await w.session();
    const stream = openStream(w.srv);
    await stream.ready;
    fill(file);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const ended = () => stream.rows.filter((r) => r.type === 'turn_ended').length;
    for (const n of [1, 2]) {
      await w.say(id, 'go');
      await until(() => ended() === n && (stream.rows.filter((r) => r.type === 'status').at(-1)?.data as { status: string }).status === 'idle', 30_000);
    }
    expect(stream.rows.filter((r) => r.type === 'watch').map((r) => (r.data as { words: string }).words)).toEqual(["This chat's history cannot be saved. The work goes on, but these rows will be gone after a restart."]);
    await cleanup();
  });

  it('the store returns the row, warns once per session, and counts what it dropped', () => {
    const file = path.join(tmp(), 'r.db');
    const s = openStore(file);
    s.createSession({ id: 'a', cwd: 'C:\\p', engine: 'claude-sub' });
    s.appendLog('a', { type: 'note', data: { n: 0 } });
    fill(file);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const r1 = s.appendLog('a', { type: 'say', data: { text: 'one' } });
    const r2 = s.appendLog('a', { type: 'say', data: { text: 'two' } });
    expect([r1.type, r1.data, r2.seq > r1.seq]).toEqual(['say', { text: 'one' }, true]);
    expect(s.droppedLogs()).toBe(2);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('chat log cannot be written'))).toHaveLength(1);
    expect(s.readLog('a').map((r) => r.type)).toEqual(['note']);
    s.close();
  });

  it('a turn finishes: the live rows still end in turn_ended and idle, and nothing throws', async () => {
    const file = path.join(tmp(), 'r.db');
    const store = openStore(file);
    const t = testEngine([{}]);
    const makeEngine: MakeEngine = (e) => t.makeEngine(e);
    const row = store.createSession({ id: 's1', cwd: tmp(), engine: 'claude-sub' });
    const seen: LogRow[] = [];
    const s = openSession({ store, makeEngine, dir: tmp(), onRow: (r) => seen.push(r) }, row, true);
    fill(file);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const bad: unknown[] = [];
    const on = (e: unknown) => bad.push(e);
    process.on('unhandledRejection', on);
    try {
      s.message('go');
      await s.idle();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', on);
    }
    expect(bad).toEqual([]);
    expect(seen.map((r) => r.type)).toContain('turn_ended');
    expect(seen.filter((r) => r.type === 'status').at(-1)?.data).toEqual({ status: 'idle' });
    expect(store.droppedLogs()).toBeGreaterThan(0);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('chat log cannot be written'))).toHaveLength(1);
    store.close();
  });
});
