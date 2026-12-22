// W58 gap 4c: the chat that started a parallel run hears how it ended.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until } from './helpers.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 120_000 });

const DONE = { text: 'REINS: done' };
const PLAY = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';
const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

function repoWith() {
  const base = loopTmp('par-end-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'b.reins.md'), PLAY);
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

const run = (w: LoopWorld, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const phaseIs = (w: LoopWorld, id: string, p: string) => () => run(w, id)?.phase === p;
const watches = (w: LoopWorld, chat: string) => w.rows(chat, 'watch').map((r) => (r.data as { words: string }).words);
const notes = (w: LoopWorld, chat: string) => w.rows(chat, 'note').map((r) => (r.data as { text: string }).text).filter((t) => t.startsWith('The parallel run'));
const told = (w: LoopWorld, chat: string) => w.rows(chat, 'message').map((r) => r.data as { role: string; by?: string; text: string }).filter((d) => d.role === 'user' && d.by === 'reins').map((d) => d.text);

async function begin(extra: Record<string, unknown>) {
  const w = await bootLoop([DONE, DONE, DONE]);
  const repo = repoWith();
  w.store.putSetting('autoApprove', true);   // no trust or start question
  const chat = await w.session();
  const spec = { title: 'T', tasks: [{ name: 'Task A', playbook: 'a.reins.md' }, { name: 'Task B', playbook: 'b.reins.md' }], ...extra };
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: repo, owner: chat, spec } });
  expect(r.status, r.text).toBe(200);
  return { w, chat, id: r.json.id as string };
}
/** Both task chats are done, so the run can be merged. */
const tasksOver = (w: LoopWorld, id: string) => () => run(w, id).tasks.length === 2 && run(w, id).tasks.every((t) => w.rows(t.sessionId, 'run_finished').length === 1 && (w.rows(t.sessionId, 'status').at(-1)?.data as { status: string }).status === 'idle');

describe('a parallel run that ends tells its chat', () => {
  it('a setup that throws: one red row and one message', async () => {
    const { w, chat, id } = await begin({ install: `${NODE} -e "process.exit(1)"` });
    await until(phaseIs(w, id, 'failed'), 60_000);
    await until(() => told(w, chat).length === 1, 30_000);
    expect(watches(w, chat)).toEqual([expect.stringMatching(/^The parallel run "T" failed\. ./)]);
    expect(told(w, chat)[0]).toBe(watches(w, chat)[0]);
  });

  it('a run stopped before the tasks started: a row and no message', async () => {
    const { w, chat, id } = await begin({ install: `${NODE} -e "setTimeout(()=>{},1500)"` });
    expect((await w.api('POST', `/api/parallel/${id}/stop`, { body: {} })).status).toBe(200);
    await until(phaseIs(w, id, 'failed'), 60_000);
    expect(watches(w, chat)).toEqual(['The parallel run "T" was stopped before the tasks started.']);
    await new Promise((r) => setTimeout(r, 300));
    expect(told(w, chat)).toEqual([]);
  });

  it('a gate that fails after Stop all and then Merge: the row and the message both come', async () => {
    const { w, chat, id } = await begin({ gate: `${NODE} -e "process.exit(1)"` });
    await until(tasksOver(w, id), 60_000);
    expect((await w.api('POST', `/api/parallel/${id}/stop`, { body: {} })).status).toBe(200);
    expect(run(w, id).job!.halted).toBe(true);
    fs.writeFileSync(path.join(run(w, id).job!.tasks[0]!.dir, 'work.txt'), 'x');   // something to merge, so the gate runs
    expect((await w.api('POST', `/api/parallel/${id}/merge`, { body: {} })).status).toBe(200);
    await until(phaseIs(w, id, 'failed'), 60_000);
    await until(() => told(w, chat).length === 1, 30_000);
    expect(watches(w, chat)).toEqual(['The parallel run "T" failed. The gate failed twice.']);
  });

  it('a run that is done: one note and no message', async () => {
    const { w, chat, id } = await begin({});
    await until(tasksOver(w, id), 60_000);
    expect((await w.api('POST', `/api/parallel/${id}/merge`, { body: {} })).status).toBe(200);
    await until(phaseIs(w, id, 'done'), 60_000);
    expect(notes(w, chat)).toEqual([expect.stringMatching(/^The parallel run "T" is done: \d+ merged\.( Not merged: .+\.)?$/)]);
    expect(watches(w, chat)).toEqual([]);
    await new Promise((r) => setTimeout(r, 300));
    expect(told(w, chat)).toEqual([]);
  });
});
