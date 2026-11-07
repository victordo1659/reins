// W5 V1c (spec 13.2): a real server, real git, the fake engine. A job writes two files in a folder that is not a git repo and has a test script that exits 0:
// one message gives one point row with both files and a passed check; Restore puts both back byte for byte; Undo restore brings the job's files back;
// the folder never gains a .git. A fresh temp home and project; the real home is never read.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { PointRow, RestorePreview } from '../src/safety-types.js';
import { boot, cleanup } from './http-helpers.js';
import { fakeSetup, type FakeTurn } from './helpers.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const TURN: FakeTurn = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const JOB = 'A\r\nB job\r\n';   // CRLF on purpose: a restore must not touch line ends
const ORIGINAL = Buffer.from('original\r\nline two\r\n');
const T = 120_000;

describe.skipIf(!git)('W5 real: a job, its restore point, Restore and Undo restore (spec 13.2)', () => {
  const bases: string[] = [];
  afterAll(async () => {
    await cleanup();
    for (const b of bases) { try { fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* held by a closing process */ } }
  }, T);

  it('one message: one point with both files and a passed check; Restore puts both back byte for byte; Undo restore brings them back; no .git appears', async () => {
    const fake = fakeSetup([TURN, TURN], 10, { when: [{ has: 'rewrite two', write: [{ file: 'a.txt', text: JOB }, { file: 'b.txt', text: 'new file\n' }] }] });
    bases.push(fake.base);
    const dir = fake.dir;
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'proof', scripts: { test: 'node -e 0' } }));
    fs.writeFileSync(path.join(dir, 'a.txt'), ORIGINAL);
    const w = await boot([], { fake });
    const id = await w.session();
    expect((await w.api('PUT', '/api/check', { body: { cwd: dir, command: 'npm test' } })).status).toBe(200);
    const disk = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f)) : undefined);

    // the job: one point row, with both files and the check that passed
    expect((await w.say(id, 'rewrite two files')).status).toBe(200);
    await w.settled(id, 1);
    const points = w.rows(id, 'point');
    expect(points).toHaveLength(1);
    const point = points[0]!.data as PointRow;
    expect(point.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt']);
    expect(point.files.find((f) => f.path === 'b.txt')?.was).toBe('added');
    expect(point.check).toMatchObject({ command: 'npm test', exitCode: 0, passed: true });
    expect(point.before).toBeDefined();
    expect(disk('a.txt')?.toString()).toBe(JOB);
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);

    // Restore: the preview lists both files and changes nothing; apply puts them back
    const pv = (await w.api('GET', `/api/sessions/${id}/restore?point=${point.id}&to=before`)).json as RestorePreview;
    expect(pv.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt']);
    expect(disk('a.txt')?.toString()).toBe(JOB);
    const done = await w.api('POST', `/api/sessions/${id}/restore`, { body: { point: point.id, to: 'before', current: pv.current } });
    expect(done.status).toBe(200);
    expect(disk('a.txt')?.equals(ORIGINAL)).toBe(true);
    expect(disk('b.txt')).toBeUndefined();
    expect(disk('package.json')?.toString()).toContain('"test"');
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
    const restored = w.rows(id, 'point_choice').at(-1)!.data as { to: string; undo?: string; left?: string[] };
    expect(restored.to).toBe('restored');
    expect(restored.undo).toBeDefined();
    expect(restored.left ?? []).toEqual([]);

    // Undo restore: the job's files come back, byte for byte
    const un = (await w.api('GET', `/api/sessions/${id}/restore?point=${point.id}&to=undo`)).json as RestorePreview;
    expect(un.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt']);
    const back = await w.api('POST', `/api/sessions/${id}/restore`, { body: { point: point.id, to: 'undo', current: un.current } });
    expect(back.status).toBe(200);
    expect(disk('a.txt')?.toString()).toBe(JOB);
    expect(disk('b.txt')?.toString()).toBe('new file\n');
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
  }, T);
});
