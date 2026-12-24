// REAL group (O3, P18): the server with memory: 'mods' over the bundled backend and the real Knowl, in a temp world.
// It skips cleanly when the package is not installed. The proof that stopAll waited for every child is that the repos can be removed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openClient, store as storeNote } from '../src/mods/memory-knowl/client.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { until } from './helpers.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';
import { testEngine } from './test-engine.js';

const TITLE = 'Use libsql for the store';
// G15: a folder the memory would create is asked about first; these tests answer yes before the first message.
const answerYes = (db: Store, root: string): void => {
  const real = fs.realpathSync.native(root);
  const key = process.platform === 'win32' ? real.toLowerCase() : real;
  db.putSetting(`growth.folder.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`, 'yes');
};

describe.skipIf(!bundledEntry)('the server over the bundled memory backend, real process', () => {
  let world: ReturnType<typeof knowlWorld>;
  beforeAll(() => { world = knowlWorld(); });
  afterAll(() => world?.cleanup());
  afterEach(() => cleanup());

  it('recalls a stored note in a session, starts a store in a fresh repo once, and leaves no child behind', { timeout: 240_000 }, async () => {
    const repoA = world.repo('repo-a');
    const repoB = world.repo('repo-b');

    // 1. a note in repo A, written the way another tool would; the child is gone before the server starts
    const child = spawn(process.execPath, [bundledEntry!, 'serve', '--host', 'reins'], { cwd: repoA, env: world.env });
    const c = await openClient(child, AbortSignal.timeout(60_000));
    const made = await storeNote(c, { category: 'decision', title: TITLE, content: 'libsql is the database of the store; it needs no server.', tags: ['reins-test'], source: 'reins-test', provenance: 'observed', local: false });
    expect(made).toEqual({ id: expect.any(String) });
    c.close();
    await c.exited;

    // 2. the server, memory on, the bundled mods
    const db = openStore(':memory:');
    db.putSetting('memory.timeoutMs', 10_000);
    db.putSetting('memory.turnTokens', 2000);   // off by default (W49): this test is about recall
    answerYes(db, repoA);
    answerYes(db, repoB);
    const t = testEngine();
    const srv: Server = await startServer({ store: db, dir: tmpDir(), probe: async () => PROBE, makeEngine: t.makeEngine, memory: 'mods', env: world.env, machine: idleMachine });
    // A failed assertion below must still stop every child, or the temp world cannot be removed.
    let closed = false;
    const closeAll = async () => { if (closed) return; closed = true; await srv.close(); db.close(); };
    try {
    const api = (method: 'GET' | 'POST', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
    const session = async (cwd: string) => {
      const r = await api('POST', '/api/sessions', { cwd, engine: 'claude-sub' });
      expect(r.status, r.text).toBe(200);
      return r.json.id as string;
    };
    const ready = async (cwd: string) => {
      const began = Date.now();
      let state = '';
      while (state !== 'ready') {
        if (Date.now() - began > 30_000) throw new Error(`memory for ${cwd} is not ready: ${state}`);
        const v = await api('GET', `/api/memory?cwd=${encodeURIComponent(cwd)}`);
        state = v.json?.health?.state ?? '';
        if (state !== 'ready') await new Promise((r) => setTimeout(r, 250));
      }
    };
    const memoryRows = (id: string): LogRow[] => db.readLog(id).filter((r) => r.type === 'memory');
    const idle = (id: string, n: number) => until(() => {
      const last = db.readLog(id).at(-1);
      return db.readLog(id).filter((r) => r.type === 'turn_ended').length >= n && last?.type === 'status' && (last.data as { status?: string }).status === 'idle';
    }, 60_000);

    // 3. repo A: the title reaches the engine; the row carries tokens and ms
    const a = await session(repoA);
    await ready(repoA);
    expect((await api('POST', `/api/sessions/${a}/message`, { text: 'which database does the store use?' })).status).toBe(200);
    await idle(a, 1);
    expect(t.turns[0], JSON.stringify(memoryRows(a).map((r) => r.data))).toContain(TITLE);
    const rowA = memoryRows(a)[0]!.data as { op: string; tokens?: number; ms?: number; items?: Array<{ title: string }> };
    expect(rowA.op).toBe('recall');
    expect(rowA.tokens).toBeGreaterThan(0);
    expect(typeof rowA.ms).toBe('number');
    expect(rowA.items?.map((i) => i.title)).toContain(TITLE);

    // 4. repo B had no store: the first start says where it made one, once; nothing is recalled
    expect(fs.existsSync(path.join(repoB, '.knowl'))).toBe(false);
    const b = await session(repoB);
    await ready(repoB);
    expect((await api('POST', `/api/sessions/${b}/message`, { text: 'which database does the store use?' })).status).toBe(200);
    await idle(b, 1);
    expect(fs.existsSync(path.join(repoB, '.knowl'))).toBe(true);
    const notes = db.readLog(b).filter((r) => r.type === 'note').map((r) => (r.data as { text?: string }).text ?? '');
    expect(notes.filter((x) => x.startsWith('Memory started a store in'))).toHaveLength(1);
    expect((memoryRows(b)[0]!.data as { items?: unknown[] }).items).toEqual([]);

    // 5. close: every child has exited, so the databases can be removed at once
    await closeAll();
    fs.rmSync(repoA, { recursive: true });
    fs.rmSync(repoB, { recursive: true });
    expect(fs.existsSync(repoA) || fs.existsSync(repoB)).toBe(false);
    } finally {
      await closeAll();
    }
  });
});
