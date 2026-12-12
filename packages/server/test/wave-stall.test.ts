// W34 P2b: the fix loop with no limit (the default) stops on a stall, not on a count. Real HTTP, the fake provider behind the real loop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { write } from './cli-fake.js';
import { loopTmp } from './loop-harness.js';
import { fixWords, normFailure } from '../src/parallel-fix.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS: LoopTurn = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const writes = (on: string, file: string, text: string): LoopTurn => ({ ...TURNS, on, tools: [write(file, text)] });

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** The check is red while bad.txt holds "bad". `reason` is the failure text it prints: a constant, or what try.txt holds (so it changes with each try). */
function repoWith(reason: 'same' | 'changing') {
  const base = loopTmp('wave-stall-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'chk.mjs'), [
    'import fs from "node:fs";',
    'const why = ' + (reason === 'same' ? '"TOY-FAIL bad.txt"' : '"TOY-FAIL " + (fs.existsSync("try.txt") ? fs.readFileSync("try.txt", "utf8") : "none")') + ';',
    'if (fs.existsSync("bad.txt") && fs.readFileSync("bad.txt", "utf8") === "bad") { console.log(why); process.exitCode = 1; }',
  ].join('\n'));
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { repo, gate: `${NODE} chk.mjs` };
}

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: World, id: string) => row(w, id).tasks.find((t) => t.name === 'A')!.sessionId;
const dirOf = (w: World, id: string) => row(w, id).job!.tasks.find((t) => t.name === 'A')!.dir;
const lastStatus = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const texts = (w: World, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const hasText = (w: World, s: string, part: string) => texts(w, s).some((t) => t.includes(part));
const why = (w: World, id: string) => row(w, id).job!.notMerged.find((x) => x.name === 'A')?.why;

/** A world whose coder answers each fix try by its number; `fixes` maps the try to what it writes. Nothing is set for the limits: the defaults are no limit. */
async function start(reason: 'same' | 'changing', fixes: LoopTurn[], settings: Record<string, unknown> = {}) {
  const turns = [...fixes, ...fixes, ...fixes, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS];
  const w = await bootLoop(turns, { dir: tmpDir() });
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 4, max: 4 });
  w.store.putSetting('parallel.fixRounds', 0);   // F2: these tests are about the stall rule alone, so the cap is off
  for (const [k, v] of Object.entries(settings)) w.store.putSetting(k, v);
  const R = repoWith(reason);
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: { title: 'T', gate: R.gate, tasks: [{ name: 'A', playbook: 'a.reins.md', files: ['bad.txt'] }] } } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(() => ['running', 'failed'].includes(row(w, id)?.phase ?? ''), 60_000);
  const s = sid(w, id);
  fs.writeFileSync(path.join(dirOf(w, id), 'bad.txt'), 'bad');
  const trust = () => openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust');
  await until(() => !!trust() || w.rows(s, 'run_finished').length > 0, 30_000);
  const q = trust();
  if (q) await w.answer(s, q.id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0 && lastStatus(w, s) === 'idle', 30_000);
  return { w, id, s };
}

describe('the fix loop stall', () => {
  it('a coder that changes files each try is never stalled, even when the failure reads the same', async () => {
    const { w, id, s } = await start('same', [writes('fix try 1', 'try.txt', 'one'), writes('fix try 2', 'try.txt', 'two'), writes('fix try 3', 'try.txt', 'three'), { ...TURNS, on: 'fix try 4', tools: [write('bad.txt', 'ok')] }]);
    await until(() => hasText(w, s, 'fix try 4.'), 60_000);
    await until(() => row(w, id).job!.merged.includes('A'), 60_000);
    expect(why(w, id)).toBeUndefined();
  });

  it('no limits: a coder that fails the same way every try with no code change ends failed: stalled after 3 failures, and the words have no "of"', async () => {
    const { w, id, s } = await start('same', [{ ...TURNS, on: 'fix try 1' }, { ...TURNS, on: 'fix try 2' }, { ...TURNS, on: 'fix try 3' }, { ...TURNS, on: 'fix try 4' }]);
    await until(() => why(w, id) === 'failed: stalled', 60_000);
    expect(hasText(w, s, 'fix try 2.')).toBe(true);
    expect(texts(w, s).some((t) => /fix try \d+ of/.test(t))).toBe(false);
    expect(hasText(w, s, 'fix try 3')).toBe(false);
    expect(row(w, id).job!.merged).toEqual([]);
  });

  it('a failure that changes each try goes past 4 tries and lands', async () => {
    const { w, id, s } = await start('changing', [
      writes('fix try 1', 'try.txt', 'alpha'), writes('fix try 2', 'try.txt', 'bravo'), writes('fix try 3', 'try.txt', 'charlie'), writes('fix try 4', 'try.txt', 'delta'),
      { ...TURNS, on: 'fix try 5', tools: [write('bad.txt', 'ok')] },
    ]);
    await until(() => hasText(w, s, 'fix try 5.'), 60_000);
    await until(() => row(w, id).job!.merged.includes('A'), 60_000);
    expect(why(w, id)).toBeUndefined();
  });

  it('jobs.stall 0: the same failure goes on past 3 tries', async () => {
    const { w, id, s } = await start('same', [writes('fix try 1', 'try.txt', 'one'), writes('fix try 2', 'try.txt', 'two'), writes('fix try 3', 'try.txt', 'three'), { ...TURNS, on: 'fix try 4', tools: [write('bad.txt', 'ok')] }], { 'jobs.stall': 0 });
    await until(() => hasText(w, s, 'fix try 4.'), 60_000);
    await until(() => row(w, id).job!.merged.includes('A'), 60_000);
  });

  it('0 and 0 still mean off: nothing is sent and nothing stalls', async () => {
    const { w, id, s } = await start('same', [], { 'jobs.fixTries': 0, 'jobs.redirects': 0 });
    await until(() => why(w, id) === 'check failed, undone', 30_000);
    for (let i = 0; i < 25; i++) await w.api('GET', '/api/jobs');
    expect(texts(w, s)).toEqual([]);
    expect(why(w, id)).toBe('check failed, undone');
  });
});
describe('the words', () => {
  it('fixWords has "of M" with a limit and none without', () => {
    expect(fixWords(2, 5, 'x')).toContain('fix try 2 of 5.');
    expect(fixWords(2, null, 'x')).toContain('fix try 2.');
    expect(fixWords(2, null, 'x')).not.toMatch(/try 2 of/);
  });
  it('normFailure blanks numbers, paths, hex ids and case, and cuts at 2000', () => {
    expect(normFailure('FAIL  C:\\a\\b.test.ts took 12ms id 0123abcdef9')).toBe(normFailure('fail /x/y/z.test.ts took 345ms id fedcba98765'));
    expect(normFailure('z'.repeat(5000))).toHaveLength(2000);
  });
});
