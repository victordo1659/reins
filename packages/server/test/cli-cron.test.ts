// W32 S3: `reins cron`, in-process through main against a server the test starts (as cli-status.test.ts does).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { ignoreEpipe, main } from '../src/cli.js';
import { readJobs } from '../src/mods/scheduler/jobs.js';
import { until } from './helpers.js';
import { cleanupAll } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);
const T = 60_000;

function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void> }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}

async function served(fn: (o: { home: string; cwd: string }) => Promise<void>) {
  const home = tmpDir();
  const cwd = tmpDir();
  let stop!: () => void;
  const serving = reins(['serve'], { home, cwd, stop: new Promise<void>((r) => { stop = r; }) });
  await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
  try { await fn({ home, cwd }); } finally { stop(); await serving.done; }
}

describe('a closed pipe', () => {
  it('EPIPE on stdout is ignored (reins cron list | head -1); another error still surfaces', () => {
    const out = new PassThrough();
    ignoreEpipe(out);
    expect(() => out.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow();
    expect(() => out.emit('error', Object.assign(new Error('disk'), { code: 'ENOSPC' }))).toThrow('disk');
  });

  // A closed terminal on macOS or Linux gives EIO, a closed Windows pipe can give EOF: neither may stop the server before it parks.
  it.each(['EIO', 'EOF'])('%s from a terminal or pipe that is gone is ignored too', (code) => {
    const out = new PassThrough();
    ignoreEpipe(out);
    expect(() => out.emit('error', Object.assign(new Error(`write ${code}`), { code }))).not.toThrow();
  });
});

describe('reins cron', () => {
  it('add then list shows the job; add --cap sets the cap; a bad schedule gives words', async () => {
    await served(async ({ home, cwd }) => {
      const add = reins(['cron', 'add', 'every 30m', 'say', 'hello', '--name', 'probe', '--cap', '0.05'], { home, cwd });
      expect(await add.done, add.said.err).toBe(0);
      expect(add.said.out).toMatch(/^Saved \w+ {2}probe {2}every 30m {2}next /);
      expect(readJobs(path.join(home, '.reins')).jobs[0]).toMatchObject({ name: 'probe', prompt: 'say hello', capUsd: 0.05, cwd, by: 'user' });
      const list = reins(['cron', 'list'], { home, cwd });
      expect(await list.done).toBe(0);
      expect(list.said.out).toMatch(/probe {2}every 30m {2}next .*last: none/);
      expect(list.said.out).toContain('keep `reins serve` running');
      const bad = reins(['cron', 'add', 'sometimes', 'x'], { home, cwd });
      expect(await bad.done).toBe(1);
      expect(bad.said.err).toMatch(/every/);
      const noCap = reins(['cron', 'add', 'every 1h', 'x', '--cap', '0'], { home, cwd });
      expect(await noCap.done).toBe(1);
      expect(noCap.said.err).toContain('--cap needs a dollar amount over 0');
    });
  }, T);

  it('add --script saves a script job, run runs it, list shows it, and a changed file needs allow', async () => {
    await served(async ({ home, cwd }) => {
      fs.writeFileSync(path.join(cwd, 'check.mjs'), `console.log('fine')`);
      const add = reins(['cron', 'add', 'every 1h', '--script', 'check.mjs', '--minutes', '5'], { home, cwd });
      expect(await add.done, add.said.err).toBe(0);
      expect(add.said.out).toContain('Only this file is checked, not files it opens or starts.');
      const job = () => readJobs(path.join(home, '.reins')).jobs[0]!;
      expect(job()).toMatchObject({ name: 'check.mjs', script: path.join(cwd, 'check.mjs'), maxMinutes: 5, cwd, by: 'user' });
      expect(await reins(['cron', 'run', job().id], { home, cwd }).done).toBe(0);
      await until(() => job().runs[0]?.status === 'done');
      const list = reins(['cron', 'list'], { home, cwd });
      expect(await list.done).toBe(0);
      expect(list.said.out).toMatch(/check\.mjs {2}every 1h {2}next .* {2}last: done {2}script: check\.mjs/);
      fs.writeFileSync(path.join(cwd, 'check.mjs'), `console.log('other')`);
      const no = reins(['cron', 'run', job().id], { home, cwd });
      expect(await no.done).toBe(1);
      expect(no.said.err).toContain('changed since this job was saved');
      expect(job().paused).toBe(true);
      expect(await reins(['cron', 'allow', job().id], { home, cwd }).done).toBe(0);
      expect(job().paused).toBe(false);
      const both = reins(['cron', 'add', 'every 1h', 'words', '--script', 'check.mjs'], { home, cwd });
      expect(await both.done).toBe(1);
      expect(both.said.err).toContain('one of them');
    });
  }, T);

  it('--deliver reaches the server, each one given', async () => {
    await served(async ({ home, cwd }) => {
      const add = reins(['cron', 'add', 'every 1h', 'x', '--deliver', 'discord:1', '--deliver=discord:2'], { home, cwd });
      expect(await add.done, add.said.err).toBe(0);
      expect(readJobs(path.join(home, '.reins')).jobs[0]).toMatchObject({ prompt: 'x', deliver: ['discord:1', 'discord:2'] });
    });
  }, T);

  it('pause, resume, run and remove take the id; remove empties the list', async () => {
    await served(async ({ home, cwd }) => {
      await reins(['cron', 'add', 'every 1d', 'x'], { home, cwd }).done;
      const id = readJobs(path.join(home, '.reins')).jobs[0]!.id;
      const p = reins(['cron', 'pause', id], { home, cwd });
      expect(await p.done).toBe(0);
      expect(readJobs(path.join(home, '.reins')).jobs[0]!.paused).toBe(true);
      expect(await reins(['cron', 'remove', id], { home, cwd }).done).toBe(0);
      expect(readJobs(path.join(home, '.reins')).jobs).toEqual([]);
      const gone = reins(['cron', 'pause', id], { home, cwd });
      expect(await gone.done).toBe(1);
      expect(gone.said.err).toMatch(/no such job/);
    });
  }, T);

  it('W58: with no server, `reins cron list` hosts its own and leaves no last-run.json', async () => {
    const home = tmpDir();
    const r = reins(['cron', 'list'], { home, cwd: tmpDir() });
    expect(await r.done, r.said.err).toBe(0);
    expect(fs.existsSync(path.join(home, '.reins', 'reins.db'))).toBe(true);
    expect(fs.existsSync(path.join(home, '.reins', 'last-run.json'))).toBe(false);
  }, T);

  it('`reins cron install` is not a command: the usage words, and no server started', async () => {
    const home = tmpDir();
    const r = reins(['cron', 'install'], { home, cwd: tmpDir() });
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('reins cron install: not a command.');
    expect(r.said.err).toContain('To keep jobs running, keep `reins serve` running, or use the desktop app\'s tray.');
    expect(fs.existsSync(path.join(home, '.reins', 'serve.lock'))).toBe(false);
  }, T);
});
