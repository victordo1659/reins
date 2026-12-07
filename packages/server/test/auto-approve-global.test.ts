// W32 A1: auto-approve is one setting for all of Reins (`autoApprove`), not a field of a chat.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PassThrough } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { main } from '../src/cli.js';
import { parallelSeam } from '../src/parallel.js';
import { readSetting } from '../src/settings.js';
import { openStore } from '../src/store.js';
import { shellToolName } from '../src/loop/tools.js';
import type { Job, JobQueue } from '../src/job-queue.js';
import { bootLoop, cleanup, askedQuestion, openQuestions, tmpDir } from './http-helpers.js';
import { cleanupAll, fakeHome } from './cli-fake.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
  await cleanupAll();
});
vi.setConfig({ testTimeout: 30_000 });

const SHELL = (file: string) => ({ name: shellToolName(process.platform), input: { command: `node -e "require('fs').writeFileSync('${file}','x')"` } });
const TURN = { text: 'REINS: done' };

describe('one auto-approve for every chat', () => {
  it('on in chat A, a tool question in chat B (another folder) is answered with no card; a new chat starts with it on', async () => {
    const w = await bootLoop([{ tools: [SHELL('b.txt')] }, { tools: [SHELL('c.txt')] }]);
    const dirB = tmpDir();
    const a = await w.session();
    const b = await w.session({ cwd: dirB });
    expect((await w.post(a, 'settings', { autoApprove: true })).status).toBe(200);
    await w.say(b, 'run it');
    await w.settled(b, 1);
    expect(fs.existsSync(path.join(dirB, 'b.txt'))).toBe(true);
    expect(openQuestions(w.rows(b))).toEqual([]);
    const dirC = tmpDir();
    const c = await w.session({ cwd: dirC });
    await w.say(c, 'run it');
    await w.settled(c, 1);
    expect(fs.existsSync(path.join(dirC, 'c.txt'))).toBe(true);
    expect(w.rows(c, 'answer').some((r) => (r.data as { by?: string }).by === undefined && (r.data as { answer?: string }).answer === 'y')).toBe(true);
  });

  it('off in B makes A ask again', async () => {
    const w = await bootLoop([{ tools: [SHELL('a.txt')] }]);
    const a = await w.session();
    const b = await w.session({ cwd: tmpDir() });
    await w.post(a, 'settings', { autoApprove: true });
    await w.post(b, 'settings', { autoApprove: false });
    expect(readSetting(w.store, 'autoApprove')).toBe(false);
    await w.say(a, 'run it');
    const q = await askedQuestion(w.store, a, 'tool');
    expect(q.kind).toBe('tool');
    await w.answer(a, q.id, 'n');
  });

  it('GET /api/state has the top-level value and no per-session one', async () => {
    const w = await bootLoop([]);
    await w.session();
    const off = (await w.api('GET', '/api/state')).json;
    expect(off.autoApprove).toBe(false);
    expect(off.sessions[0]).not.toHaveProperty('autoApprove');
    await w.session({ autoApprove: true });
    expect((await w.api('GET', '/api/state')).json.autoApprove).toBe(true);
  });

  it('a chat made with autoApprove (reins ask --auto) logs the settings row the app listens for', async () => {
    const w = await bootLoop([]);
    const id = await w.session({ autoApprove: true });
    expect(readSetting(w.store, 'autoApprove')).toBe(true);
    expect(w.rows(id, 'settings').some((r) => (r.data as { autoApprove?: boolean }).autoApprove === true)).toBe(true);
  });

  it('a parallel run\'s busy-machine question answers itself', () => {
    const store = openStore(':memory:');
    store.createParallel({ id: 'r1', title: 'run', tasks: [{ name: 'a', sessionId: 's1' }] });
    let job: Job<unknown> | undefined;
    const queue = { add: (j: Job<unknown>) => { job = j; return Promise.resolve(); } } as unknown as JobQueue;
    void parallelSeam(store, queue).hold!('s1', async () => undefined, new AbortController().signal);
    expect(job!.auto!()).toBe(false);
    store.putSetting('autoApprove', true);
    expect(job!.auto!()).toBe(true);   // the run's tasks are not asked for the global switch: one setting
  });

  it('survives a restart, and a session saved with auto_approve 1 starts with the global off', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-auto-')), 'reins.db');
    let s = openStore(file);
    s.createSession({ id: 'old', cwd: '/w', engine: 'claude-sub' });
    s.close();
    const db = new DatabaseSync(file);
    db.exec("update sessions set auto_approve = 1 where id = 'old'");
    db.close();
    s = openStore(file);
    expect(readSetting(s, 'autoApprove')).toBe(false);
    expect(s.getSession('old')).not.toHaveProperty('autoApprove');
    s.putSetting('autoApprove', true);
    s.close();
    s = openStore(file);
    expect(readSetting(s, 'autoApprove')).toBe(true);
    s.close();
  });

  it('reins ask --auto turns it on and prints the words', async () => {
    const f = await fakeHome([TURN]);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let err = '';
    stderr.on('data', (d) => (err += d));
    const code = await main(['ask', '--auto', 'hi'], { stdout, stderr, stdin: new PassThrough(), cwd: f.cwd, tty: false, onInterrupt: () => () => undefined, env: f.env });
    expect(code).toBe(0);
    expect(err).toContain('--auto: auto-approve is now on for every chat until you turn it off.');
    const s = openStore(path.join(f.dir, 'reins.db'));
    expect(readSetting(s, 'autoApprove')).toBe(true);
    s.close();
  });
});
