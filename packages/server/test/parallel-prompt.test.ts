// W11 item 2 (server): a task that carries a prompt, the spec preview, and Save them in git, over real HTTP with the fake Messages server behind the real loop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkSpec } from '../src/parallel.js';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { write } from './cli-fake.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });
type World = Awaited<ReturnType<typeof bootLoop>>;

const TURNS = { text: 'REINS: done' };
const NODE = `"${process.execPath}"`;
const SAVED = 'Saved by Reins before running tasks';
const NAME_WORDS = 'Git does not know your name yet. Ask the AI in a chat to "set my git name and email", then come back.';
const MERGE_WORDS = 'Git is in the middle of combining changes. Ask the AI in a chat to "finish the git merge", then come back.';
const MOVED_WORDS = 'The changes moved since you looked. Check the list and try again.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo with one commit. `identity: false` leaves it with no git name or email of its own. */
function repoWith(o: { identity?: boolean; files?: Record<string, string> } = {}) {
  const base = loopTmp('parallel-prompt-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  g(repo, 'config', 'core.autocrlf', 'false');
  if (o.identity !== false) for (const [k, v] of [['user.name', 't'], ['user.email', 't@t']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(repo, 'chk.mjs'), 'import fs from "node:fs"; if (fs.existsSync("bad.txt") && fs.readFileSync("bad.txt", "utf8") === "bad") { console.log("red: bad.txt"); process.exitCode = 1; }');
  for (const [f, text] of Object.entries(o.files ?? {})) fs.writeFileSync(path.join(repo, f), text);
  g(repo, 'add', '-A');
  g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { base, repo, gate: `${NODE} chk.mjs` };
}
type R = ReturnType<typeof repoWith>;

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const phaseIs = (w: World, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const texts = (w: World, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const why = (w: World, id: string, name: string) => row(w, id).job!.notMerged.find((x) => x.name === name)?.why;
/** No fix tries and no planner: a red check leaves the task undone and nothing else starts. */
const ceiling = (w: World, tries = 0, redirects = 0) => {
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 3, max: 3 });
  w.store.putSetting('jobs.fixTries', tries);
  w.store.putSetting('jobs.redirects', redirects);
};
/** A reply for the request whose last user text holds `on`: it writes `file`, then says done. The most specific `on` goes first (the first reply that fits is taken). */
const writes = (on: string, file: string, text: string): LoopTurn => ({ ...TURNS, on, tools: [write(file, text)] });
const WRITES = writes('Write ok into a.txt', 'a.txt', 'ok');
const world = async (when: LoopTurn[] = [WRITES], tries = 0, redirects = 0) => {
  const w = await bootLoop([...when, TURNS, TURNS, TURNS, TURNS]);
  ceiling(w, tries, redirects);
  return w;
};
async function start(w: World, R: R, extra: Record<string, unknown> = {}, prompt = 'Write ok into a.txt') {
  const spec = { title: 'T', tasks: [{ name: 'A', prompt, files: [] }], ...extra };
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  return id;
}

describe('checkSpec with a prompt', () => {
  const one = (t: Record<string, unknown>) => checkSpec({ tasks: [{ name: 'A', ...t }] });

  it('keeps a prompt task with an empty playbook', () => {
    expect(one({ prompt: 'Write ok into a.txt', files: [] })).toEqual({ value: { title: 'parallel run', copy: [], tasks: [{ name: 'A', slug: 'a', playbook: '', prompt: 'Write ok into a.txt', files: [] }] } });
  });

  it('refuses both, a blank prompt, a non-string prompt and one with a NUL', () => {
    expect(one({ playbook: 'a.reins.md', prompt: 'x' })).toEqual({ error: 'Task "A" has both a playbook and a prompt; give one.' });
    for (const prompt of ['', '   ', 5, null, 'a\0b']) expect(one({ prompt })).toEqual({ error: 'task A: prompt must be a non-empty string.' });
  });

  it('a task with neither keeps today\'s words, and a tasks file with only playbooks gives today\'s value', () => {
    expect(one({})).toEqual({ error: 'Task "A" has no playbook.' });
    expect(checkSpec({ title: 'T', gate: 'x', tasks: [{ name: 'A', playbook: 'a.reins.md', needs: [] }, { name: 'B', playbook: 'b.reins.md', model: 'm' }] })).toEqual({
      value: { title: 'T', gate: 'x', copy: [], tasks: [{ name: 'A', slug: 'a', playbook: 'a.reins.md', needs: [] }, { name: 'B', slug: 'b', playbook: 'b.reins.md', model: 'm' }] },
    });
  });
});

describe('a prompt task in a run', () => {
  it('lands in wave mode: it logs a run, finishes, and its change is kept', async () => {
    const w = await world();
    const R = repoWith();
    const id = await start(w, R, { gate: R.gate });
    const s = sid(w, id, 'A');
    await until(() => w.rows(s, 'run_finished').length > 0, 30_000);
    expect(w.rows(s, 'run_started').length).toBeGreaterThan(0);
    expect(texts(w, s)).toEqual(['Write ok into a.txt']);
    await until(() => row(w, id).job!.merged.includes('A'), 30_000);
    expect(row(w, id).job!.notMerged).toEqual([]);
  });

  it('measure (both halves): a check that needs a file only the install makes lands with install and is undone without', async () => {
    const gate = `${NODE} -e "require('fs').accessSync('node_modules/.ok')"`;
    const install = `${NODE} -e "require('fs').mkdirSync('node_modules',{recursive:true});require('fs').writeFileSync('node_modules/.ok','')"`;
    const w = await world();
    const R = repoWith();
    const withIt = await start(w, R, { gate, install });
    await until(() => row(w, withIt).job!.merged.includes('A'), 30_000);
    const w2 = await world();
    const R2 = repoWith();
    const without = await start(w2, R2, { gate });
    await until(() => why(w2, without, 'A') === 'check failed, undone', 30_000);
  });

  it('the planner is told the prompt', async () => {
    const when = [
      { on: 'You are its planner', text: 'DIRECTION: write ok into bad.txt\nREASON: the check reads it\nREINS: done' },
      writes('Your earlier approach', 'bad.txt', 'ok'),
      writes('Write bad into bad.txt', 'bad.txt', 'bad'),
    ];
    const w = await world(when, 0, 1);
    const R = repoWith();
    const id = await start(w, R, { gate: R.gate, approve: 'fence' }, 'Write bad into bad.txt');
    await until(() => row(w, id).job!.fix?.A?.planner !== undefined, 30_000);
    const planner = row(w, id).job!.fix!.A!.planner!;
    await until(() => texts(w, planner).length > 0, 30_000);
    expect(texts(w, planner).join('\n')).toContain('Write bad into bad.txt');
  });
});

describe('preview with a spec', () => {
  const body = (cwd: string, extra: Record<string, unknown> = {}) => ({ cwd, spec: { tasks: [{ name: 'A', prompt: 'x', files: [] }] }, ...extra });

  it('a folder that is not a repo answers notRepo, a file and a spec together or neither are 400', async () => {
    const w = await bootLoop();
    const R = repoWith();
    expect((await w.api('POST', '/api/parallel/preview', { body: body(tmpDir()) })).json).toEqual({ notRepo: true });
    for (const b of [body(R.repo, { file: 'tasks.json' }), { cwd: R.repo }]) {
      const r = await w.api('POST', '/api/parallel/preview', { body: b });
      expect(r.status).toBe(400);
      expect(r.json.error).toBe('Give a tasks file or a spec, not both.');
    }
    expect((await w.api('POST', '/api/parallel/preview', { body: body('rel') })).json.error).toBe('cwd must be an absolute path.');
  });

  it('dirty lists a changed and an untracked file; install is npm ci only with a lockfile', async () => {
    const w = await bootLoop();
    const R = repoWith({ files: { 'tracked.txt': 'a' } });
    let r = await w.api('POST', '/api/parallel/preview', { body: body(R.repo) });
    expect(r.status).toBe(200);
    expect(r.json.dirty).toEqual([]);
    expect(r.json.install).toBeUndefined();
    expect(r.json.spec.tasks[0]).toMatchObject({ name: 'A', prompt: 'x', playbook: '' });
    fs.writeFileSync(path.join(R.repo, 'tracked.txt'), 'b');
    fs.writeFileSync(path.join(R.repo, 'new file.txt'), 'c');
    fs.writeFileSync(path.join(R.repo, 'package-lock.json'), '{}');
    r = await w.api('POST', '/api/parallel/preview', { body: body(R.repo) });
    expect([...r.json.dirty].sort()).toEqual(['new file.txt', 'package-lock.json', 'tracked.txt']);
    expect(r.json.install).toBe('npm ci');
  });
});

describe('save', () => {
  const save = (w: World, R: R, files: string[]) => w.api('POST', '/api/parallel/save', { body: { cwd: R.repo, files } });
  const dirty = (R: R) => g(R.repo, 'status', '--porcelain');

  it('commits the listed changes and leaves the tree clean', async () => {
    const w = await bootLoop();
    const R = repoWith();
    fs.writeFileSync(path.join(R.repo, 'one.txt'), '1');
    fs.writeFileSync(path.join(R.repo, 'two.txt'), '2');
    const r = await save(w, R, ['two.txt', 'one.txt']);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(dirty(R)).toBe('');
    expect(g(R.repo, 'log', '-1', '--format=%s')).toBe(SAVED);
  });

  it('with no git email: the name words, and the tree is unchanged', async () => {
    const empty = path.join(loopTmp('parallel-prompt-cfg-'), 'gitconfig');
    bases.push(path.dirname(empty));
    fs.writeFileSync(empty, '[user]\n\tuseConfigOnly = true\n');
    const env = { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', EMAIL: '', GIT_AUTHOR_EMAIL: '', GIT_COMMITTER_EMAIL: '' };
    const was = { ...process.env };
    Object.assign(process.env, env); // bootLoop hands the server this process's env
    const w = await bootLoop([]).finally(() => { for (const k of Object.keys(env)) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } });
    const R = repoWith({ identity: false });
    fs.writeFileSync(path.join(R.repo, 'one.txt'), '1');
    const r = await save(w, R, ['one.txt']);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe(NAME_WORDS);
    expect(dirty(R)).toBe('?? one.txt');
    expect(g(R.repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'log', '-1', '--format=%s')).toBe('init');
  });

  it('refuses a secret-looking path and leaves the tree as it was; .env.example is fine', async () => {
    const w = await bootLoop();
    const R = repoWith();
    fs.writeFileSync(path.join(R.repo, '.env'), 'KEY=1');
    fs.writeFileSync(path.join(R.repo, 'a.txt'), '1');
    const r = await save(w, R, ['.env', 'a.txt']);
    expect(r.status).toBe(409);
    expect(r.json.error).toContain('Some of these should not go into git: .env.');
    expect(dirty(R).split('\n').sort()).toEqual(['?? .env', '?? a.txt']);
    fs.rmSync(path.join(R.repo, '.env'));
    fs.writeFileSync(path.join(R.repo, '.env.example'), 'KEY=');
    expect((await save(w, R, ['.env.example', 'a.txt'])).status).toBe(200);
  });

  it('sees a secret inside a new folder', async () => {
    const w = await bootLoop();
    const R = repoWith();
    fs.mkdirSync(path.join(R.repo, 'api'));
    fs.writeFileSync(path.join(R.repo, 'api', '.env'), 'KEY=1');
    fs.writeFileSync(path.join(R.repo, 'api', 'x.js'), '1');
    const r = await save(w, R, ['api/.env', 'api/x.js']);
    expect(r.status).toBe(409);
    expect(r.json.error).toContain('api/.env');
  });

  it('refuses a list that is not what is changed now', async () => {
    const w = await bootLoop();
    const R = repoWith();
    fs.writeFileSync(path.join(R.repo, 'a.txt'), '1');
    for (const files of [[], ['a.txt', 'b.txt'], ['b.txt']]) {
      const r = await save(w, R, files);
      expect(r.status).toBe(409);
      expect(r.json.error).toBe(MOVED_WORDS);
    }
    expect(dirty(R)).toBe('?? a.txt');
  });

  it('refuses in the middle of a merge, a folder that is no repo, and a bad body', async () => {
    const w = await bootLoop();
    const R = repoWith();
    fs.writeFileSync(path.join(R.repo, 'a.txt'), '1');
    fs.writeFileSync(path.join(R.repo, '.git', 'MERGE_HEAD'), g(R.repo, 'rev-parse', 'HEAD') + '\n');
    const r = await save(w, R, ['a.txt']);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe(MERGE_WORDS);
    expect((await w.api('POST', '/api/parallel/save', { body: { cwd: tmpDir(), files: [] } })).json.error).toBe('This folder is not in a git repository.');
    expect((await w.api('POST', '/api/parallel/save', { body: { cwd: R.repo } })).status).toBe(400);
    expect((await w.api('POST', '/api/parallel/save', { body: { cwd: 'rel', files: [] } })).json.error).toBe('cwd must be an absolute path.');
  });
});
