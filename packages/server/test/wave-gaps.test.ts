// Pipeline speed S3 T10b gaps: the planner's job slot, a runner's group caps, and a planner whose model call fails. Real HTTP, the fake Messages server behind the real loop, toy runner.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { until } from './helpers.js';
import { bootLoop, cleanup, openQuestions, toyRunnerInHome, tmpDir } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
/** The planner's turn is still going when the test has looked. `on` keeps it for the planner (the first reply that fits is taken). */
const PLANNER = 'You are its planner';
const HELD = { ...TURNS, on: PLANNER, hangMs: 60_000 };
/** A model call the provider refuses for good (a 400): the planner's turn fails. */
const DEAD = { on: PLANNER, status: 400, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }) };
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo. `chk.mjs` is the merge check: red for each of the three files that holds "bad". `slow.mjs <file> <dir>` waits while `<dir>/<file>` exists. */
function repoWith() {
  const base = loopTmp('wave-gaps-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'chk.mjs'), [
    'import fs from "node:fs";',
    'for (const f of ["bad.txt", "a.txt", "b.txt"]) if (fs.existsSync(f) && fs.readFileSync(f, "utf8") === "bad") { console.log("TOY-FAIL " + f); process.exitCode = 1; }',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'one.mjs'), 'import fs from "node:fs"; if (fs.readFileSync(process.argv[2], "utf8") === "bad") { console.log("still red"); process.exitCode = 1; }');
  fs.writeFileSync(path.join(repo, 'slow.mjs'), [
    'import fs from "node:fs";',
    'const hold = process.argv[3] + "/" + process.argv[2];',
    'const run = () => { if (fs.readFileSync(process.argv[2], "utf8") === "bad") { console.log("still red"); process.exitCode = 1; } };',
    'if (fs.existsSync(hold)) { const i = setInterval(() => { if (!fs.existsSync(hold)) { clearInterval(i); run(); } }, 50); } else run();',
  ].join('\n'));
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const hold = path.join(base, 'hold');
  fs.mkdirSync(hold);
  return { base, repo, hold, gate: `${NODE} chk.mjs` };
}
type R = ReturnType<typeof repoWith>;

/** A user runner `toy-runner` that suggests `slow: 1`, and puts each failed file in group `slow`, run by `slow.mjs` (held by a file in `hold`). */
function slowInHome(dir: string, hold: string): void {
  const mod = path.join(dir, 'mods', 'toy-runner');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-runner', kind: 'runner', version: '1.0.0', label: 'Toy runner', main: 'index.js' }));
  fs.writeFileSync(path.join(mod, 'index.js'), `export default function (api) { api.registerRunner({
  failed: (out) => out.split('\\n').filter((l) => l.startsWith('TOY-FAIL ')).map((l) => l.slice(9).trim()),
  one: (file) => ${JSON.stringify(`${NODE} slow.mjs `)} + file + ${JSON.stringify(` "${hold}"`)},
  jobs: (files) => files.map((file) => ({ file, group: 'slow' })),
  suggests: { slow: 1 },
}); }\n`);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-runner': hashFiles(readFolder(mod, 'toy-runner')) }));
}

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const ceiling = (w: World, n: number) => w.store.putSetting('jobs.ceiling', { pct: 0, min: n, max: n });
const lastStatus = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const phaseIs = (w: World, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const why = (w: World, id: string, name: string) => row(w, id).job!.notMerged.find((x) => x.name === name)?.why;

type Seen = { running: Array<{ name: string; group?: string }>; waiting: Array<{ name: string; group?: string }> };
/** The queue as GET /api/jobs shows it. Each call starts a read and answers with the last one, so it suits `until`. */
function jobsOf(w: World) {
  let cur: Seen = { running: [], waiting: [] };
  return () => { void w.api('GET', '/api/jobs').then((r) => { cur = r.json as Seen; }, () => { /* the server is closed */ }); return cur; };
}

async function begin(w: World, R: R, names: string[], extra: Record<string, unknown> = {}) {
  const spec = { title: 'T', gate: R.gate, approve: 'fence', ...extra, tasks: names.map((name) => ({ name, playbook: 'a.reins.md', files: ['bad.txt'] })) };
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  return id;
}
/** The task writes its files; its run ends (a fence answers the trust question itself). */
async function work(w: World, id: string, name: string, files: Record<string, string>) {
  const s = sid(w, id, name);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(w, id, name), f), text);
  await until(() => w.rows(s, 'run_finished').length > 0 && lastStatus(w, s) === 'idle', 30_000);
}
const noQuestion = (w: World, id: string) => { for (const t of row(w, id).tasks) expect(openQuestions(w.store.readLog(t.sessionId)).filter((q) => q.kind !== 'trust')).toEqual([]); };

describe('the planner turn and its slot', () => {
  it('a running planner turn is a running job, and its slot counts against the ceiling', async () => {
    const dir = tmpDir();
    toyRunnerInHome(dir);
    const w = await bootLoop([], { dir });
    w.fake.push(HELD, TURNS, TURNS, TURNS); // the planner (held); A, B, then B again
    ceiling(w, 4);
    w.store.putSetting('jobs.fixTries', 0);
    w.store.putSetting('jobs.redirects', 1);
    const R = repoWith();
    const id = await begin(w, R, ['A', 'B']);
    await work(w, id, 'A', { 'bad.txt': 'bad' });
    const ask = jobsOf(w);
    await until(() => ask().running.some((j) => j.name === 'A planner'), 30_000);
    // B's first turn must be over: a message sent while it still runs is a card in that turn, not a new turn that needs a slot (slow CI hit this).
    await until(() => w.store.readLog(sid(w, id, 'B')).some((r) => r.type === 'run_finished') && lastStatus(w, sid(w, id, 'B')) === 'idle', 30_000);
    ceiling(w, 1);
    expect((await w.say(sid(w, id, 'B'), 'again')).status).toBe(200);
    await until(() => ask().waiting.some((j) => j.name === 'B'), 30_000);
    expect(ask().running.some((j) => j.name === 'A planner')).toBe(true);
    expect(ask().running.some((j) => j.name === 'B')).toBe(false);
  });
});

describe('a runner\'s group caps', () => {
  const heavy = (v: Seen['running']) => v.filter((j) => j.group === 'slow');
  /** A fails two files, each held; the check runs them alone in group `slow`. */
  async function twoHeld(setting?: Record<string, number>) {
    const dir = tmpDir();
    const R = repoWith();
    slowInHome(dir, R.hold);
    const w = await bootLoop([TURNS, TURNS], { dir });
    ceiling(w, 4);
    w.store.putSetting('jobs.fixTries', 0);
    w.store.putSetting('jobs.redirects', 0);
    if (setting) w.store.putSetting('jobs.groups', setting);
    for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(R.hold, f), '');
    const id = await begin(w, R, ['A'], { runner: 'toy-runner' });
    await work(w, id, 'A', { 'a.txt': 'bad', 'b.txt': 'bad' });
    return { w, R, id, ask: jobsOf(w) };
  }

  it('the suggestion alone: two jobs in the group never run at once', async () => {
    const { w, R, id, ask } = await twoHeld();
    await until(() => heavy(ask().running).length === 1 && heavy(ask().waiting).length === 1, 15_000);
    const first = heavy(ask().running)[0]!.name.endsWith('a.txt') ? 'a.txt' : 'b.txt';
    const second = first === 'a.txt' ? 'b.txt' : 'a.txt';
    fs.rmSync(path.join(R.hold, first));
    await until(() => heavy(ask().running).length === 1 && heavy(ask().running)[0]!.name.endsWith(second) && heavy(ask().waiting).length === 0, 15_000);
    fs.rmSync(path.join(R.hold, second));
    await until(() => why(w, id, 'A') === 'check failed, undone', 30_000);
  });

  it('the owner\'s jobs.groups overrides the suggestion', async () => {
    const { R, ask } = await twoHeld({ slow: 2 });
    await until(() => heavy(ask().running).length === 2 && heavy(ask().waiting).length === 0, 15_000);
    for (const f of ['a.txt', 'b.txt']) fs.rmSync(path.join(R.hold, f));
  });
});

describe('a planner whose engine dies', () => {
  it('the task fails with words, no question is left open, and no planner job is left', async () => {
    const dir = tmpDir();
    toyRunnerInHome(dir);
    const w = await bootLoop([], { dir });
    w.fake.push(DEAD, TURNS, TURNS); // the planner's call fails; the task answers plainly
    ceiling(w, 4);
    w.store.putSetting('jobs.fixTries', 0);
    w.store.putSetting('jobs.redirects', 1);
    const R = repoWith();
    const id = await begin(w, R, ['A']);
    await work(w, id, 'A', { 'bad.txt': 'bad' });
    await until(() => (why(w, id, 'A') ?? '').startsWith('failed'), 60_000);
    expect(why(w, id, 'A')).toBe('failed: the planner gave no direction');
    noQuestion(w, id);
    const ask = jobsOf(w);
    await until(() => ask().running.every((j) => j.name !== 'A planner') && ask().waiting.every((j) => j.name !== 'A planner'), 10_000);
  });
});
