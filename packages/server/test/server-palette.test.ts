// W23 T4: GET /api/palette?cwd=, and the server reading a `/` message once (actions.message). A real server on the fake provider.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from './helpers.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

afterEach(cleanup);
vi.setConfig({ testTimeout: 90_000 }); // each test boots a server and the real loop; a loaded machine is slow

const GOOD = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';
const skill = (home: string, name: string, extra = '') => {
  const d = path.join(home, 'skills', name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: Write release notes from the git log\n${extra}---\nBody of ${name}.\n`);
};
const playbook = (cwd: string, name: string) => {
  fs.mkdirSync(path.join(cwd, '.reins', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.reins', 'workflows', `${name}.reins.md`), GOOD);
};
const palette = async (w: LoopWorld, cwd: string) => (await w.api('GET', `/api/palette?cwd=${encodeURIComponent(cwd)}`)).json as {
  items: Array<{ name: string; category: string; call?: { action: string; body?: Record<string, unknown> }; open?: string; chip?: string }>; shadowed: unknown[]; problems: unknown[];
};
const idle = (w: LoopWorld, id: string) => until(() => (w.rows(id, 'status').at(-1)?.data as { status?: string } | undefined)?.status === 'idle', 40_000);

const ended = async (w: LoopWorld, id: string) => { await until(() => w.rows(id, 'turn_ended').length >= 1, 40_000); await idle(w, id); };

describe('GET /api/palette', () => {
  it('needs an absolute cwd', async () => {
    const w = await bootLoop();
    expect((await w.api('GET', '/api/palette')).status).toBe(400);
    expect((await w.api('GET', '/api/palette?cwd=rel')).status).toBe(400);
  });

  it('gives each folder its own playbooks, with commands, templates, skills and tags in order', async () => {
    const w = await bootLoop();
    const other = tmpDir();
    playbook(w.cwd, 'fix-cart');
    playbook(other, 'ship-it');
    skill(w.dir, 'release-notes');
    const a = await palette(w, w.cwd);
    const b = await palette(w, other);
    const names = (p: typeof a, cat: string) => p.items.filter((i) => i.category === cat).map((i) => i.name);
    expect(names(a, 'Playbooks')).toContain('fix-cart');
    expect(names(a, 'Playbooks')).not.toContain('ship-it');
    expect(names(b, 'Playbooks')).toContain('ship-it');
    expect(names(a, 'Playbooks')).toContain('template-explain');
    expect(names(a, 'Chat')).toEqual(expect.arrayContaining(['stop', 'compress']));
    expect(names(a, 'Skills')).toEqual(['release-notes', 'dispatching-parallel-agents', 'requesting-code-review', 'systematic-debugging', 'test-driven-development', 'using-git-worktrees', 'writing-plans', 'ffmpeg', 'subtitles']);   // the home's, then the bundled ones
    expect(names(a, 'Tags').length).toBeGreaterThan(0);
    const cats = [...new Set(a.items.map((i) => i.category))];
    expect(cats.indexOf('Chat')).toBeLessThan(cats.indexOf('Playbooks'));
    expect(cats.indexOf('Playbooks')).toBeLessThan(cats.indexOf('Skills'));
    expect(cats.indexOf('Skills')).toBeLessThan(cats.indexOf('Tags'));
    expect(a.items.find((i) => i.name === 'fix-cart')?.call?.body).toEqual({ path: path.join(w.cwd, '.reins', 'workflows', 'fix-cart.reins.md') });
  });
});

describe('a / message is read on the server, once', () => {
  it('/stop while a turn runs stops it at once', async () => {
    const w = await bootLoop([{ text: 'never shown', hangMs: 60_000 }]);
    const id = await w.session();
    expect((await w.say(id, 'work')).status).toBe(200);
    await until(() => w.fake.requests.some((r) => r.path.endsWith('/messages')), 40_000);
    const r = await w.say(id, '/stop');
    expect(r.status).toBe(200);
    await idle(w, id);
    await until(() => w.fake.aborted() === 1, 5_000);
  });

  it('/compress runs the compress action', async () => {
    const w = await bootLoop([{ text: 'ONE' }]);
    const id = await w.session();
    await w.say(id, 'hello');
    await ended(w, id);
    const direct = await w.post(id, 'compress');
    await idle(w, id);
    const typed = await w.say(id, '/compress');
    expect(typed.status).toBe(direct.status);
  });

  it('/<template> task starts the template; a template without a task is 400', async () => {
    const w = await bootLoop();
    const id = await w.session();
    expect((await w.say(id, '/template-explain')).json.error).toMatch(/\/template-explain needs a task\./);
    const r = await w.say(id, '/template-explain Explain the loop');
    expect(r.status).toBe(200);
    await until(() => w.rows(id).some((x) => x.type === 'run_started'), 40_000);
    await idle(w, id);
  });

  it('/<saved> alone runs it; /<saved> extra is 400 "takes no text"; /run alone is 400 "needs"', async () => {
    const w = await bootLoop();
    playbook(w.cwd, 'fix-cart');
    const id = await w.session();
    const extra = await w.say(id, '/fix-cart in cart.js');
    expect(extra.status).toBe(400);
    expect(extra.json.error).toBe('/fix-cart takes no text.');
    const run = await w.say(id, '/run');
    expect(run.status).toBe(400);
    expect(run.json.error).toBe('/run needs a path.');
    expect((await w.say(id, '/fix-cart')).status).toBe(200);
    // the playbook is opened as the run action opens it: it asks to be trusted before it runs
    await until(() => w.rows(id, 'question').some((q) => (q.data as { kind?: string }).kind === 'trust'), 40_000);
  });

  it('/<skill> task sends the task with the skill; no task is 400; a skill beside tags is 400', async () => {
    const w = await bootLoop([{ text: 'DONE' }]);
    skill(w.dir, 'release-notes');
    const id = await w.session();
    const none = await w.say(id, '/release-notes');
    expect(none.status).toBe(400);
    expect(none.json.error).toBe('Say the task after /release-notes.');
    const r = await w.say(id, '/release-notes do it');
    expect(r.status).toBe(200);
    await ended(w, id);
    expect(w.rows(id, 'message').at(-1)?.data).toMatchObject({ text: 'do it' });
    const both = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: '/release-notes x', tags: [{ tag: 'read-only' }] } });
    expect(both.status).toBe(400);
    expect(both.json.error).toBe('Skills and tags cannot go in one message.');
  });

  it('skills in the body: an unknown one is 400, tags with skills is 400, a non-list is 400', async () => {
    const w = await bootLoop();
    skill(w.dir, 'release-notes');
    const id = await w.session();
    const post = (body: unknown) => w.api('POST', `/api/sessions/${id}/message`, { body });
    expect((await post({ text: 'x', skills: ['nope'] })).json.error).toBe('There is no skill "nope".');
    expect((await post({ text: 'x', skills: 'release-notes' })).status).toBe(400);
    const both = await post({ text: 'x', skills: ['release-notes'], tags: [{ tag: 'read-only' }] });
    expect(both.status).toBe(400);
    expect(both.json.error).toBe('Skills and tags cannot go in one message.');
  });

  it('/mods opens a view in the app (400), an unknown /x is 400, a path is plain text', async () => {
    const w = await bootLoop([{ text: 'FINE' }]);
    const id = await w.session();
    expect((await w.say(id, '/mods')).json.error).toBe('/mods opens a view in the app.');
    const unk = await w.say(id, '/zzz do it');
    expect(unk.status).toBe(400);
    expect(unk.json.error).toBe('There is no command /zzz. Type / to see them all.');
    expect((await w.say(id, '/etc/hosts is a file')).status).toBe(200);
    await ended(w, id);
  });
});
