// W12 P: `reins parallel <tasks.txt>`, in-process through main, a temp git repo, the fake provider and a temp REINS_HOME.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { folderKey } from '../src/growth-types.js';
import { DIRTY, NOT_REPO, specFromLines } from '../src/parallel-plain.js';
import { openStore } from '../src/store.js';
import { cleanupAll, fakeHome, write } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupAll();
});

vi.setConfig({ testTimeout: 120_000 });

const TURN = { text: 'REINS: done' };
const TURNS = [TURN, TURN, TURN, TURN, TURN, TURN];
const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A scratch git repo with one commit and a tasks file. `extra` are more tracked files. */
function repo(tasks = 'fix the first thing\nfix the second thing\n', extra: Record<string, string> = {}) {
  const dir = tmpDir();
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(dir, 'config', k!, v!);
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'x');
  for (const [name, text] of Object.entries(extra)) fs.writeFileSync(path.join(dir, name), text);
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'init');
  // the tasks file is ignored by git, so the repo stays clean
  fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'tasks.txt\n');
  fs.writeFileSync(path.join(dir, 'tasks.txt'), tasks);
  return dir;
}

/** One `reins parallel ...` run: `home` is temp, `cwd` is the repo, `stdin` is what the user types. */
function reins(argv: string[], o: { home: string; cwd: string; tty?: boolean; stdin?: string }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  if (o.stdin !== undefined) stdin.write(o.stdin);
  const done = main(argv, { stdout, stderr, stdin, cwd: o.cwd, tty: o.tty === true, env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said, stdin };
}

const dbOf = (home: string) => path.join(home, '.reins', 'reins.db');
/** The runs the host left in the store (read after `main` returned, the host is closed). */
function runsOf(home: string) {
  const s = openStore(dbOf(home));
  try { return s.listParallel(); } finally { s.close(); }
}
const startBodies = (spy: ReturnType<typeof spyFetch>) => spy.mock.calls
  .filter(([u]) => String(u).endsWith('/api/parallel/start'))
  .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { cwd: string; spec: unknown });
const spyFetch = () => vi.spyOn(globalThis, 'fetch');

describe('reins parallel', () => {
  it('two lines start two tasks named 1. and 2., with the fence and no cap, and with no terminal it says how to merge', async () => {
    const { home } = await fakeHome(TURNS);
    const r = reins(['parallel', 'tasks.txt'], { home, cwd: repo() });
    expect(await r.done).toBe(0);
    const [run] = runsOf(home);
    expect(run!.tasks.map((t) => t.name)).toEqual(['1. fix the first thing', '2. fix the second thing']);
    expect(run!.approve).toBe('fence');
    expect(run!.capUsd).toBeUndefined();   // no cap unless the user sets one
    expect(r.said.out).toContain(`Press Merge in the app, or run reins parallel again with --merge ${run!.id}.`);
  });

  it('--cap 3 gives capUsd 3; a bad --cap exits 1', async () => {
    const { home } = await fakeHome(TURNS);
    const r = reins(['parallel', 'tasks.txt', '--cap', '3'], { home, cwd: repo() });
    expect(await r.done).toBe(0);
    expect(runsOf(home)[0]!.capUsd).toBe(3);
    const bad = reins(['parallel', 'tasks.txt', '--cap', '0'], { home: tmpDir(), cwd: repo() });
    expect(await bad.done).toBe(1);
    expect(bad.said.err).toContain('--cap needs a dollar amount over 0, like --cap 5.');
  });

  it('the spec it sends is the spec of specFromLines for the same text', async () => {
    const { home } = await fakeHome(TURNS);
    const text = 'fix the first thing\nfix the second thing\n';
    const spy = spyFetch();
    const cwd = repo(text);
    expect(await reins(['parallel', 'tasks.txt'], { home, cwd }).done).toBe(0);
    const [sent] = startBodies(spy);
    expect(sent!.spec).toEqual(specFromLines(text, { fence: true }));
  });

  it('a dirty repo with no terminal prints the words and the files, exits 1 and starts nothing', async () => {
    const { home } = await fakeHome(TURNS);
    const spy = spyFetch();
    const cwd = repo();
    fs.writeFileSync(path.join(cwd, 'new-file.txt'), 'y');
    const r = reins(['parallel', 'tasks.txt'], { home, cwd });
    expect(await r.done).toBe(1);
    expect(r.said.out).toContain(DIRTY);
    expect(r.said.out).toContain('new-file.txt');
    expect(startBodies(spy)).toEqual([]);
    expect(runsOf(home)).toEqual([]);
  });

  it('a folder that is not a git repo gets the words and exit 1', async () => {
    const cwd = tmpDir();
    fs.writeFileSync(path.join(cwd, 'tasks.txt'), 'one\n');
    const r = reins(['parallel', 'tasks.txt'], { home: tmpDir(), cwd });
    expect(await r.done).toBe(1);
    expect(r.said.err + r.said.out).toContain(NOT_REPO);
  });

  it('a missing tasks file, or a file with no lines, exits 1', async () => {
    const cwd = repo('\n\n');
    const none = reins(['parallel', 'nope.txt'], { home: tmpDir(), cwd });
    expect(await none.done).toBe(1);
    expect(none.said.err).toContain('Cannot read nope.txt.');
    const empty = reins(['parallel', 'tasks.txt'], { home: tmpDir(), cwd });
    expect(await empty.done).toBe(1);
    expect(empty.said.err).toContain('tasks.txt has no tasks.');
  });

  it('with a terminal and no check it asks Merge now? when the run waits for it, and y merges', async () => {
    const { home } = await fakeHome(TURNS);
    const r = reins(['parallel', 'tasks.txt'], { home, cwd: repo(), tty: true, stdin: 'y\n' });
    expect(await r.done, r.said.out + r.said.err).toBe(0);
    expect(r.said.out).toContain('Merge now? [y / n]');
    expect(runsOf(home)[0]!.phase).toBe('done');
  });

  it('--merge <run id> merges a run that waited for the user', async () => {
    const { home } = await fakeHome(TURNS);
    const cwd = repo();
    expect(await reins(['parallel', 'tasks.txt'], { home, cwd }).done).toBe(0);
    const [run] = runsOf(home);
    expect(run!.phase).not.toBe('done');
    const r = reins(['parallel', '--merge', run!.id], { home, cwd });
    expect(await r.done).toBe(0);
    expect(r.said.out).toContain('Done.');
    expect(runsOf(home)[0]!.phase).toBe('done');
  });

  it('--rerun <run id> <task> calls the rerun route with the task; a missing task exits 1 with the words', async () => {
    const { home } = await fakeHome(TURNS);
    const spy = spyFetch();
    const cwd = repo();
    const r = reins(['parallel', '--rerun', 'abc123', '2'], { home, cwd });
    expect(await r.done).toBe(1);
    const call = spy.mock.calls.find(([u]) => String(u).endsWith('/api/parallel/abc123/rerun'));
    expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ task: '2' });
    expect(r.said.err).toContain('No such parallel run.');
    const bare = reins(['parallel', '--rerun', 'abc123'], { home, cwd });
    expect(await bare.done).toBe(1);
    expect(bare.said.err).toContain('Give the run id and the task');
  });

  it('Merge now? is not asked when the tasks first go idle: a red check, a fix turn, then the run lands itself', async () => {
    const { home } = await fakeHome([{ ...TURN, on: 'write a-bad', tools: [write('src/a.txt', 'bad')] }, { ...TURN, on: 'fix try 1', tools: [write('src/a.txt', 'good')] }]);
    const cwd = repo('write a-bad\n', {
      'chk.mjs': 'import fs from "node:fs"; const bad = fs.existsSync("src/a.txt") && fs.readFileSync("src/a.txt", "utf8") === "bad"; if (bad) console.log("TOY-FAIL src/a.txt"); process.exitCode = bad ? 1 : 0;',
    });
    // the folder's saved check, as the app's Check settings keep it
    fs.mkdirSync(path.dirname(dbOf(home)), { recursive: true });
    const store = openStore(dbOf(home));
    store.putSetting(`check.${createHash('sha256').update(folderKey(cwd)).digest('hex').slice(0, 12)}`, { command: `${NODE} chk.mjs`, at: 1 });
    store.close();
    const r = reins(['parallel', 'tasks.txt'], { home, cwd, tty: true, stdin: 'y\n' });
    expect(await r.done, r.said.out + r.said.err).toBe(0);
    expect(r.said.out).not.toContain('Merge now?');
    const [run] = runsOf(home);
    expect(run!.phase).toBe('done');
    // the fix turn really happened between the first idle and the end
    const s = openStore(dbOf(home));
    try {
      const said = s.readLog(run!.tasks[0]!.sessionId).filter((x) => x.type === 'message').map((x) => String((x.data as { text?: string }).text));
      expect(said.some((t) => t.includes('fix try 1'))).toBe(true);
    } finally { s.close(); }
  });
});
