// W37 T4: `reins import hermes`, in-process through main, against a temp Reins home and a temp copy of the Hermes fixture.
import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { readJobs } from '../src/mods/scheduler/jobs.js';
import { setKey } from '../src/secrets.js';
import { until } from './helpers.js';
import { cleanupAll } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);
const T = 90_000;
const FIX = path.join(__dirname, 'fixtures', 'hermes-home');
const CANARY = 'CANARY-W37-DO-NOT-READ';
const KEY = 'sk-w37-made-up-key-0123456789';

function reins(argv: string[], o: { home: string; cwd: string; hermes?: string; stop?: Promise<void> }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const env: NodeJS.ProcessEnv = { ...process.env, REINS_HOME: o.home, HOME: o.home, USERPROFILE: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' };
  if (o.hermes) env.HERMES_HOME = o.hermes; else delete env.HERMES_HOME;
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env });
  return { done, said };
}

async function served(o: { home: string; cwd: string; hermes: string }, fn: () => Promise<void>) {
  let stop!: () => void;
  const serving = reins(['serve'], { ...o, stop: new Promise<void>((r) => { stop = r; }) });
  await until(() => fs.existsSync(path.join(o.home, '.reins', 'serve.lock')));
  try { await fn(); } finally { stop(); await serving.done; }
}

/** A temp Reins home, a project folder, and a temp copy of the Hermes fixture with canary files, one job that is on, and enough entries to be over 500 tokens. */
function setup() {
  const home = tmpDir();
  const cwd = tmpDir();
  const hermes = tmpDir();
  fs.cpSync(FIX, hermes, { recursive: true });
  for (const f of ['.env', 'auth.json', 'config.yaml']) fs.writeFileSync(path.join(hermes, f), CANARY);
  const file = path.join(hermes, 'cron', 'jobs.json');
  const all = JSON.parse(fs.readFileSync(file, 'utf8')) as { jobs: Array<Record<string, unknown>> };
  all.jobs.push({ ...all.jobs[0], id: 'fx0000000009', name: 'fixture job on', prompt: 'Made-up check, then stop.', enabled: true, state: 'scheduled' });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
  fs.appendFileSync(path.join(hermes, 'memories', 'USER.md'), `\n§\n${'The user likes long made-up notes. '.repeat(70)}\n`);
  return { home, cwd, hermes, reins: path.join(home, '.reins') };
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])).sort();
}
function treeHash(dir: string): string {
  const h = createHash('sha256');
  const go = (p: string) => {
    for (const n of fs.readdirSync(p).sort()) {
      const f = path.join(p, n);
      const st = fs.statSync(f);
      h.update(`${path.relative(dir, f)}:${st.mtimeMs}:`);
      if (st.isDirectory()) go(f); else h.update(fs.readFileSync(f));
    }
  };
  go(dir);
  return h.digest('hex');
}
const count = (s: string, w: string) => s.split(w).length - 1;
const ENTRIES = ['The user likes short answers.', 'The user works in a made-up city.', 'The build box is a made-up machine called fixture-one.', 'Notes about releases: ship on Fridays only, never on Mondays.', 'A line with a § inside it is still one entry.', 'Last entry here.'];

describe('reins import hermes', () => {
  it('--dry-run with no server: writes nothing, starts nothing, prints the 3 sections, the run-once line and the budget line last', async () => {
    const s = setup();
    const beforeHermes = treeHash(s.hermes);
    const beforeReins = walk(s.reins);
    const r = reins(['import', 'hermes', '--dry-run', '--folder', s.cwd], s);
    expect(await r.done, r.said.err).toBe(0);
    expect(walk(s.reins)).toEqual(beforeReins);
    expect(fs.existsSync(path.join(s.reins, 'USER.md'))).toBe(false);
    expect(fs.existsSync(path.join(s.reins, 'serve.lock'))).toBe(false);
    expect(r.said.out).toMatch(/Skills: \d+ found, read in place\./);
    expect(r.said.out).toContain('shared');
    expect(r.said.out).toContain('Memory: Would save 7 changes.');
    expect(r.said.out).toContain('Jobs:');
    expect(r.said.out).toContain('skip: off in Hermes');
    expect(r.said.out).toMatch(/fixture job on: add \(every 10m, folder /);
    expect(r.said.out).not.toContain('Skills are read from');
    const lines = r.said.out.trim().split('\n');
    expect(lines.at(-2)).toBe('Run this once. Entries you edit later come back on a re-run.');
    expect(lines.at(-1)).toMatch(/^Next: USER\.md is about [\d,]+ tokens, over the 500 budget\. Raise it in Settings > Memory to about 1,500/);
    expect(treeHash(s.hermes)).toBe(beforeHermes);
  }, T);

  it('a real run, then a second one: skills on, entries once, jobs paused, then everything already there', async () => {
    const s = setup();
    const beforeHermes = treeHash(s.hermes);
    await served(s, async () => {
      const first = reins(['import', 'hermes', '--folder', s.cwd], s);
      expect(await first.done, first.said.err).toBe(0);
      const mod = JSON.parse(fs.readFileSync(path.join(s.reins, 'mods', 'skills-hermes', 'mod.json'), 'utf8'));
      expect(mod.read).toBe(true);
      expect(mod.description).toBe('Skills from Hermes\' folder, read by the agent in place');
      const user = fs.readFileSync(path.join(s.reins, 'USER.md'), 'utf8');
      for (const e of ENTRIES) expect(count(user, `- ${e}\n`) + count(user, `- ${e}\r\n`), e).toBe(1);
      const jobs = readJobs(s.reins).jobs;
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ name: 'fixture job on', paused: true, schedule: 'every 10m', cwd: s.cwd });
      expect(first.said.out).toContain('skip: off in Hermes');
      expect(first.said.out).toContain('Imported jobs are paused. Resume one with reins cron resume <id>.');
      expect(first.said.out.trim().split('\n').at(-1)).toMatch(/^Next: USER\.md is about/);

      const jobsFile = fs.readFileSync(path.join(s.reins, 'cron', 'jobs.json'));
      const userBytes = fs.readFileSync(path.join(s.reins, 'USER.md'));
      const second = reins(['import', 'hermes', '--folder', s.cwd], s);
      expect(await second.done, second.said.err).toBe(0);
      expect(second.said.out).toContain('Skills: already on.');
      expect(count(second.said.out, 'already there: ')).toBe(7);
      expect(second.said.out).toContain('fixture job on: already');
      expect(second.said.out).not.toContain('Imported jobs are paused');
      expect(fs.readFileSync(path.join(s.reins, 'cron', 'jobs.json'))).toEqual(jobsFile);
      expect(fs.readFileSync(path.join(s.reins, 'USER.md'))).toEqual(userBytes);
      expect(treeHash(s.hermes)).toBe(beforeHermes);
      for (const f of walk(s.home)) {
        if (/\.(db|sqlite|log|lock)/.test(f)) continue;
        expect(fs.readFileSync(f).includes(CANARY), f).toBe(false);
      }
      expect(first.said.out + first.said.err + second.said.out + second.said.err).not.toContain('CANARY-W37');
    });
  }, T);

  it('a saved key in one entry: that entry is skipped, the rest are written', async () => {
    const s = setup();
    fs.mkdirSync(s.reins, { recursive: true });
    setKey(s.reins, 'made-up', KEY);
    fs.appendFileSync(path.join(s.hermes, 'memories', 'MEMORY.md'), `\n§\nThe made-up login is ${KEY}.\n`);
    await served(s, async () => {
      const r = reins(['import', 'hermes', '--folder', s.cwd], s);
      expect(await r.done, r.said.err).toBe(0);
      expect(r.said.out).toContain('skip: holds a saved key');
      expect(r.said.out).not.toContain(KEY);
      const user = fs.readFileSync(path.join(s.reins, 'USER.md'), 'utf8');
      expect(user).not.toContain(KEY);
      for (const e of ENTRIES) expect(user).toContain(e);
    });
  }, T);

  it('--from another folder while HERMES_HOME is the fixture: the mismatch line', async () => {
    const s = setup();
    const other = tmpDir();
    const r = reins(['import', 'hermes', '--dry-run', '--from', other], s);
    expect(await r.done, r.said.err).toBe(0);
    expect(r.said.out).toMatch(/Skills are read from .*skills; set HERMES_HOME for the server to change it\./);
    expect(r.said.out).toContain('Memory: nothing to add.');
  }, T);

  it('no Hermes folder: exits 1 with the words', async () => {
    const s = setup();
    const r = reins(['import', 'hermes', '--dry-run'], { home: s.home, cwd: s.cwd });
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('No Hermes folder found; give --from <dir>.');
  }, T);

  it('another first word prints the usage', async () => {
    const s = setup();
    const r = reins(['import', 'openclaw'], s);
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('reins import hermes [--dry-run]');
  }, T);
});
