// W12 U: `reins history` and `reins undo`, in-process through main, with the fake provider, a temp REINS_HOME and a temp folder as the cwd.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import type { Host } from '../src/cli-host.js';
import { jobsOf } from '../src/cli/history.js';
import { until } from './helpers.js';
import { ask, cleanupAll, fakeHome, write } from './cli-fake.js';

afterEach(cleanupAll);

const T = 60_000;
const TURN = {};
/** A job that writes a file in the project, which goes through with no question. */
const MAKE_A = { on: 'make a', tools: [write('a.txt', 'a')] };
const MAKE_B = { on: 'make b', tools: [write('b.txt', 'b')] };

function reins(argv: string[], o: { home: string; cwd: string; tty?: boolean }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin, cwd: o.cwd, tty: o.tty === true, env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said, stdin };
}
const ids = (out: string) => [...out.matchAll(/^(r_[0-9a-f]{8})\b/gm)].map((m) => m[1]!);
const has = (dir: string, name: string) => fs.existsSync(path.join(dir, name));

/** A folder with one finished job that wrote a.txt, and a file the test wrote after it (a change made by a shell, not by Reins). */
async function oneJob() {
  const f = await fakeHome([MAKE_A]);
  const home = f.home;
  expect(await reins(['make a'], { home, cwd: f.cwd }).done).toBe(0);
  fs.writeFileSync(path.join(f.cwd, 'shell.txt'), 'by hand');
  return { f, home };
}

describe('reins history and reins undo', () => {
  it('history lists the point with its file count, and says so when there is none', async () => {
    const { f, home } = await oneJob();
    const h = reins(['history'], { home, cwd: f.cwd });
    expect(await h.done).toBe(0);
    expect(ids(h.said.out)).toHaveLength(1);
    expect(h.said.out).toContain('1 file');
    expect(h.said.out).toContain('make a');
    expect(h.said.out).not.toContain('undefined');
    expect(h.said.out).not.toContain('[undone]');
    const g = await fakeHome([TURN]);
    const none = reins(['history'], { home, cwd: g.cwd });
    expect(await none.done).toBe(0);
    expect(none.said.out).toContain('No jobs with changes in this folder yet.');
  }, T);

  it('undo --yes with no terminal puts back every change, the shell one too, and history marks it undone', async () => {
    const { f, home } = await oneJob();
    expect(has(f.cwd, 'a.txt')).toBe(true);
    const u = reins(['undo', '--yes'], { home, cwd: f.cwd });
    expect(await u.done).toBe(0);
    expect(has(f.cwd, 'a.txt')).toBe(false);
    expect(has(f.cwd, 'shell.txt')).toBe(false);
    const h = reins(['history'], { home, cwd: f.cwd });
    await h.done;
    expect(h.said.out).toContain('[undone]');
  }, T);

  it('with two points, undo takes the newest one, then the older one: never the same twice', async () => {
    const f = await fakeHome([MAKE_A, MAKE_B]);
    const home = f.home;
    expect(await reins(['make a'], { home, cwd: f.cwd }).done).toBe(0);
    expect(await reins(['make b'], { home, cwd: f.cwd }).done).toBe(0);
    const first = reins(['undo', '--yes'], { home, cwd: f.cwd });
    expect(await first.done).toBe(0);
    expect(has(f.cwd, 'b.txt')).toBe(false);
    expect(has(f.cwd, 'a.txt')).toBe(true);
    const second = reins(['undo', '--yes'], { home, cwd: f.cwd });
    expect(await second.done).toBe(0);
    expect(has(f.cwd, 'a.txt')).toBe(false);
    const h = reins(['history'], { home, cwd: f.cwd });
    await h.done;
    expect(h.said.out.match(/\[undone\]/g)).toHaveLength(2);
  }, T);

  it('undoing an older job undoes the later job of another chat too: it says so, and the next undo does not bring the older one back', async () => {
    const f = await fakeHome([MAKE_A, MAKE_B]);
    const home = f.home;
    expect(await reins(['make a'], { home, cwd: f.cwd }).done).toBe(0);
    expect(await reins(['make b'], { home, cwd: f.cwd }).done).toBe(0);
    const h = reins(['history'], { home, cwd: f.cwd });
    await h.done;
    const [b, a] = ids(h.said.out);
    const first = reins(['undo', a!, '--yes'], { home, cwd: f.cwd });
    expect(await first.done).toBe(0);
    expect([has(f.cwd, 'a.txt'), has(f.cwd, 'b.txt')]).toEqual([false, false]);
    const second = reins(['undo', '--yes'], { home, cwd: f.cwd });
    const code = await second.done;
    expect([has(f.cwd, 'a.txt'), has(f.cwd, 'b.txt')]).toEqual([false, false]);
    expect(code).toBe(1);
    expect(first.said.out).toContain('This also undoes 1 later job:');
    expect(first.said.out).toContain(`${b}  make b`);
    expect(second.said.err).toContain('Every job in this folder is already undone.');
    const named = reins(['undo', b!, '--yes'], { home, cwd: f.cwd });
    expect(await named.done).toBe(1);
    expect(named.said.err).toContain(`Job ${b} is already undone.`);
    expect([has(f.cwd, 'a.txt'), has(f.cwd, 'b.txt')]).toEqual([false, false]);
    const after = reins(['history'], { home, cwd: f.cwd });
    await after.done;
    expect(after.said.out.match(/\[undone\]/g)).toHaveLength(2);
  }, T);

  it('a job the person already took back by hand: --yes does not go on to an older job, it names it', async () => {
    const f = await fakeHome([MAKE_A, MAKE_B]);
    const home = f.home;
    expect(await reins(['make a'], { home, cwd: f.cwd }).done).toBe(0);
    expect(await reins(['make b'], { home, cwd: f.cwd }).done).toBe(0);
    fs.rmSync(path.join(f.cwd, 'b.txt'));
    const u = reins(['undo', '--yes'], { home, cwd: f.cwd });
    expect(await u.done).toBe(1);
    expect(u.said.out).toContain('make b: nothing to put back');
    expect(has(f.cwd, 'a.txt')).toBe(true);
    const older = /reins undo (\S+) --yes/.exec(u.said.err)?.[1];
    expect(older).toBeDefined();
    expect(await reins(['undo', older!, '--yes'], { home, cwd: f.cwd }).done).toBe(0);
    expect(has(f.cwd, 'a.txt')).toBe(false);
  }, T);

  it('jobsOf: a restore undone in the app puts its jobs back in the files; a job made after a restore stands', async () => {
    const cwd = path.resolve('no-such-project');
    const point = (id: string, at: number) => ({ type: 'point', data: { id, at, ms: 1, ended: at + 5, before: 'x', files: [{ path: id, add: 1, del: 0, was: 'added' }] } });
    const back = (id: string, at: number) => ({ type: 'point_choice', data: { id, to: 'restored', at, undo: 'y', undoAt: at } });
    const live = async (one: unknown[], two: unknown[]) => {
      const logs: Record<string, unknown[]> = { one, two };
      const host = { call: async (_m: string, p: string) => ({ status: 200, json: p === '/api/state' ? { sessions: Object.keys(logs).map((id) => ({ id, cwd, title: id })) } : { rows: logs[p.split('/')[3]!] } }) } as unknown as Host;
      return (await jobsOf(host, cwd)).filter((j) => !j.undone).map((j) => j.id);
    };
    expect(await live([point('a', 10)], [point('b', 20)])).toEqual(['b', 'a']);
    expect(await live([point('a', 10), back('a', 30)], [point('b', 20)])).toEqual([]);
    expect(await live([point('a', 10), back('a', 30), back('a', 40)], [point('b', 20)])).toEqual(['b', 'a']);
    expect(await live([point('a', 10), back('a', 30)], [point('b', 20), point('c', 50)])).toEqual(['c']);
    // Restore on b's card in the app, after a's restore took both: the files of a are back, those of b are not
    expect(await live([point('a', 10), back('a', 30)], [point('b', 20), back('b', 40)])).toEqual(['a']);
  });

  it('a file that changes between the look and the answer gets the clobber words and nothing is put back', async () => {
    const { f, home } = await oneJob();
    const u = reins(['undo'], { home, cwd: f.cwd, tty: true });
    await until(() => u.said.out.includes('Put these files back? [y / n]'));
    fs.writeFileSync(path.join(f.cwd, 'shell.txt'), 'changed while looking');
    u.stdin.write('y\n');
    expect(await u.done).toBe(1);
    expect(u.said.err).toContain('Files changed since you looked.');
    expect(u.said.err).toContain('Run reins undo again to look at the new state.');
    expect(has(f.cwd, 'a.txt')).toBe(true);
    expect(fs.readFileSync(path.join(f.cwd, 'shell.txt'), 'utf8')).toBe('changed while looking');
  }, T);

  it('a chat still working in the folder gets the busy words, and nothing is put back', async () => {
    const f = await fakeHome([MAKE_A, { on: 'make a again', tools: [ask()] }]);
    const home = f.home;
    expect(await reins(['make a'], { home, cwd: f.cwd }).done).toBe(0);
    // the second job waits at a question for a person: its chat is busy
    const busy = reins(['make a again'], { home, cwd: f.cwd, tty: true });
    await until(() => busy.said.out.includes('[y / n'));
    const u = reins(['undo', '--yes'], { home, cwd: f.cwd });
    expect(await u.done).toBe(1);
    expect(u.said.out + u.said.err).toMatch(/Wait until the AI is done, or press Stop\.|Another chat is working in this folder\./);
    expect(has(f.cwd, 'a.txt')).toBe(true);
    busy.stdin.write('n\n');
    await busy.done;
  }, T);

  it('with no terminal and no --yes it refuses, in words, and the files stay', async () => {
    const { f, home } = await oneJob();
    const u = reins(['undo'], { home, cwd: f.cwd });
    expect(await u.done).toBe(1);
    expect(u.said.err).toContain('Reins will not put files back without asking. Run in a terminal, or pass --yes.');
    expect(has(f.cwd, 'a.txt')).toBe(true);
    expect(has(f.cwd, 'shell.txt')).toBe(true);
  }, T);
});
