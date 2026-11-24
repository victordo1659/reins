// Pipeline speed S2 T10: the exit test. A toy repo, four tasks, a held merge check, the fake Messages server and an idle machine. No model spend.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, openQuestions } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 120_000 });

const TURNS = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const WAITING = 'Waiting for a free slot.';
const STOPPED = 'Stopped before it started.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** The check: logs `check start <tip subject>`, then waits for a file named by its place in the log in the go folder, deletes it and exits with the code inside. */
const GATE = [
  'import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";',
  'const [log, go] = process.argv.slice(2);',
  'const subject = execFileSync("git", ["log", "-1", "--format=%s"], { encoding: "utf8" }).trim();',
  'fs.appendFileSync(log, "check start " + subject + "\\n");',
  'const n = fs.readFileSync(log, "utf8").split("\\n").filter(Boolean).length;',
  'const file = path.join(go, String(n));',
  'const i = setInterval(() => {',
  '  if (!fs.existsSync(file)) return;',
  '  clearInterval(i);',
  '  const code = Number(fs.readFileSync(file, "utf8").trim() || 0);',
  '  fs.rmSync(file);',
  '  if (code) console.log("red: " + subject);',
  '  process.exitCode = code;',
  '}, 20);',
  '',
].join('\n');

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

function toy() {
  const base = loopTmp('wave-exit-');
  bases.push(base);
  const repo = path.join(base, 'repo'), go = path.join(base, 'go'), log = path.join(base, 'log.txt');
  fs.mkdirSync(go);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'gate.mjs'), GATE);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { repo, go, log, gate: `${NODE} gate.mjs "${log}" "${go}"` };
}
type R = ReturnType<typeof toy>;

const SPEC_TASKS = [
  { name: 'A', files: ['src/a.txt'] },
  { name: 'B', files: ['src/b.txt'] },
  { name: 'C', needs: ['A', 'B'], files: ['src/c.txt'] },
  { name: 'D', files: ['src/a*'] },
];
const spec = (R: R) => ({ title: 'T', gate: R.gate, tasks: SPEC_TASKS.map((t) => ({ playbook: 'a.reins.md', ...t })) });
const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const post = (w: World, id: string, action: string) => w.api('POST', `/api/parallel/${id}/${action}`, { body: {} });
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const lastStatus = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const hasTrust = (w: World, s: string) => openQuestions(w.store.readLog(s)).some((q) => q.kind === 'trust');
const notes = (w: World, s: string, text: string) => w.rows(s, 'note').filter((r) => (r.data as { text?: string }).text === text);
const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const merged = (w: World, id: string) => row(w, id).job!.merged;
const waitsOf = async (w: World, id: string) => (await w.api('GET', '/api/parallel')).json.runs.find((x: { id: string }) => x.id === id).waits;
const release = (R: R, n: number, code: number) => fs.writeFileSync(path.join(R.go, String(n)), String(code));
const tipLog = (w: World, id: string) => g(row(w, id).job!.runBranch!.dir, 'log', '--first-parent', '--format=%s').split('\n');

async function begin(w: World, R: R) {
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 3, max: 3 });
  w.store.putSetting('jobs.fixTries', 0);
  w.store.putSetting('jobs.redirects', 0);
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: spec(R) } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(() => ['running', 'failed'].includes(row(w, id)?.phase ?? ''), 60_000);
  return id;
}
/** The task's edit, its trust answer, and the wait for its run to end and the session to go idle. */
async function finish(w: World, id: string, name: string, edit: [string, string]) {
  const s = sid(w, id, name);
  const file = path.join(dirOf(w, id, name), edit[0]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, edit[1]);
  await w.answer(s, (await askedQuestion(w.store, s, 'trust', 30_000)).id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0, 30_000);
  await until(() => lastStatus(w, s) === 'idle', 30_000);
}
/** The ceiling holds at every step: the running list never has more than 3. */
async function capped(w: World) {
  const running = (await w.api('GET', '/api/jobs')).json.running as unknown[];
  expect(running.length).toBeLessThanOrEqual(3);
}

describe('a wave of four tasks', () => {
  it('green: D starts during A\'s check, C waits for B, the lane lands in spec order, Merge adds no fifth check', async () => {
    const w = await bootLoop([TURNS, TURNS, TURNS, TURNS]);
    const R = toy();
    const trail: string[] = [];
    const see = (s: string) => trail.push(s);
    const id = await begin(w, R);
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((n) => sid(w, id, n)) as [string, string, string, string];

    // 1: A and B ask for trust; C and D wait
    await askedQuestion(w.store, a, 'trust', 30_000); see('A trust');
    await askedQuestion(w.store, b, 'trust', 30_000); see('B trust');
    await until(() => notes(w, c, WAITING).length > 0 && notes(w, d, WAITING).length > 0, 30_000);
    see(`waits ${JSON.stringify(await waitsOf(w, id))}`);
    see(`C trust ${hasTrust(w, c)}, D trust ${hasTrust(w, d)}`);
    await capped(w);

    // 2: A is written and answered; the lane merges it and its check starts
    await finish(w, id, 'A', ['src/a.txt', 'a']);
    await until(() => row(w, id).job!.checking?.task === 'A' && lines(R.log).length === 1, 30_000);
    see(`merged ${merged(w, id).join(',')}`);
    see(`tip ${tipLog(w, id)[0]}`);
    see(lines(R.log).at(-1)!);
    await capped(w);

    // 3: the check is held; D starts on A's merge
    await askedQuestion(w.store, d, 'trust', 30_000);
    see(`D trust, a.txt ${fs.existsSync(path.join(dirOf(w, id, 'D'), 'src', 'a.txt'))}`);
    await capped(w);

    // 4: B ends while the lane is busy
    await finish(w, id, 'B', ['src/b.txt', 'b']);
    see(`merged ${merged(w, id).join(',')}, checking ${row(w, id).job!.checking?.task}`);
    see(`waits ${JSON.stringify(await waitsOf(w, id))}`);
    await capped(w);

    // 5: A's check goes green; B merges and its check starts
    release(R, 1, 0);
    await until(() => row(w, id).job!.checking?.task === 'B' && lines(R.log).length === 2, 30_000);
    see(`merged ${merged(w, id).join(',')}`);
    see(lines(R.log).at(-1)!);
    await capped(w);

    // 6: check B is held; C starts on both merges
    await askedQuestion(w.store, c, 'trust', 30_000);
    const cdir = dirOf(w, id, 'C');
    see(`C trust, a.txt ${fs.existsSync(path.join(cdir, 'src', 'a.txt'))}, b.txt ${fs.existsSync(path.join(cdir, 'src', 'b.txt'))}`);
    await capped(w);

    // 7: D ends first, then C, with check B still held; then the checks go green
    await finish(w, id, 'D', ['src/a-more.txt', 'd']);
    await finish(w, id, 'C', ['src/c.txt', 'c']);
    see(`merged ${merged(w, id).join(',')}, checking ${row(w, id).job!.checking?.task}`);
    await capped(w);
    for (const n of [2, 3, 4]) release(R, n, 0);
    await until(() => merged(w, id).length === 4 && !row(w, id).job!.checking, 30_000);
    see(`merged ${merged(w, id).join(',')}`);
    see(`lane ${tipLog(w, id).slice(0, 4).reverse().join(' | ')}`);

    // 8: Merge lands the run branch with no fifth check, then Clean
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(() => ['done', 'failed'].includes(row(w, id).phase ?? ''), 60_000);
    see(`phase ${row(w, id).phase}, gate ${row(w, id).job!.gateResult}`);
    see(`main ${g(R.repo, 'ls-files', 'src').split('\n').join(',')}`);
    see(`check starts ${lines(R.log).length}`);
    const folder = row(w, id).job!.folder;
    expect((await post(w, id, 'clean')).status).toBe(200);
    see(`clean ${fs.existsSync(path.join(folder, '.run'))}`);

    expect(trail).toEqual([
      'A trust',
      'B trust',
      'waits {"C":["A","B"],"D":["A"]}',
      'C trust false, D trust false',
      'merged A',
      'tip parallel: merge A',
      'check start parallel: merge A',
      'D trust, a.txt true',
      'merged A, checking A',
      'waits {"C":["B"]}',
      'merged A,B',
      'check start parallel: merge B',
      'C trust, a.txt true, b.txt true',
      'merged A,B, checking B',
      'merged A,B,C,D',
      'lane parallel: merge A | parallel: merge B | parallel: merge C | parallel: merge D',
      'phase done, gate pass',
      'main src/a-more.txt,src/a.txt,src/b.txt,src/c.txt',
      'check starts 4',
      'clean false',
    ]);
  });

  it('red: A is undone, D keeps running and brings A back through its own merge, C waits and Stop all then Merge lands the rest', async () => {
    const w = await bootLoop([TURNS, TURNS, TURNS, TURNS]);
    const R = toy();
    const trail: string[] = [];
    const see = (s: string) => trail.push(s);
    const words = () => row(w, id).job!.words ?? '';
    const id = await begin(w, R);
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((n) => sid(w, id, n)) as [string, string, string, string];

    await askedQuestion(w.store, a, 'trust', 30_000);
    await askedQuestion(w.store, b, 'trust', 30_000);
    await until(() => notes(w, c, WAITING).length > 0, 30_000);
    see(`waits ${JSON.stringify(await waitsOf(w, id))}`);

    // A is merged, its check is held, D starts on it; then both runs of the check go red
    await finish(w, id, 'A', ['src/a.txt', 'a']);
    await until(() => row(w, id).job!.checking?.task === 'A' && lines(R.log).length === 1, 30_000);
    await askedQuestion(w.store, d, 'trust', 30_000);
    see('D trust');
    release(R, 1, 1); release(R, 2, 1);
    await until(() => row(w, id).job!.notMerged.some((x) => x.name === 'A') && !row(w, id).job!.checking, 30_000);
    see(`notMerged ${row(w, id).job!.notMerged.map((x) => `${x.name}: ${x.why}`).join(',')}`);
    see(`merged ${merged(w, id).join(',')}`);
    see(`tip ${tipLog(w, id)[0]}`);
    see(`check starts ${lines(R.log).length}`);
    see(`D ${lastStatus(w, d)}`);
    see(`waits ${JSON.stringify(await waitsOf(w, id))}`);
    await until(() => words().includes('C waits on A'), 30_000);
    see(words().split('\n').filter((l) => l.startsWith('D started') || l.startsWith('C waits')).join(' | '));

    // B lands and passes; D lands and brings A's file back; its check is green
    release(R, 3, 0); release(R, 4, 0);
    await finish(w, id, 'B', ['src/b.txt', 'b']);
    await until(() => merged(w, id).includes('B') && !row(w, id).job!.checking, 30_000);
    await finish(w, id, 'D', ['src/a-more.txt', 'd']);
    await until(() => merged(w, id).includes('D') && !row(w, id).job!.checking, 30_000);
    see(`merged ${merged(w, id).join(',')}`);
    see(`run branch has a.txt ${fs.existsSync(path.join(row(w, id).job!.runBranch!.dir, 'src', 'a.txt'))}`);
    see(`check starts ${lines(R.log).length}`);
    see(`D line kept ${words().includes('D started on A, which was undone. D kept running; its own check decides.')}`);

    // Stop all (C never started), then Merge lands the rest
    await post(w, id, 'stop');
    await until(() => notes(w, c, STOPPED).length > 0 && lastStatus(w, c) === 'idle', 30_000);
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(() => ['done', 'failed'].includes(row(w, id).phase ?? ''), 60_000);
    const job = row(w, id).job!;
    see(`phase ${row(w, id).phase}, gate ${job.gateResult}`);
    see(`merged ${job.merged.join(',')}`);
    see(`notMerged ${job.notMerged.map((x) => `${x.name}: ${x.why}`).join(',')}`);
    see(`main ${g(R.repo, 'ls-files', 'src').split('\n').join(',')}`);

    expect(trail).toEqual([
      'waits {"C":["A","B"],"D":["A"]}',
      'D trust',
      'notMerged A: check failed, undone',
      'merged ',
      'tip init',
      'check starts 2',
      'D waiting',
      'waits {"C":["A","B"]}',
      'D started on A, which was undone. D kept running; its own check decides. | C waits on A, which did not merge. Stop all, then Merge lands the rest.',
      'merged B,D',
      'run branch has a.txt true',
      'check starts 4',
      'D line kept true',
      'phase done, gate pass',
      'merged B,D',
      'notMerged A: check failed, undone,C: never ran',
      'main src/a-more.txt,src/a.txt,src/b.txt',
    ]);
  });
});
