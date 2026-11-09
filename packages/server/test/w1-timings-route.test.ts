// W1 T5: the timings routes over real HTTP, with fake-claude behind the real claudeEngine.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const T = 20_000;
const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };

describe('timings routes (W1)', () => {
  it('GET /api/sessions/:id/timings gives a SessionTiming', async () => {
    const w = await boot([TURNS]);
    const id = await w.session();
    expect((await w.say(id, 'hello')).status).toBe(200);
    await w.settled(id, 1);
    const r = await w.api('GET', `/api/sessions/${id}/timings`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ sessionId: id, queuedMs: 0, runs: [] });
    expect(typeof r.json.started).toBe('number');
    expect(typeof r.json.workMs).toBe('number');
    expect(typeof r.json.settled).toBe('number');
  }, T);

  it('GET /api/parallel/:id/timings gives a ParallelTiming', async () => {
    const w = await boot();
    const base = tmpDir();
    const repo = path.join(base, 'repo');
    fs.mkdirSync(repo);
    const dirs = ['a', 'b'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
    const made = await w.api('POST', '/api/parallel', { body: { title: 'Run', repo, tasks: [{ name: 'a', dir: dirs[0] }, { name: 'b', dir: dirs[1] }] } });
    expect(made.status).toBe(200);
    const r = await w.api('GET', `/api/parallel/${made.json.id}/timings`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ tasks: 2, queuedMs: 0 });
    expect(typeof r.json.wallMs).toBe('number');
    expect(typeof r.json.workMs).toBe('number');
  }, T);

  it('unknown ids give 404', async () => {
    const w = await boot();
    expect((await w.api('GET', '/api/sessions/nope/timings')).status).toBe(404);
    expect((await w.api('GET', '/api/parallel/abcdef012345/timings')).status).toBe(404);
  }, T);
});
