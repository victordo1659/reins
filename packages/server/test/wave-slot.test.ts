// Pipeline speed W8 4B: the getting-ready note a parallel task logs when it gets its slot, and no waiting note when a slot is free.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { doingWords } from '../src/parallel-wave.js';
import type { ParallelJob } from '../src/parallel-run.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const WAITING = 'Waiting for a free slot.';
const STOPPED = 'Stopped before it started.';
const READY = 'Getting the folder ready: the latest run branch, then the install if the code changed.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo. `inst.mjs` is the install: it logs its folder and whether a.txt is there, and waits in folder b while `<hold>.inst` exists. */
function repoWith() {
  const base = loopTmp('wave-slot-');
  bases.push(base);
  const repo = path.join(base, 'repo'), hold = path.join(base, 'hold'), ilog = path.join(base, 'ilog.txt');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'inst.mjs'), 'import fs from "node:fs"; import path from "node:path"; const [log, hold] = process.argv.slice(2); const here = path.basename(process.cwd()); fs.appendFileSync(log, here + ":" + fs.existsSync("a.txt") + "\\n"); const i = setInterval(() => { if (here !== "copy-2" || !fs.existsSync(hold + ".inst")) clearInterval(i); }, 50);');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { base, repo, hold, ilog, install: `${NODE} inst.mjs "${ilog}" "${hold}"` };
}
type R = ReturnType<typeof repoWith>;

type T = { name: string; needs?: string[]; files?: string[] };
const spec = (R: R, tasks: T[]) => ({ title: 'T', install: R.install, tasks: tasks.map((t) => ({ playbook: 'a.reins.md', ...t })) });
const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const phaseIs = (w: World, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const turns = () => [TURNS, TURNS, TURNS, TURNS];
const ceiling = (w: World, n: number) => {
  w.store.putSetting('jobs.ceiling', { pct: 0, min: n, max: n });
  w.store.putSetting('jobs.fixTries', 0);
  w.store.putSetting('jobs.redirects', 0);
};
const notes = (w: World, sid: string, text: string) => w.rows(sid, 'note').filter((r) => (r.data as { text?: string }).text === text);
const lastStatus = (w: World, sid: string) => (w.store.readLog(sid).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);

async function begin(w: World, R: R, s: unknown) {
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: s } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  return id;
}
/** The task's edit, its trust answer, and the wait for its run to end and the session to go idle. */
async function finish(w: World, id: string, name: string, edit?: [string, string]) {
  const s = sid(w, id, name);
  if (edit) fs.writeFileSync(path.join(dirOf(w, id, name), edit[0]), edit[1]);
  await w.answer(s, (await askedQuestion(w.store, s, 'trust', 30_000)).id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0, 30_000);
  await until(() => lastStatus(w, s) === 'idle', 30_000);
}

describe('the getting-ready note', () => {
  it('no waiting note when a slot is free', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }]));
    const a = sid(w, id, 'A');
    await askedQuestion(w.store, a, 'trust', 30_000);
    expect(notes(w, a, WAITING)).toHaveLength(0);
    expect(notes(w, a, READY)).toHaveLength(1);
  });

  it('stop during a held catch-up install still stops the task before it starts', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.inst`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => lines(R.ilog).includes('copy-2:true'), 30_000);
    const b = sid(w, id, 'B');
    expect(notes(w, b, READY)).toHaveLength(1);
    await w.api('POST', `/api/parallel/${id}/stop`, { body: {} });
    await until(() => notes(w, b, STOPPED).length > 0, 30_000);
    fs.rmSync(`${R.hold}.inst`);
  });
});

describe('doingWords', () => {
  const job = (install: boolean, basedOn: boolean) => ({ install: install ? 'x' : undefined, tasks: [{ name: 'A', ...(basedOn ? { basedOn: ['P'] } : {}) }] }) as unknown as ParallelJob;
  it('says what the folder is getting, by the fix and the install', () => {
    expect(doingWords(job(false, false), 'A')).toBe('Getting the folder ready: the latest run branch.');
    expect(doingWords(job(true, false), 'A')).toBe(READY);
    expect(doingWords(job(false, true), 'A')).toBe('Getting the folder ready for the fix: your work saved, the last checked run branch merged in.');
    expect(doingWords(job(true, true), 'A')).toBe('Getting the folder ready for the fix: your work saved, the last checked run branch merged in, then the install if the code changed.');
  });
});
