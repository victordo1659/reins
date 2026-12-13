// Pipeline speed S2 T8: the wave through the server. Setup, the queue seam, the routes and a restart, over real HTTP with the fake Messages server behind the real loop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const WAITING = 'Waiting for a free slot.';
const STOPPED = 'Stopped before it started.';
const CHECK = 'A merge check is still running.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo. `chk.mjs` is the merge check: it logs, waits while `<hold>.hold` exists, fails when bad.txt is there. `inst.mjs` is the install: it logs its folder and whether a.txt is there, and waits in folder b while `<hold>.inst` exists. */
function repoWith() {
  const base = loopTmp('wave-run-');
  bases.push(base);
  const repo = path.join(base, 'repo'), hold = path.join(base, 'hold'), log = path.join(base, 'log.txt'), ilog = path.join(base, 'ilog.txt');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'chk.mjs'), 'import fs from "node:fs"; const [log, hold] = process.argv.slice(2); fs.appendFileSync(log, "x\\n"); const i = setInterval(() => { if (fs.existsSync(hold + ".hold")) return; clearInterval(i); if (fs.existsSync("bad.txt")) { console.log("red: bad.txt"); process.exitCode = 1; } }, 50);');
  fs.writeFileSync(path.join(repo, 'inst.mjs'), 'import fs from "node:fs"; import path from "node:path"; const [log, hold] = process.argv.slice(2); const here = path.basename(process.cwd()); fs.appendFileSync(log, here + ":" + fs.existsSync("a.txt") + "\\n"); const i = setInterval(() => { if (here !== "copy-2" || !fs.existsSync(hold + ".inst")) clearInterval(i); }, 50);');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { base, repo, hold, log, ilog, gate: `${NODE} chk.mjs "${log}" "${hold}"`, install: `${NODE} inst.mjs "${ilog}" "${hold}"` };
}
type R = ReturnType<typeof repoWith>;

type T = { name: string; needs?: string[]; files?: string[] };
const spec = (R: R, tasks: T[], extra: Record<string, unknown> = {}) => ({ title: 'T', install: R.install, ...extra, tasks: tasks.map((t) => ({ playbook: 'a.reins.md', ...t })) });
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
const hasTrust = (w: World, sid: string) => openQuestions(w.store.readLog(sid)).some((q) => q.kind === 'trust');
const post = (w: World, id: string, action: string) => w.api('POST', `/api/parallel/${id}/${action}`, { body: {} });
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const merged = (w: World, id: string) => row(w, id).job!.merged;
const settledAll = (w: World, id: string, ...names: string[]) => until(() => names.every((n) => merged(w, id).includes(n) || row(w, id).job!.notMerged.some((x) => x.name === n)), 30_000);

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
const endedOf = async (w: World, id: string) => (await w.api('GET', '/api/parallel')).json.runs.find((x: { id: string }) => x.id === id).ended as boolean;
const waitsOf = async (w: World, id: string) => (await w.api('GET', '/api/parallel')).json.runs.find((x: { id: string }) => x.id === id).waits;

describe('setup', () => {
  it('a spec with needs gets a run branch, a .run folder, sessions, and installs the run branch and the tasks with no needs', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    const job = row(w, id).job!;
    expect(job.runBranch?.dir).toBe(path.join(job.folder, '.run'));
    expect(fs.existsSync(path.join(job.folder, '.run'))).toBe(true);
    expect(job.tasks.map((t) => t.name)).toEqual(['A', 'B']);
    expect(row(w, id).tasks).toHaveLength(2);
    expect([...lines(R.ilog)].sort()).toEqual(['.run:false', 'copy-1:false']);
    await askedQuestion(w.store, sid(w, id, 'A'), 'trust', 30_000);
    expect(lines(R.ilog).filter((l) => l.startsWith('copy-1:'))).toHaveLength(1);
  });

  it('an old spec has no run branch and no .run', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, { title: 'T', tasks: [{ name: 'A', playbook: 'a.reins.md' }, { name: 'B', playbook: 'a.reins.md' }] });
    expect(row(w, id).job!.runBranch).toBeUndefined();
    expect(fs.existsSync(path.join(row(w, id).job!.folder, '.run'))).toBe(false);
  });

  it('gateWeight shows on the check job', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.hold`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }], { gate: R.gate, gateWeight: 2 }));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => lines(R.log).length > 0, 30_000);
    const state = (await w.api('GET', '/api/jobs')).json;
    expect(state.running.find((j: { name: string }) => j.name === 'merge check A').weight).toBe(2);
    fs.rmSync(`${R.hold}.hold`);
    await until(() => !row(w, id).job!.checking, 30_000);
  });
});

describe('the queue seam', () => {
  it('a task with an unmet need waits, then catches up and installs when the need merges', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    const b = sid(w, id, 'B');
    await until(() => notes(w, b, WAITING).length > 0, 30_000);
    expect(lastStatus(w, b)).toBe('running');
    expect(hasTrust(w, b)).toBe(false);
    expect(await waitsOf(w, id)).toEqual({ B: ['A'] });
    const early = await post(w, id, 'merge');
    expect(early.status).toBe(409);
    expect(early.json.error).toContain('has not ended');
    await finish(w, id, 'A', ['a.txt', 'x']);
    await askedQuestion(w.store, b, 'trust', 30_000);
    expect(fs.existsSync(path.join(dirOf(w, id, 'B'), 'a.txt'))).toBe(true);
    expect(lines(R.ilog).filter((l) => l.startsWith('.run') || l.startsWith('copy-2'))).toEqual(['.run:false', 'copy-2:true']);
    expect(row(w, id).job!.tasks.find((t) => t.name === 'B')!.basedOn).toEqual(['A']);
    expect(await waitsOf(w, id)).toEqual({});
  });

  it('a task that shares files with a finished, unlanded task does not start until it lands', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 4);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.hold`, '');
    const id = await begin(w, R, spec(R, [{ name: 'C', files: ['c/**'] }, { name: 'A', files: ['x/**'] }, { name: 'B', files: ['x/**'] }], { gate: R.gate }));
    const b = sid(w, id, 'B');
    await finish(w, id, 'C', ['c.txt', 'x']);
    await until(() => row(w, id).job!.checking?.task === 'C' && row(w, id).job!.merged.includes('C'), 30_000);   // checking is saved before the merge; wait for C to be merged and held in its check
    await finish(w, id, 'A', ['a.txt', 'x']);
    expect(row(w, id).job!.merged).toEqual(['C']);
    expect(hasTrust(w, b)).toBe(false);
    fs.rmSync(`${R.hold}.hold`);
    await askedQuestion(w.store, b, 'trust', 30_000);
    expect(merged(w, id)).toEqual(['C', 'A']);
  });

  it('a chat message to a merged task starts at once, makes no second merge, and its edit shows in the words at Merge', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }]));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await settledAll(w, id, 'A');
    const a = sid(w, id, 'A');
    expect((await w.say(a, 'more')).status).toBe(200);
    await w.settled(a, 2);
    fs.writeFileSync(path.join(dirOf(w, id, 'A'), 'late.txt'), 'x');
    expect(merged(w, id)).toEqual(['A']);
    expect(g(row(w, id).job!.runBranch!.dir, 'log', '--merges', '--format=%s')).toBe('parallel: merge A');
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(200);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).job!.words).toContain('A has edits after its merge. They did not land.');
  });
});

describe('stop and close', () => {
  it('stop all cancels a waiting task; Merge lands the rest and the task never ran', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    const [a, b] = [sid(w, id, 'A'), sid(w, id, 'B')];
    await until(() => notes(w, b, WAITING).length > 0, 30_000);
    await askedQuestion(w.store, a, 'trust', 30_000);
    await post(w, id, 'stop');
    await until(() => notes(w, b, STOPPED).length > 0, 30_000);
    await post(w, id, 'stop');
    await until(() => lastStatus(w, a) === 'idle' && lastStatus(w, b) === 'idle', 30_000);
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(200);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).job!.notMerged).toEqual(expect.arrayContaining([{ name: 'A', why: 'never ran' }, { name: 'B', why: 'never ran' }]));
  });

  it('stop during a slow catch-up install stops the task before it starts', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.inst`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => lines(R.ilog).includes('copy-2:true'), 30_000);
    await post(w, id, 'stop');
    await until(() => notes(w, sid(w, id, 'B'), STOPPED).length > 0, 30_000);
    fs.rmSync(`${R.hold}.inst`);
  });

  it('a server close during a held catch-up install returns in time', async () => {
    const dir = tmpDir();
    const w = await bootLoop(turns(), { store: openStore(path.join(tmpDir(), 'reins.db')), dir });
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.inst`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => lines(R.ilog).includes('copy-2:true'), 30_000);
    const t0 = Date.now();
    await w.srv.close();
    expect(Date.now() - t0).toBeLessThan(20_000);
    fs.rmSync(`${R.hold}.inst`);
  });
});

describe('merge and clean while the lane works', () => {
  it('Merge and Clean get 409 during a check', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.hold`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }], { gate: R.gate }));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => row(w, id).job!.checking?.task === 'A' && lines(R.log).length > 0, 30_000);
    const m = await post(w, id, 'merge');
    expect([m.status, m.json.error]).toEqual([409, CHECK]);
    w.store.patchParallel(id, { phase: 'failed' });
    const c = await post(w, id, 'clean');
    expect([c.status, c.json.error]).toEqual([409, CHECK]);
    fs.rmSync(`${R.hold}.hold`);
    await until(() => !row(w, id).job!.checking, 30_000);
  });

  it('ended is false while the lane checks', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.hold`, '');
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }], { gate: R.gate }));
    await finish(w, id, 'A', ['a.txt', 'x']);
    await until(() => row(w, id).job!.checking?.task === 'A' && lines(R.log).length > 0, 30_000);
    expect(await endedOf(w, id)).toBe(false);
    fs.rmSync(`${R.hold}.hold`);
    await until(() => !row(w, id).job!.checking, 30_000);
    await vi.waitFor(async () => expect(await endedOf(w, id)).toBe(true), { timeout: 30_000 });
  });

  it('Merge with a finished task not landed kicks the lane, answers 409, and the next Merge works', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }]));
    w.store.patchParallel(id, { phase: 'merging' }); // the idle row finds no lane phase: A ends unlanded
    await finish(w, id, 'A', ['a.txt', 'x']);
    expect(merged(w, id)).toEqual([]);
    w.store.patchParallel(id, { phase: 'failed' });
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(409);
    expect(m.json.error).toContain('A finished task has not landed yet');
    await settledAll(w, id, 'A');
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(phaseIs(w, id, 'done'), 60_000);
  });

  it('Clean after a land removes .run and the branches', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['a.txt'] }]));
    const job = row(w, id).job!;
    await finish(w, id, 'A', ['a.txt', 'x']);
    await settledAll(w, id, 'A');
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(phaseIs(w, id, 'done'), 60_000);
    expect((await post(w, id, 'clean')).status).toBe(200);
    expect(fs.existsSync(job.runBranch!.dir)).toBe(false);
    expect(g(R.repo, 'branch', '--list', 'par-*')).toBe('');
  });

  it('Clean after an undo keeps the undone task on disk', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const id = await begin(w, R, spec(R, [{ name: 'A', files: ['bad.txt'] }], { gate: R.gate }));
    await finish(w, id, 'A', ['bad.txt', 'x']);
    await until(() => row(w, id).job!.notMerged.some((x) => x.name === 'A' && x.why === 'check failed, undone'), 30_000);
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(phaseIs(w, id, 'done'), 60_000);
    const dirA = dirOf(w, id, 'A');
    await post(w, id, 'clean');
    expect(fs.existsSync(dirA)).toBe(true);
  });
});

describe('restart', () => {
  it('a kill during a check: the check runs again, the tip keeps the merge', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop(turns(), { store: openStore(file), dir });
    ceiling(w1, 3);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.hold`, '');
    const id = await begin(w1, R, spec(R, [{ name: 'A', files: ['a.txt'] }], { gate: R.gate }));
    await finish(w1, id, 'A', ['a.txt', 'x']);
    await until(() => row(w1, id).job!.checking?.task === 'A' && lines(R.log).length > 0, 30_000);
    await w1.srv.close();
    w1.store.close();
    fs.rmSync(`${R.hold}.hold`);
    const w2 = await bootLoop([], { store: openStore(file), dir, provider: w1.fake });
    await until(() => row(w2, id).job!.checking === undefined && lines(R.log).length === 2, 30_000);
    expect(merged(w2, id)).toEqual(['A']);
    expect(g(row(w2, id).job!.runBranch!.dir, 'log', '--merges', '--format=%s')).toBe('parallel: merge A');
  });

  it('a kill with an ended, unlanded task: the restart lands it', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop(turns(), { store: openStore(file), dir });
    ceiling(w1, 3);
    const R = repoWith();
    const id = await begin(w1, R, spec(R, [{ name: 'A', files: ['a.txt'] }]));
    w1.store.patchParallel(id, { phase: 'merging' });
    await finish(w1, id, 'A', ['a.txt', 'x']);
    w1.store.patchParallel(id, { phase: 'running' });
    await w1.srv.close();
    w1.store.close();
    const w2 = await bootLoop([], { store: openStore(file), dir, provider: w1.fake });
    await until(() => merged(w2, id).includes('A'), 30_000);
  });

  it('a kill with a queued task: it reads unstarted, and Resume all starts it with ready', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop(turns(), { store: openStore(file), dir });
    ceiling(w1, 3);
    const R = repoWith();
    const id = await begin(w1, R, spec(R, [{ name: 'A' }, { name: 'B', needs: ['A'] }]));
    await until(() => notes(w1, sid(w1, id, 'B'), WAITING).length > 0, 30_000);
    await askedQuestion(w1.store, sid(w1, id, 'A'), 'trust', 30_000);
    await w1.srv.close();
    w1.store.close();
    const w2 = await bootLoop([], { store: openStore(file), dir, provider: w1.fake });
    const b = sid(w2, id, 'B');
    const listed = () => w2.api('GET', '/api/parallel').then((r) => r.json.runs.find((x: { id: string }) => x.id === id));
    expect((await listed()).unstarted).toContain('B');
    expect((await post(w2, id, 'resume')).json.results.find((x: { name: string }) => x.name === 'B').result).toBe('resumed');
    await until(() => notes(w2, b, WAITING).length > 1, 30_000);
    expect(hasTrust(w2, b)).toBe(false);
    await finish(w2, id, 'A', ['a.txt', 'x']);
    await askedQuestion(w2.store, b, 'trust', 30_000);
    expect(fs.existsSync(path.join(dirOf(w2, id, 'B'), 'a.txt'))).toBe(true);
  });
});
