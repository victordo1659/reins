import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hermesHome, mapJob, readHermesJobs, readHermesMemory, sameJob, SKIP, skipDeliver, skipKind, skipModel } from '../src/hermes-import.js';

const FIX = path.join(__dirname, 'fixtures', 'hermes-home');
const temps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'w37-hi-')); temps.push(d); return d; };
afterEach(() => { for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const CANARY = 'CANARY-W37-DO-NOT-READ';
/** A temp copy of the fixture, with canary files that must never be read. */
function copyFixture(): string {
  const d = tmp();
  fs.cpSync(FIX, d, { recursive: true });
  for (const f of ['.env', 'auth.json', 'config.yaml']) fs.writeFileSync(path.join(d, f), CANARY);
  return d;
}
function treeHash(dir: string): string {
  const h = createHash('sha256');
  const walk = (p: string) => {
    for (const n of fs.readdirSync(p).sort()) {
      const f = path.join(p, n);
      const st = fs.statSync(f);
      h.update(`${path.relative(dir, f)}:${st.mtimeMs}:`);
      if (st.isDirectory()) walk(f); else h.update(fs.readFileSync(f));
    }
  };
  walk(dir);
  return h.digest('hex');
}

const jobsOf = (dir: string) => (readHermesJobs(dir) as { jobs: Record<string, unknown>[] }).jobs;
const real = () => jobsOf(FIX)[0];
const on = (extra: Record<string, unknown> = {}) => ({ ...real(), enabled: true, ...extra });
const bodyOf = (raw: unknown, folder?: string) => (mapJob(raw, { folder }) as unknown as { body: Record<string, any> }).body;
const skipOf = (raw: unknown, folder?: string) => (mapJob(raw, { folder }) as { skip?: string }).skip;

describe('hermesHome', () => {
  it('goes from, HERMES_HOME, then the parent of a ~/ path that exists', () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, 'AppData', 'Local', 'hermes', 'skills'), { recursive: true });
    const paths = ['~/nope/skills', '~/AppData/Local/hermes/skills'];
    const env = { HOME: home, USERPROFILE: home };
    expect(hermesHome({ from: '/a', env: { ...env, HERMES_HOME: '/b' }, paths })).toEqual({ dir: '/a' });
    expect(hermesHome({ env: { ...env, HERMES_HOME: '/b' }, paths })).toEqual({ dir: '/b' });
    expect(hermesHome({ env, paths })).toEqual({ dir: path.join(home, 'AppData', 'Local', 'hermes') });
    expect(hermesHome({ env: {}, paths })).toEqual({ error: 'No Hermes folder found; give --from <dir>.' });
    expect(hermesHome({ env: { HOME: tmp(), USERPROFILE: tmp() }, paths })).toHaveProperty('error');
  });
});

describe('readHermesMemory', () => {
  it('reads the fixture: a § inside a line does not split, 2 lines fold, empty parts drop', () => {
    const m = readHermesMemory(FIX);
    expect(m.user).toEqual(['The user likes short answers.', 'The user works in a made-up city.']);
    expect(m.memory).toEqual([
      'The build box is a made-up machine called fixture-one.',
      'Notes about releases: ship on Fridays only, never on Mondays.',
      'A line with a § inside it is still one entry.',
      'Last entry here.',
    ]);
    expect(m.notes).toEqual([]);
  });
  it('splits CRLF files too', () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'memories'));
    fs.writeFileSync(path.join(d, 'memories', 'USER.md'), 'one\r\n§\r\ntwo\r\nlines\r\n  §  \r\nthree');
    expect(readHermesMemory(d).user).toEqual(['one', 'two lines', 'three']);
  });
  it('a missing file is no entries; an oversized one is a note', () => {
    const d = tmp();
    expect(readHermesMemory(d)).toEqual({ user: [], memory: [], notes: [] });
    fs.mkdirSync(path.join(d, 'memories'));
    fs.writeFileSync(path.join(d, 'memories', 'MEMORY.md'), 'x'.repeat(1024 * 1024 + 5));
    const m = readHermesMemory(d);
    expect(m.memory).toEqual([]);
    expect(m.notes).toHaveLength(1);
  });
});

describe('mapJob', () => {
  it('the real-shape job is off in Hermes', () => {
    expect(mapJob(real(), { folder: '/f' })).toEqual({ name: 'fixture install watcher', skip: SKIP.off });
  });
  it('the same job on, with a folder, maps in full', () => {
    const r = mapJob(on(), { folder: '/f' }) as { body: Record<string, unknown> };
    expect(r.body).toEqual({
      name: 'fixture install watcher', schedule: 'every 10m', repeat: 33, deliver: ['delivery-file'], paused: true, cwd: '/f',
      prompt: 'Load skill:fixture-skill with reins_load now and follow it.\n\nCheck the made-up install and report. Then stop.',
    });
  });
  it('without a folder it skips for the folder', () => {
    expect(skipOf(on())).toBe(SKIP.noFolder);
    expect(skipOf(on({ workdir: '/w' }))).toBeUndefined();
    expect(bodyOf(on({ workdir: '/w' })).cwd).toBe('/w');
  });
  it('each row gives its reason', () => {
    const rows: [Record<string, unknown>, string][] = [
      [{ name: '  ' }, SKIP.noName],
      [{ script: 'run.sh' }, SKIP.script],
      [{ no_agent: true }, SKIP.noAgent],
      [{ monitor_script: 'm.sh' }, SKIP.monitor],
      [{ monitor_url: 'http://x' }, SKIP.monitor],
      [{ model: 'm1' }, skipModel('m1')],
      [{ provider: 'p1' }, skipModel('p1')],
      [{ base_url: 'http://b' }, skipModel('http://b')],
      [{ enabled_toolsets: ['web'] }, SKIP.toolsets],
      [{ context_from: ['other'] }, SKIP.context],
      [{ schedule: { kind: 'cron', expr: '0 9 * * *' } }, skipKind('cron')],
      [{ schedule: { kind: 'interval', minutes: 0 } }, SKIP.minutes],
      [{ schedule: { kind: 'interval', minutes: 1.5 } }, SKIP.minutes],
      [{ repeat: { times: 5, completed: 5 } }, SKIP.finished],
      [{ deliver: 'origin' }, SKIP.origin],
      [{ deliver: 'discord' }, skipDeliver('discord')],
      [{ prompt: '  ' }, SKIP.noPrompt],
    ];
    for (const [patch, why] of rows) expect(skipOf(on(patch), '/f'), JSON.stringify(patch)).toBe(why);
  });
  it('the first skip in table order wins', () => {
    expect(skipOf(on({ script: 'x', model: 'm', prompt: '' }), '/f')).toBe(SKIP.script);
    expect(skipOf(on({ enabled: false, name: '' }), '/f')).toBe(SKIP.off);
  });
  it('maps the fixture jobs', () => {
    const jobs = jobsOf(FIX);
    expect(skipOf(jobs[1], '/f')).toBe(SKIP.script);
    expect(skipOf(jobs[2], '/f')).toBe(skipKind('cron'));
  });
  it('context_from null, "", [], "self" and ["self"] map; ["other"] skips', () => {
    for (const v of [null, '', [], 'self', ['self']]) expect(skipOf(on({ context_from: v }), '/f'), JSON.stringify(v)).toBeUndefined();
    expect(skipOf(on({ context_from: ['other'] }), '/f')).toBe(SKIP.context);
  });
  it('no repeat when times is empty; empty deliver is not sent; skills keep order without duplicates', () => {
    const r = mapJob(on({ repeat: { times: null, completed: 3 }, deliver: null, skills: ['b', 'a'], skill: 'a' }), { folder: '/f' }) as { body: Record<string, unknown> };
    expect(r.body).not.toHaveProperty('repeat');
    expect(r.body).not.toHaveProperty('deliver');
    expect(String(r.body.prompt).startsWith('Load skill:b with reins_load now and follow it.\n\nLoad skill:a with reins_load now and follow it.\n\nCheck')).toBe(true);
    expect(bodyOf(on({ skills: null, skill: 'z' }), '/f').prompt.startsWith('Load skill:z with')).toBe(true);
  });
  it('cuts the name to 80 chars on one line, and ignores an unknown field', () => {
    const r = mapJob(on({ name: `a\nb ${'x'.repeat(100)}`, future_field: { a: 1 } }), { folder: '/f' }) as { name: string; body: Record<string, unknown> };
    expect(r.name).toHaveLength(80);
    expect(r.name.startsWith('a b x')).toBe(true);
    expect(r.body).not.toHaveProperty('future_field');
  });
});

describe('sameJob', () => {
  it('compares name and prompt', () => {
    expect(sameJob({ name: 'a', prompt: 'p' }, { name: 'a', prompt: 'p', schedule: 'x' } as never)).toBe(true);
    expect(sameJob({ name: 'a', prompt: 'p' }, { name: 'a', prompt: 'q' })).toBe(false);
    expect(sameJob({ name: 'a', prompt: 'p' }, { name: 'b', prompt: 'p' })).toBe(false);
  });
});

describe('readHermesJobs', () => {
  it('reads a wrapper, a bare list, and a missing file', () => {
    expect(jobsOf(FIX)).toHaveLength(3);
    const d = tmp();
    expect(readHermesJobs(d)).toEqual({ jobs: [] });
    fs.mkdirSync(path.join(d, 'cron'));
    fs.writeFileSync(path.join(d, 'cron', 'jobs.json'), '[{"name":"a"}]');
    expect(readHermesJobs(d)).toEqual({ jobs: [{ name: 'a' }] });
  });
  it('a broken file gives the error and is left exactly as it is', () => {
    const d = tmp();
    fs.mkdirSync(path.join(d, 'cron'));
    const f = path.join(d, 'cron', 'jobs.json');
    fs.writeFileSync(f, '{ "jobs": [ oops');
    const before = [fs.readFileSync(f), fs.statSync(f).mtimeMs];
    expect(readHermesJobs(d)).toHaveProperty('error');
    expect([fs.readFileSync(f), fs.statSync(f).mtimeMs]).toEqual(before);
    expect(fs.readdirSync(path.join(d, 'cron'))).toEqual(['jobs.json']);
    fs.writeFileSync(f, '{"jobs":5}');
    expect(readHermesJobs(d)).toHaveProperty('error');
  });
});

describe('canary', () => {
  it('no function reads .env, auth.json or config.yaml, and none writes', () => {
    const d = copyFixture();
    const before = treeHash(d);
    const mem = readHermesMemory(d);
    const jobs = readHermesJobs(d);
    const mapped = (jobs as { jobs: unknown[] }).jobs.map((j) => mapJob(j, { folder: '/f' }));
    const home = hermesHome({ env: { HERMES_HOME: d }, paths: [] });
    expect(JSON.stringify([mem, jobs, mapped, home]).replace(/\\\\/g, '\\')).not.toContain('CANARY-W37');
    expect(JSON.stringify([mem, jobs, mapped])).not.toContain('CANARY-W37');
    expect(treeHash(d)).toBe(before);
  });
});
