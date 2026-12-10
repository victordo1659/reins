// Pipeline speed S3 T10b: the fix loop and the planner redirect through the server, over real HTTP with the fake Messages server behind the real loop, and a toy runner.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MachineSample } from '../src/job-limits.js';
import { until, type LoopTurn } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, toyRunnerInHome, tmpDir } from './http-helpers.js';
import { write } from './cli-fake.js';
import { loopTmp } from './loop-harness.js';
import { openStore, type Store } from '../src/store.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS: LoopTurn = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
/** A reply for the request whose last user text holds `on` (the first queued reply that fits is taken, so the most specific `on` goes first). */
const writes = (on: string, file: string, text: string): LoopTurn => ({ ...TURNS, on, tools: [write(file, text)] });
const FIXED = writes('Your earlier approach', 'bad.txt', 'ok');
const PLANS: LoopTurn = { on: 'You are its planner', text: 'DIRECTION: write ok into bad.txt\nREASON: the check reads it\nREINS: done' };

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo. `chk.mjs` is the merge check: it is red while bad.txt holds "bad". */
function repoWith() {
  const base = loopTmp('wave-redirect-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  // With a path argument the check counts its runs in `<path>.count` and waits while `<path>.<n>` exists, so a test holds the nth run.
  fs.writeFileSync(path.join(repo, 'chk.mjs'), [
    'import fs from "node:fs";',
    'const hold = process.argv[2]; let n = 0;',
    'if (hold) { const c = hold + ".count"; n = (fs.existsSync(c) ? Number(fs.readFileSync(c, "utf8")) : 0) + 1; fs.writeFileSync(c, String(n)); }',
    'const run = () => { if (fs.existsSync("bad.txt") && fs.readFileSync("bad.txt", "utf8") === "bad") { console.log("TOY-FAIL bad.txt"); process.exitCode = 1; } };',
    'const h = hold + "." + n;',
    'if (hold && fs.existsSync(h)) { const i = setInterval(() => { if (!fs.existsSync(h)) { clearInterval(i); run(); } }, 50); } else run();',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'one.mjs'), 'import fs from "node:fs"; if (fs.readFileSync(process.argv[2], "utf8") === "bad") { console.log("still red"); process.exitCode = 1; }');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const hold = path.join(base, 'hold');
  return { base, repo, hold, gate: `${NODE} chk.mjs`, heldGate: `${NODE} chk.mjs "${hold}"` };
}
type R = ReturnType<typeof repoWith>;

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const ceiling = (w: World, n: number) => w.store.putSetting('jobs.ceiling', { pct: 0, min: n, max: n });
const tries = (w: World, fixTries: number, redirects: number) => { w.store.putSetting('jobs.fixTries', fixTries); w.store.putSetting('jobs.redirects', redirects); };
const lastStatus = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const phaseIs = (w: World, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const post = (w: World, id: string, action: string) => w.api('POST', `/api/parallel/${id}/${action}`, { body: {} });
const texts = (w: World, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const hasText = (w: World, s: string, part: string) => texts(w, s).some((t) => t.includes(part));
const why = (w: World, id: string, name: string) => row(w, id).job!.notMerged.find((x) => x.name === name)?.why;

type Opts = { fence?: boolean; sessionAuto?: boolean; names?: string[]; extra?: Record<string, unknown>; when?: LoopTurn[]; machine?: { read(): MachineSample }; store?: Store; dir?: string; provider?: World['fake'] };
/** A world with the toy runner and a fake provider that answers by `when` (each reply three times, as a test may ask for it again), then plainly. A restart passes the store, dir and provider it already has. */
async function world(o: Opts = {}) {
  const when = o.when ?? [FIXED, PLANS];
  const turns = o.provider ? [] : [...when, ...when, ...when, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS];
  const dir = o.dir ?? tmpDir();
  toyRunnerInHome(dir);
  const w = await bootLoop(turns, { dir, ...(o.provider ? { provider: o.provider } : {}), ...(o.store ? { store: o.store } : {}), ...(o.machine ? { machine: o.machine } : {}) });
  ceiling(w, 4);
  return w;
}
async function begin(w: World, R: R, o: Opts = {}) {
  const names = o.names ?? ['A'];
  const spec = { title: 'T', gate: R.gate, ...(o.fence ? { approve: 'fence' } : {}), ...o.extra, tasks: names.map((name) => ({ name, playbook: 'a.reins.md', files: ['bad.txt'] })) };
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  if (o.sessionAuto) w.store.putSetting('autoApprove', true);
  return id;
}
/** The task writes its edit, its trust is answered when asked, and its run ends. */
async function work(w: World, id: string, name: string, text: string) {
  const s = sid(w, id, name);
  fs.writeFileSync(path.join(dirOf(w, id, name), 'bad.txt'), text);
  // under a fence or session auto the trust question is answered by the session itself
  const trust = () => openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust');
  await until(() => !!trust() || w.rows(s, 'run_finished').length > 0, 30_000);
  const q = trust();
  if (q) await w.answer(s, q.id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0 && lastStatus(w, s) === 'idle', 30_000);
}
const plannerOf = (w: World, id: string) => row(w, id).job!.fix!.A!.planner!;

describe('the fix loop', () => {
  it('a red check sends the failure to the same coder, and a fix that writes the file lands', async () => {
    const w = await world();
    const R = repoWith();
    const id = await begin(w, R, { extra: { runner: 'toy-runner' } });
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await until(() => hasText(w, a, 'fix try 1 of 3.'), 30_000); // F2: the default cap is 3 rounds
    expect(texts(w, a).find((t) => t.includes('fix try 1 of 3.'))).toContain('still red');
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
    expect(row(w, id).job!.notMerged).toEqual([]);
    expect(w.rows(a, 'question').filter((r) => (r.data as { kind?: string }).kind !== 'trust')).toEqual([]);
  });

  it('both limits 0: the task stays undone and nothing is sent', async () => {
    const w = await world();
    tries(w, 0, 0);
    const R = repoWith();
    const id = await begin(w, R);
    await work(w, id, 'A', 'bad');
    await until(() => why(w, id, 'A') === 'check failed, undone', 30_000);
    expect(texts(w, sid(w, id, 'A'))).toEqual([]);
  });

  it('Stop all during the wait keeps the fix out, and Resume all sends it', async () => {
    const w = await world();
    const R = repoWith();
    const id = await begin(w, R);
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await until(() => hasText(w, a, 'fix try 1 of 3.'), 30_000);
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
    expect(row(w, id).job!.halted).toBeUndefined();
    await post(w, id, 'stop');
    expect(row(w, id).job!.halted).toBe(true);
    expect((await post(w, id, 'resume')).status).toBe(200);
    expect(row(w, id).job!.halted).toBe(false);
  });

  it('Stop all while the second check is held: it comes back red, and no further fix and no planner follow', async () => {
    const w = await world({ when: [writes('fix try', 'try.txt', 'x'), PLANS] }); // the fix changes a file, but not bad.txt
    tries(w, 2, 1);
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.2`, '');
    const id = await begin(w, R, { extra: { gate: R.heldGate, runner: 'toy-runner' } }); // with a runner a red check is re-run alone, not as a second whole gate
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await until(() => hasText(w, a, 'fix try 1 of 2'), 30_000);
    await until(() => row(w, id).job!.checking?.task === 'A' && fs.existsSync(`${R.hold}.count`) && fs.readFileSync(`${R.hold}.count`, 'utf8') === '2', 30_000);
    await post(w, id, 'stop');
    expect(row(w, id).job!.halted).toBe(true);
    fs.rmSync(`${R.hold}.2`);
    await until(() => why(w, id, 'A') === 'check failed, undone', 30_000);
    for (let i = 0; i < 25; i++) await w.api('GET', '/api/jobs'); // round trips for the lane to act, if it would
    expect(texts(w, a).filter((t) => t.includes('fix try'))).toHaveLength(1);
    expect(row(w, id).job!.fix?.A).toMatchObject({ tries: 1, redirects: 0 });
    expect(row(w, id).tasks.map((t) => t.name)).toEqual(['A']);
  });

  it('Stop all while the first check is held: it comes back red, the task is undone and no fix is sent', async () => {
    const w = await world();
    const R = repoWith();
    fs.writeFileSync(`${R.hold}.1`, '');
    const id = await begin(w, R, { extra: { gate: R.heldGate } });
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await until(() => row(w, id).job!.checking?.task === 'A' && fs.existsSync(`${R.hold}.count`), 30_000);
    await post(w, id, 'stop');
    fs.rmSync(`${R.hold}.1`);
    await until(() => why(w, id, 'A') === 'check failed, undone', 30_000);
    for (let i = 0; i < 25; i++) await w.api('GET', '/api/jobs');
    expect(texts(w, a)).toEqual([]);
    expect(row(w, id).job!.fix).toBeUndefined();
  });
});

describe('the planner redirect', () => {
  it('a fence runs it: a read-only session in run.tasks, not job.tasks, its direction goes to the coder, the fix lands', async () => {
    const w = await world();
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R, { fence: true });
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await until(() => row(w, id).job!.fix?.A?.planner !== undefined, 30_000);
    plannerOf(w, id);
    expect(row(w, id).tasks.map((t) => t.name)).toContain('A planner');
    expect(row(w, id).job!.tasks.map((t) => t.name)).not.toContain('A planner');
    expect(w.store.getSetting('autoApprove')).toBeUndefined();   // the fence covers the planner, not the global switch
    await until(() => hasText(w, a, 'Your earlier approach'), 30_000);
    expect(texts(w, a).find((t) => t.includes('Your earlier approach'))).toContain('write ok into bad.txt');
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
    const runs = path.join(w.dir, 'runs');
    expect(fs.readdirSync(runs).some((f) => fs.readFileSync(path.join(runs, f), 'utf8').includes('mode: read-only'))).toBe(true);
    expect(openQuestions(w.store.readLog(a)).filter((q) => q.kind === 'gate')).toEqual([]);
  });

  it('without a fence or auto it asks on the task session, Request changes sends the text, and the planner has autoApprove off', async () => {
    const w = await world();
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R);
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    const q = await askedQuestion(w.store, a, 'gate', 30_000);
    expect(q.detail).toContain('write ok into bad.txt');
    expect(w.store.getSetting('autoApprove')).toBeUndefined();
    await w.answer(a, q.id, 'changes Your earlier approach is wrong, write ok');
    await until(() => hasText(w, a, 'write ok'), 30_000);
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
  });

  it('Stop on the card fails the task, and a kick does not land it again', async () => {
    const w = await world();
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R);
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await askedQuestion(w.store, a, 'gate', 30_000);
    expect((await w.card(a, '', 'stop')).status).toBe(200);
    await until(() => why(w, id, 'A') === 'failed: stopped by you', 30_000);
    await post(w, id, 'resume');
    await until(() => lastStatus(w, a) === 'idle', 30_000);
    expect(row(w, id).job!.merged).toEqual([]);
    expect(why(w, id, 'A')).toBe('failed: stopped by you');
  });

  it('a restart while the card is open: it is asked again, and Approve sends the direction', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const w1 = await world({ dir, store: openStore(file) });
    tries(w1, 0, 1);
    const R = repoWith();
    const id = await begin(w1, R);
    const a = sid(w1, id, 'A');
    await work(w1, id, 'A', 'bad');
    await askedQuestion(w1.store, a, 'gate', 30_000);
    await w1.srv.close();
    w1.store.close();
    const w2 = await world({ dir, store: openStore(file), provider: w1.fake });
    await until(() => w2.rows(a, 'question').filter((r) => (r.data as { kind?: string }).kind === 'gate').length === 2, 30_000);
    const open = openQuestions(w2.store.readLog(a)).filter((q) => q.kind === 'gate');
    expect(open).toHaveLength(1);
    await w2.answer(a, open[0]!.id, 'approve');
    await until(() => hasText(w2, a, 'Your earlier approach'), 30_000);
    await until(() => row(w2, id).job!.merged.includes('A'), 30_000);
  });

  it('REINS: blocked from the planner under a fence: no question is left open, and the task fails with words', async () => {
    const w = await world({ when: [{ on: 'You are its planner', text: 'REINS: blocked: x' }] });
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R, { fence: true });
    await work(w, id, 'A', 'bad');
    await until(() => (why(w, id, 'A') ?? '').startsWith('failed'), 60_000);
    expect(why(w, id, 'A')).toBe('failed: the planner gave no direction');
    expect(row(w, id).job!.fix!.A!.state).toBeUndefined();
    for (const t of row(w, id).tasks) expect(openQuestions(w.store.readLog(t.sessionId)).filter((q) => q.kind !== 'trust')).toEqual([]);
  });

  it('a task named "A planner" does not take its planner\'s name', async () => {
    const w = await world();
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R, { fence: true, names: ['A', 'A planner'] });
    await work(w, id, 'A', 'bad');
    await until(() => row(w, id).job!.fix?.A?.planner !== undefined, 30_000);
    expect(row(w, id).tasks.map((t) => t.name)).toEqual(['A', 'A planner', 'A planner 2']);
  });

  it('a planner prompt with fences, backticks and a control character starts and its reply is read', async () => {
    const w = await world();
    tries(w, 0, 1);
    const R = repoWith();
    fs.writeFileSync(path.join(R.repo, 'chk.mjs'), 'import fs from "node:fs"; if (fs.readFileSync("bad.txt", "utf8") === "bad") { console.log("```\\n~~~\\n\\u0007 TOY-FAIL bad.txt"); process.exitCode = 1; }');
    g(R.repo, 'commit', '-qam', 'noisy');
    const id = await begin(w, R, { fence: true });
    await work(w, id, 'A', 'bad');
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
  });

  it('a planner that gives nothing fails the task; no question stays open', async () => {
    const w = await world({ when: [{ on: 'You are its planner', text: 'REINS: done' }] });
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R, { fence: true });
    await work(w, id, 'A', 'bad');
    await until(() => (why(w, id, 'A') ?? '').startsWith('failed'), 30_000);
    expect(why(w, id, 'A')).toBe('failed: the planner gave no direction');
  });

  it('Merge while the planner runs is 409, and after it ended there is no landing loop', async () => {
    const w = await world({ when: [PLANS] });
    tries(w, 0, 1);
    const R = repoWith();
    const id = await begin(w, R);
    const a = sid(w, id, 'A');
    await work(w, id, 'A', 'bad');
    await askedQuestion(w.store, a, 'gate', 30_000);
    await until(() => row(w, id).job!.fix?.A?.state === 'asking', 30_000);
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(409);
    expect(m.json.error).not.toContain('has not landed yet');
  });
});

describe('start refusals', () => {
  it('an unknown runner and an unknown planner model are 400 at start', async () => {
    const w = await world();
    const R = repoWith();
    const body = (extra: Record<string, unknown>) => ({ cwd: R.repo, spec: { title: 'T', gate: R.gate, ...extra, tasks: [{ name: 'A', playbook: 'a.reins.md' }] } });
    const r1 = await w.api('POST', '/api/parallel/start', { body: body({ runner: 'no-such' }) });
    expect([r1.status, r1.json.error]).toEqual([400, 'No runner "no-such" is installed.']);
    const r2 = await w.api('POST', '/api/parallel/start', { body: body({ plannerModel: 'no-such-provider:nothing' }) });
    expect(r2.status).toBe(400);
    expect(r2.json.error).toContain('planner');
  });
});

describe('the busy machine', () => {
  const busy = (n: number) => { let cur = n; return { read: (): MachineSample => ({ cores: 64, ramGb: 256, freeGb: 256, busyCores: cur, apps: [], caseless: false }), set: (v: number) => { cur = v; } }; };
  const asks = async (w: World) => (await w.api('GET', '/api/jobs')).json.ask;

  it('session auto without a fence: the check starts at once, no question', async () => {
    const m = busy(0);
    const w = await world({ machine: m });
    const R = repoWith();
    const id = await begin(w, R, { sessionAuto: true });
    m.set(63);
    await work(w, id, 'A', 'ok');
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
    expect(await asks(w)).toBeUndefined();
  });

  it('no fence and no auto: the question is asked', async () => {
    const m = busy(0);
    const w = await world({ machine: m });
    const R = repoWith();
    const id = await begin(w, R);
    m.set(63);
    await work(w, id, 'A', 'ok');
    let ask: unknown;
    const end = Date.now() + 30_000; // bounded by time, not a count of GETs: a loaded machine reaches the check slower than 200 round trips
    while (ask === undefined && Date.now() < end) ask = await asks(w);
    expect(ask).toBeDefined();
  });
});
