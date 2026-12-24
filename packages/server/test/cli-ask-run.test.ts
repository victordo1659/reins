// W13 T7: `reins "<prompt>"` follows a run the agent started, and `reins parallel` on a repo with no commit. In-process through main, the fake provider, a temp REINS_HOME.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { until } from './helpers.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { request, tmpDir } from './http-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupAll();
});
vi.setConfig({ testTimeout: 120_000 });

const TURN = { text: 'REINS: done' };
const TASKS = [1, 2, 3].map((i) => ({ name: `lib${i}`, prompt: `Build lib${i}.`, files: [`lib${i}/**`] }));
/** The chat loads the agent's `reins_parallel` tool and calls it through `reins_call` (slowly, so the test turns auto-approve on first); each task then answers its own prompt. `task` shapes those replies. */
const CALL = (task: { hangMs?: number } = {}) => [
  { ...TURN, on: 'build three libs', delayMs: 150, tools: [{ name: 'reins_load', input: { id: 'tool:reins_parallel' } }, { name: 'reins_call', input: { id: 'tool:reins_parallel', input: { tasks: TASKS } } }] },
  ...TASKS.map((t) => ({ ...TURN, on: t.prompt, ...task })),
];
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(commit = true) {
  const dir = tmpDir();
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(dir, 'config', k!, v!);
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'x');
  if (commit) { g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'init'); }
  fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'tasks.txt\n');
  fs.writeFileSync(path.join(dir, 'tasks.txt'), 'one thing\nanother thing\n');
  return dir;
}

/** One `reins ...` run; `presses` lists every Ctrl-C handler armed so far and `live` the ones still armed. */
function reins(argv: string[], o: { home: string; cwd: string }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const live = new Set<() => void>();
  let armed = 0;
  const onInterrupt = (h: () => void) => { armed++; live.add(h); return () => { live.delete(h); }; };
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, tty: false, onInterrupt, env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said, armed: () => armed, press: () => [...live].forEach((h) => h()) };
}
const lockOf = (home: string) => JSON.parse(fs.readFileSync(path.join(home, '.reins', 'serve.lock'), 'utf8')) as { port: number; token: string };

/** Turns auto-approve on for the CLI's chat once it exists, before the fake provider reaches its tool call. */
async function autoApprove(home: string) {
  await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
  const me = lockOf(home);
  let id = '';
  for (let i = 0; i < 400 && !id; i++) {
    id = ((await request(me, 'GET', '/api/state').catch(() => undefined))?.json?.sessions?.[0]?.id as string | undefined) ?? '';
    if (!id) await new Promise((r) => setTimeout(r, 25));
  }
  expect((await request(me, 'POST', `/api/sessions/${id}/settings`, { body: { autoApprove: true } })).status).toBe(200);
}

describe('reins "<prompt>" with a run', () => {
  it('follows the run the agent started and merges with no question under auto-approve, then exits by the run\'s end', async () => {
    const f = await fakeHome(CALL(), { cwd: repo() });
    const home = f.home;
    const r = reins(['build three libs'], f);
    await autoApprove(home);
    expect(await r.done).toBe(0);
    expect(r.said.out).toContain('Started 3 tasks in parallel');
    expect(r.said.out).toContain('Done.');
    expect(r.said.out).not.toContain('Merge now?');
    expect(r.said.out).not.toContain('[y / n');
  });

  it('--auto (the flag, as the ProgramBench runs use it) offers reins_parallel and merges with no question', async () => {
    const f = await fakeHome(CALL(), { cwd: repo() });
    const r = reins(['ask', '--auto', '--cap', '1000', 'build three libs'], f);
    expect(await r.done, r.said.out + r.said.err).toBe(0);
    expect(r.said.out).toContain('Started 3 tasks in parallel');
    expect(r.said.out).toContain('Done.');
    expect(r.said.out).not.toContain('Merge now?');
  });

  it('one Ctrl-C during the follow stops the run once and only the follow\'s handler fires', async () => {
    // the tasks' first byte never comes, so they are running when the Ctrl-C comes
    const f = await fakeHome(CALL({ hangMs: 60_000 }), { cwd: repo() });
    const home = f.home;
    const r = reins(['build three libs'], f);
    await autoApprove(home);
    await until(() => r.armed() >= 2, 60_000);
    // the press must come after the tasks have really started (a request that opens with their own prompt is in the fake's requests; the parent's request only quotes it), not when the follow arms: a task still getting its folder ready is stopped as never started
    await until(() => TASKS.filter((t) => { const mine = JSON.stringify(`step 1 of 1: prompt]\n\n${t.prompt}`).slice(1, -1); return f.fake.requests.some((q) => (JSON.stringify(q.body) ?? '').includes(mine)); }).length >= 2, 60_000);
    r.press();
    expect(await r.done).toBe(0);   // the run's end: every task stopped, nothing merged
    expect(r.said.out.match(/Stopping the tasks\./g)).toHaveLength(1);
    expect(r.said.out).not.toContain('Stopping the job.');
    // every task is named once: stopped, or never started when the machine's limits held it back (2 cores, 5 GB on the CI runner)
    const ends = r.said.out.match(/lib\d \((run_stopped|never ran)\)/g) ?? [];
    expect(ends.map((e) => e.slice(0, 4)).sort()).toEqual(['lib1', 'lib2', 'lib3']);
    expect(ends.filter((e) => e.includes('run_stopped')).length).toBeGreaterThanOrEqual(2);
  });

  it('a chat with no run note exits as today and follows nothing', async () => {
    const f = await fakeHome([TURN], { cwd: repo() });
    const r = reins(['say hi'], f);
    expect(await r.done).toBe(0);
    expect(r.said.out).toContain('REINS: done');
    expect(r.said.out).not.toContain('Done.');
    expect(r.armed()).toBe(1);
  });
});

describe('reins parallel', () => {
  it('on a repo with no commit prints the words and exits 1', async () => {
    const f = await fakeHome([TURN], { cwd: repo(false) });
    const r = reins(['parallel', 'tasks.txt'], f);
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('This git project has no saved version yet. Save once in git, then run this again.');
  });
});
