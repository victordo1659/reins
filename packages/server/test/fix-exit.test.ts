// Pipeline speed S3 T12: the exit test. A toy repo, the fake Messages server, the toy runner and an idle machine (a busy one in run 7). No model spend.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MachineSample } from '../src/job-limits.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, toyRunnerInHome, tmpDir, type LoopWorld } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 120_000 });

const TURNS = { text: 'REINS: done' };
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
// The planner rule comes first: the planner's words also hold "fix try".
const WRITES = [{ has: 'write a-bad', write: { file: 'src/a.txt', text: 'bad' } }, { has: 'write b-ok', write: { file: 'src/b.txt', text: 'ok' } }];
const PLANS = { has: 'new direction 1', text: 'DIRECTION: try x\nREASON: y\nREINS: done' };
const FIXES = { has: 'fix try 1', write: { file: 'src/a.txt', text: 'good' } };
const REDOES = { has: 'Your earlier approach', write: { file: 'src/a.txt', text: 'good' } };

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/**
 * A scratch repo. `chk.mjs <mode> <state> <log>` is the merge check, and it logs one line per run.
 * `scan`: red on each src file that holds "bad"; when none does and `state` names a missing file, it makes the file and fails once on t/x (a flake).
 * `always`: red on the file named by `state`. `subject`: red on src/a.txt when the tip subject is `state`. `one.mjs <file>` re-runs one file: red when it holds "bad". Both write to the log.
 */
function toy() {
  const base = loopTmp('fix-exit-');
  bases.push(base);
  const repo = path.join(base, 'repo'), log = path.join(base, 'log.txt'), once = path.join(base, 'once');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'wa.reins.md'), PLAY.replace('do it', 'write a-bad'));
  fs.writeFileSync(path.join(repo, 'wb.reins.md'), PLAY.replace('do it', 'write b-ok'));
  fs.writeFileSync(path.join(repo, 'chk.mjs'), [
    'import fs from "node:fs"; import { execFileSync } from "node:child_process";',
    'const [mode, state, log] = process.argv.slice(2);',
    'const subject = execFileSync("git", ["log", "-1", "--format=%s"], { encoding: "utf8" }).trim();',
    'const bad = [];',
    'if (mode === "always") bad.push(state);',
    'if (mode === "subject" && subject === state) bad.push("src/a.txt");',
    'if (mode === "scan") {',
    '  for (const f of fs.existsSync("src") ? fs.readdirSync("src") : []) if (fs.readFileSync("src/" + f, "utf8") === "bad") bad.push("src/" + f);',
    '  if (!bad.length && state !== "-" && !fs.existsSync(state)) { fs.writeFileSync(state, "1"); bad.push("t/x"); }',
    '}',
    'for (const f of bad) console.log("TOY-FAIL " + f);',
    'fs.appendFileSync(log, "check " + subject + (bad.length ? " red" : " green") + "\\n");',
    'process.exitCode = bad.length ? 1 : 0;',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'one.mjs'), [
    'import fs from "node:fs";',
    'const f = process.argv[2]; const red = fs.existsSync(f) && fs.readFileSync(f, "utf8") === "bad";',
    `fs.appendFileSync(${JSON.stringify(log)}, "alone " + f + (red ? " red" : " green") + "\\n");`,
    'if (red) { console.log("still red"); process.exitCode = 1; }',
  ].join('\n'));
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const gate = (mode: 'scan' | 'always' | 'subject', state = '-') => `${NODE} chk.mjs ${mode} "${state}" "${log}"`;
  return { base, repo, log, once, gate };
}
type R = ReturnType<typeof toy>;

const row = (w: LoopWorld, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: LoopWorld, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: LoopWorld, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const lastStatus = (w: LoopWorld, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const phaseIs = (w: LoopWorld, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const post = (w: LoopWorld, id: string, action: string) => w.api('POST', `/api/parallel/${id}/${action}`, { body: {} });
const texts = (w: LoopWorld, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const hasText = (w: LoopWorld, s: string, part: string) => texts(w, s).some((t) => t.includes(part));
const why = (w: LoopWorld, id: string, name: string) => row(w, id).job!.notMerged.find((x) => x.name === name)?.why;
const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const words = (w: LoopWorld, id: string) => row(w, id).job!.words ?? '';
const waitsOf = async (w: LoopWorld, id: string) => (await w.api('GET', '/api/parallel')).json.runs.find((x: { id: string }) => x.id === id).waits;
const asks = async (w: LoopWorld) => (await w.api('GET', '/api/jobs')).json.ask;
const tries = (w: LoopWorld, fixTries: number, redirects: number) => { w.store.putSetting('jobs.fixTries', fixTries); w.store.putSetting('jobs.redirects', redirects); };
const openIn = (w: LoopWorld, id: string) => row(w, id).tasks.flatMap((t) => openQuestions(w.store.readLog(t.sessionId)));
const answerRows = (w: LoopWorld, id: string) => row(w, id).tasks.flatMap((t) => w.rows(t.sessionId, 'answer'));
const runFiles = (w: LoopWorld) => { const d = path.join(w.dir, 'runs'); return fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')); };

const busy = (n: number) => { let cur = n; return { read: (): MachineSample => ({ cores: 64, ramGb: 256, freeGb: 256, busyCores: cur, apps: [], caseless: false }), set: (v: number) => { cur = v; } }; };

type Opts = { when?: unknown[]; machine?: { read(): MachineSample } };
async function world(o: Opts = {}) {
  const dir = tmpDir();
  toyRunnerInHome(dir);
  // A rule answers every request whose user text holds has (a write rule also writes its file first), as many times as it is asked.
  const rules = (o.when ?? [PLANS, REDOES]) as Array<{ has: string; text?: string; write?: { file: string; text: string } }>;
  const turns = Array.from({ length: 30 }, () => rules.map((r) => ({ on: r.has, text: r.text ?? 'REINS: done', ...(r.write ? { tools: [{ name: 'Read', input: { file_path: r.write.file } }, { name: 'Write', input: { file_path: r.write.file, content: r.write.text } }] } : {}) }))).flat();
  const w = await bootLoop([...turns, ...Array.from({ length: 30 }, () => TURNS)], { dir, ...(o.machine ? { machine: o.machine } : {}) });
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 4, max: 4 });
  return w;
}
async function begin(w: LoopWorld, R: R, o: { fence?: boolean; gate?: string; extra?: Record<string, unknown>; tasks?: Array<Record<string, unknown>> } = {}) {
  const tasks = (o.tasks ?? [{ name: 'A', files: ['src/a.txt'] }]).map((t) => ({ playbook: 'a.reins.md', ...t }));
  const spec = { title: 'T', gate: o.gate ?? R.gate('scan'), runner: 'toy-runner', ...(o.fence ? { approve: 'fence' } : {}), ...o.extra, tasks };
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  return id;
}
/** The task writes its file and its run ends. A trust question, when one is asked, is answered by hand. */
async function work(w: LoopWorld, id: string, name: string, text: string, file = `src/${name.toLowerCase()}.txt`) {
  const s = sid(w, id, name);
  const at = path.join(dirOf(w, id, name), file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
  const trust = () => openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust');
  await until(() => !!trust() || w.rows(s, 'run_finished').length > 0, 30_000);
  const q = trust();
  if (q) await w.answer(s, q.id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0 && lastStatus(w, s) === 'idle', 30_000);
}
const merged = (w: LoopWorld, id: string, name: string) => () => row(w, id).job!.merged.includes(name);

describe('the fix loop and the redirect, seven runs', () => {
  it('1 fixed with no owner step: red, undone, fix try 1 with the output quoted as data, merged again, green, B lands, auto-land done', async () => {
    const w = await world({ when: [...WRITES, PLANS, FIXES] });
    const R = toy();
    tries(w, 2, 2);
    const trail: string[] = [];
    const see = (s: string) => trail.push(s);
    // A's first turn writes "bad" itself and B needs A, so the order of the checks is fixed
    const id = await begin(w, R, { fence: true, tasks: [{ name: 'A', playbook: 'wa.reins.md', files: ['src/a.txt'] }, { name: 'B', playbook: 'wb.reins.md', needs: ['A'], files: ['src/b.txt'] }] });
    const a = sid(w, id, 'A');
    await until(() => hasText(w, a, 'fix try 1 of 2'), 30_000);
    see(`fix message quoted as data: ${texts(w, a).find((t) => t.includes('fix try 1 of 2'))!.includes('quoted as data')}`);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    see(`phase ${row(w, id).phase}, gate ${row(w, id).job!.gateResult}`);
    for (const l of lines(R.log)) see(l);
    see(`merged ${row(w, id).job!.merged.join(',')}, notMerged ${row(w, id).job!.notMerged.length}`);
    see(`open questions ${openIn(w, id).length}`);
    see(`answers without by ${answerRows(w, id).filter((r) => !(r.data as { by?: string }).by).length}`);

    expect(trail).toEqual([
      'fix message quoted as data: true',
      'phase done, gate pass',
      'check parallel: merge A red',
      'alone src/a.txt red',
      'check parallel: merge A green',
      'check parallel: merge B green',
      'merged A,B, notMerged 0',
      'open questions 0',
      'answers without by 0',
    ]);
  });

  it('2 flake: red once, passes alone, lands as flaky with no fix message', async () => {
    const w = await world();
    const R = toy();
    const id = await begin(w, R, { gate: R.gate('scan', R.once) });
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'ok');
    await until(() => !!row(w, id).job!.flaky, 30_000);
    expect(row(w, id).job!.flaky).toEqual({ A: ['t/x'] });
    expect(texts(w, a)).toEqual([]);
    await until(() => words(w, id).includes('flaky: t/x (A)'), 30_000);
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).job!.gateResult).toBe('pass');
  });

  it('3 accepted: a failure listed in expectFail lands with no alone job', async () => {
    const w = await world();
    const R = toy();
    const id = await begin(w, R, { gate: R.gate('always', 't/y'), extra: { expectFail: [{ file: 't/y', reason: 'known' }] } });
    await work(w, id, 'A', 'ok');
    await until(() => !!row(w, id).job!.accepted, 30_000);
    expect(row(w, id).job!.accepted).toEqual({ 't/y': 'known' });
    expect(lines(R.log).filter((l) => l.startsWith('alone'))).toEqual([]);
    await until(() => words(w, id).includes('accepted failure: t/y: known'), 30_000);
  });

  it('4 redirect with auto on: the planner is read-only, the coder gets the direction on its own model, no question is opened', async () => {
    const w = await world();
    tries(w, 1, 2);
    const R = toy();
    const id = await begin(w, R, { fence: true });
    const a = sid(w, id, 'A');
    const before = w.store.getSession(a)!.model;
    await work(w, id, 'A', 'bad');
    await until(() => hasText(w, a, 'try x'), 30_000);
    await until(merged(w, id, 'A'), 30_000);
    expect(runFiles(w).some((f) => f.includes('mode: read-only'))).toBe(true);
    expect(openIn(w, id)).toEqual([]);
    expect(w.store.getSession(a)!.model).toBe(before);
    expect(row(w, id).tasks.map((t) => t.name)).toEqual(['A', 'A planner']);
  });

  for (const [label, answer, wanted] of [['Approve', 'approve', 'try x'], ['Request changes', 'changes my way', 'my way']] as const) {
    it(`5 redirect with auto off, ${label}: one gate card on the task, another task lands meanwhile`, async () => {
      const w = await world();
      tries(w, 1, 2);
      const R = toy();
      const id = await begin(w, R, { tasks: [{ name: 'A', files: ['src/a.txt'] }, { name: 'B', files: ['src/b.txt'] }] });
      const a = sid(w, id, 'A');
      await work(w, id, 'A', 'bad');
      const q = await askedQuestion(w.store, a, 'gate', 60_000);
      await work(w, id, 'B', 'ok');
      await until(merged(w, id, 'B'), 30_000);
      expect(merged(w, id, 'A')()).toBe(false);
      await w.answer(a, q.id, answer);
      await until(() => hasText(w, a, wanted), 30_000);
      await until(merged(w, id, 'A'), 30_000);
      expect(w.rows(a, 'question').filter((r) => (r.data as { kind?: string }).kind === 'gate')).toHaveLength(1);
    });
  }

  it('6 failed: A is failed, C waits for it, B lands, and Stop all then Merge lands B on main', async () => {
    const w = await world({ when: [PLANS, ...WRITES] });
    tries(w, 1, 1);
    w.store.putSetting('jobs.stall', 0);   // W34 P2b: the same red three times would end it as stalled; this run is about the one try and the one redirect running out
    const R = toy();
    // the check is red whenever A's merge is the tip, so B (which starts on A's merge and keeps A's file) can pass its own check
    const id = await begin(w, R, { fence: true, gate: R.gate('subject', 'parallel: merge A'), tasks: [{ name: 'A', playbook: 'wa.reins.md', files: ['src/a.txt'] }, { name: 'B', playbook: 'wb.reins.md', needs: ['A'], files: ['src/b.txt'] }, { name: 'C', needs: ['A', 'B'], files: ['src/c.txt'] }] });
    await until(() => why(w, id, 'A') === 'failed', 60_000);
    await until(() => merged(w, id, 'B')() && !row(w, id).job!.checking, 30_000);
    expect(await waitsOf(w, id)).toEqual({ C: ['A'] });
    await until(() => words(w, id).includes('A: failed. Tasks that need it wait; the rest goes on.'), 30_000);
    await post(w, id, 'stop');
    await until(() => w.rows(sid(w, id, 'C'), 'note').some((r) => (r.data as { text?: string }).text === 'Stopped before it started.') && lastStatus(w, sid(w, id, 'C')) === 'idle', 30_000);
    const m = await post(w, id, 'merge');
    expect([m.status, m.json.error]).toEqual([200, undefined]);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).phase).toBe('done');
    expect(g(R.repo, 'ls-files', 'src').split('\n')).toEqual(['src/a.txt', 'src/b.txt']);
  });

  it('7 session auto, no fence, busy machine: the check, the alone jobs, the fix turn and the planner start with no question', async () => {
    const m = busy(0);
    const w = await world({ machine: m });
    tries(w, 1, 2);
    const R = toy();
    const id = await begin(w, R, { gate: R.gate('scan', R.once) });
    const a = sid(w, id, 'A');
    // a session in a run is not born with auto: trust is open, auto goes on, then the machine is busy, then the trust is answered by hand
    const q = await askedQuestion(w.store, a, 'trust', 30_000);
    expect((await w.post(a, 'settings', { autoApprove: true })).status).toBe(200);
    m.set(63);
    fs.mkdirSync(path.join(dirOf(w, id, 'A'), 'src'), { recursive: true });
    fs.writeFileSync(path.join(dirOf(w, id, 'A'), 'src', 'a.txt'), 'bad');
    await w.answer(a, q.id, 'y');
    // every round trip asks the jobs route; none may show a question, until the task lands
    const landed = () => merged(w, id, 'A')() && !!row(w, id).job!.flaky;
    for (let i = 0; i < 20_000 && !landed(); i++) expect(await asks(w)).toBeUndefined();
    expect(landed()).toBe(true);
    expect(texts(w, a).some((t) => t.includes('fix try 1 of 1'))).toBe(true);
    expect(row(w, id).job!.fix!.A!.planner).toBeDefined();
    expect(lines(R.log).filter((l) => l.startsWith('alone')).length).toBeGreaterThan(0);
    expect(row(w, id).job!.flaky).toEqual({ A: ['t/x'] });
    expect(openIn(w, id)).toEqual([]);
  });
});
