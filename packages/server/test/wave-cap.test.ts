// W34 F2: the fix loop is capped at `parallel.fixRounds` rounds per copy (default 3, 0 = no cap); a copy it gives up on wakes the chat that started the run.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { write } from './cli-fake.js';
import { loopTmp } from './loop-harness.js';
import { capNote, rerunWords } from '../src/parallel-fix.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS: LoopTurn = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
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

/** The check is red while bad.txt holds "bad"; it prints a constant failure line. */
function repo() {
  const base = loopTmp('wave-cap-');
  bases.push(base);
  const r = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', r]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(r, 'config', k!, v!);
  fs.writeFileSync(path.join(r, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(r, 'chk.mjs'), 'import fs from "node:fs";\nif (fs.existsSync("bad.txt") && fs.readFileSync("bad.txt", "utf8") === "bad") { console.log("TOY-FAIL bad.txt"); process.exitCode = 1; }\n');
  g(r, 'add', '-A'); g(r, 'commit', '-q', '-m', 'init');
  return { repo: r, gate: `${NODE} chk.mjs` };
}

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sidOf = (w: World, id: string) => row(w, id).tasks.find((t) => t.name === 'A')!.sessionId;
const why = (w: World, id: string) => row(w, id).job!.notMerged.find((x) => x.name === 'A')?.why;
const texts = (w: World, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const hasText = (w: World, s: string, part: string) => texts(w, s).some((t) => t.includes(part));
const idle = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status === 'idle';

/**
 * A run of one copy whose coder changes nothing, so every round fails the same way. `fixes` are the coder's answers to "fix try N".
 * `owner`: the run is started by a chat (the way the agent tool does it) and that chat's session id is returned.
 */
async function start(settings: Record<string, unknown>, o: { owner?: boolean; fixes?: LoopTurn[] } = {}) {
  const fixes = o.fixes ?? [1, 2, 3, 4, 5].map((n) => ({ ...TURNS, on: `fix try ${n}` }));
  const w = await bootLoop([...fixes, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS], { dir: tmpDir() });
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 4, max: 4 });
  for (const [k, v] of Object.entries(settings)) w.store.putSetting(k, v);
  const owner = o.owner ? await w.session() : undefined;
  const R = repo();
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, ...(owner ? { owner } : {}), spec: { title: 'T', gate: R.gate, tasks: [{ name: 'A', playbook: 'a.reins.md', files: ['bad.txt'] }] } } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(() => ['running', 'failed'].includes(row(w, id)?.phase ?? ''), 60_000);
  const s = sidOf(w, id);
  fs.writeFileSync(path.join(row(w, id).job!.tasks.find((t) => t.name === 'A')!.dir, 'bad.txt'), 'bad');
  const trust = () => openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust');
  await until(() => !!trust() || w.rows(s, 'run_finished').length > 0, 30_000);
  const q = trust();
  if (q) await w.answer(s, q.id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0 && idle(w, s), 30_000);
  return { w, id, s, owner };
}

describe('the fix cap', () => {
  it('cap 3 (the default) stops the copy at round 3', async () => {
    const { w, id, s } = await start({ 'jobs.stall': 0 });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    expect(why(w, id)).toBe('failed: stopped after 3 fix rounds');
    expect(hasText(w, s, 'fix try 3 of 3.')).toBe(true);
    expect(hasText(w, s, 'fix try 4')).toBe(false);
    expect(row(w, id).job!.capped!.A).toContain('after 3 fix rounds');
  });

  it('parallel.fixRounds 2 stops at round 2', async () => {
    const { w, id, s } = await start({ 'jobs.stall': 0, 'parallel.fixRounds': 2 });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    expect(why(w, id)).toBe('failed: stopped after 2 fix rounds');
    expect(hasText(w, s, 'fix try 3')).toBe(false);
  });

  it('0 means no cap: round 4 is sent and lands', async () => {
    const fixes: LoopTurn[] = [1, 2, 3].map((n) => ({ ...TURNS, on: `fix try ${n}` }));
    const { w, id, s } = await start({ 'jobs.stall': 0, 'parallel.fixRounds': 0 }, { fixes: [...fixes, { ...TURNS, on: 'fix try 4', tools: [write('bad.txt', 'ok')] }] });
    await until(() => hasText(w, s, 'fix try 4.'), 60_000);
    await until(() => row(w, id).job!.merged.includes('A'), 60_000);
    expect(why(w, id)).toBeUndefined();
  });

  it('a stall still ends early, before the cap', async () => {
    const { w, id, s } = await start({ 'parallel.fixRounds': 5 });
    await until(() => why(w, id) === 'failed: stalled', 60_000);
    expect(hasText(w, s, 'fix try 3')).toBe(false);
    expect(row(w, id).job!.capped!.A).toContain('failed: stalled');
  });
});

describe('the main chat decides', () => {
  it('is woken once per capped copy, with the note', async () => {
    const { w, id, owner } = await start({ 'jobs.stall': 0 }, { owner: true });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    await until(() => texts(w, owner!).some((t) => t.includes('did not land')), 30_000);
    await until(() => idle(w, owner!), 30_000);
    const notes = texts(w, owner!).filter((t) => t.includes('did not land'));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(`"A"`);
    expect(notes[0]).toContain('after 3 fix rounds');
    expect(notes[0]).toContain('TOY-FAIL bad.txt');
    expect(notes[0]).toMatch(/Run it again with a hint/);
    expect(notes[0]).toMatch(/fix it yourself/);
    expect(notes[0]).toMatch(/drop it/);
    expect(notes[0]).toMatch(/ask the user/);
    await new Promise((r) => setTimeout(r, 1500));
    expect(texts(w, owner!).filter((t) => t.includes('did not land'))).toHaveLength(1);
  });

  it('a run with no chat (CLI, app form) wakes nobody and keeps the note in the run', async () => {
    const { w, id } = await start({ 'jobs.stall': 0 });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    expect(row(w, id).job!.owner).toBeUndefined();
    expect(row(w, id).job!.capped!.A).toContain('You decide');
  });

  it('a hint reaches the copy\'s agent on a rerun', async () => {
    const { w, id, s } = await start({ 'jobs.stall': 0 });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    const r = await w.api('POST', `/api/parallel/${id}/rerun`, { body: { task: 'A', hint: 'use the other helper' } });
    expect(r.status).toBe(200);
    await until(() => hasText(w, s, 'use the other helper'), 60_000);
    const sent = texts(w, s).find((t) => t.includes('use the other helper'))!;
    expect(sent).toContain('Run again.');
    expect(row(w, id).job!.capped?.A).toBeUndefined();
  });

  it('a hint that is not text is refused', async () => {
    const { w, id } = await start({ 'jobs.stall': 0 });
    await until(() => why(w, id)?.startsWith('failed') === true, 60_000);
    expect((await w.api('POST', `/api/parallel/${id}/rerun`, { body: { task: 'A', hint: 5 } })).status).toBe(400);
  });
});

describe('the words', () => {
  it('the note names the copy, trims the failure and lists the choices', () => {
    const n = capNote({ run: 'r1', task: 'A', why: 'failed: stalled', failure: `${'x'.repeat(5000)}END`, rounds: 1 });
    expect(n).toContain('after 1 fix round.');
    expect(n).toContain('END');
    expect(n.length).toBeLessThan(2500);
  });
  it('a rerun without a hint is the old line', () => {
    expect(rerunWords('x')).not.toContain('hint');
    expect(rerunWords('x', 'try y')).toContain('try y');
  });
});
