// The bundled `skills-build` mod: the skills that the Build task and Milestone playbooks tell the agent to load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { usableSkills } from '../src/agent-tools.js';
import { find, items, loadItem, namesBlock, type FindCtx } from '../src/finder.js';
import { skillSourcesOf } from '../src/mods/actions.js';
import { loadMods } from '../src/mods/loader.js';
import { findSkills, readSkill } from '../src/skills.js';
import { bootLoop, cleanup } from './http-helpers.js';

const bundledDir = fileURLToPath(new URL('../src/mods/', import.meta.url));
const own = path.join(bundledDir, 'skills-build');
const undo: Array<() => void> = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) f(); await cleanup(); });

/** The names a playbook text tells the agent to load: its `skills:` lines, `skill:<name>`, and the `skills [..]` of a helper. */
const namesIn = (text: string): string[] => [
  ...[...text.matchAll(/^skills:(.*)$/gm)].flatMap((m) => m[1]!.split(',').map((s) => s.trim())),
  ...[...text.matchAll(/\bskill:([a-z0-9-]+)/g)].map((m) => m[1]!),
  ...[...text.matchAll(/\bskills \[([^\]]*)\]/g)].flatMap((m) => [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!)),
];
const templates = fs.readdirSync(bundledDir).filter((d) => d.startsWith('template-')).flatMap((d) => fs.readdirSync(path.join(bundledDir, d)).filter((f) => f.endsWith('.reins.md')).map((f) => path.join(bundledDir, d, f)));
const asked = [...new Set(templates.flatMap((f) => namesIn(fs.readFileSync(f, 'utf8'))))].sort();

const put = (root: string, name: string, body = 'mine') => {
  const d = path.join(root, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: My own way\n---\n${body}\n`);
};

/** The real bundled mods, and with `userMod` a mod of the user that reads a folder under the user's home. */
async function setup(userMod?: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skbuild-'));
  undo.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const [home, cwd, userDir, far] = ['home', 'proj', 'mods', 'far'].map((d) => path.join(tmp, d)) as [string, string, string, string];
  for (const d of [home, cwd, userDir, far]) fs.mkdirSync(d);
  if (userMod) {
    fs.mkdirSync(path.join(userDir, userMod));
    // order 99: later than the bundled one by every rule
    fs.writeFileSync(path.join(userDir, userMod, 'mod.json'), JSON.stringify({ reins: 1, id: userMod, kind: 'skills', version: '1.0.0', label: 'Mine', description: 'x', order: 99, read: true, paths: [{ path: '~/.mine/skills', dirEnv: 'MY_SKILLS' }] }));
  }
  const mods = await loadMods({ bundledDir, userDir, home, disabled: new Set(), trusted: () => false, env: {} });
  undo.push(() => mods.dispose());
  const all = () => findSkills({ home, cwd, sources: skillSourcesOf(mods), env: { MY_SKILLS: far } });
  const used = (name: string) => usableSkills(all()).filter((s) => s.name === name);
  const ctx = { skills: () => usableSkills(all()), readSkill: async (n: string) => (await readSkill(used(n)[0]!)).text, playbooks: () => [], blocks: () => [], specs: () => [], mcp: { tools: () => ({ tools: [], notes: [], starting: [] }) }, loaded: new Set(), signal: new AbortController().signal } as unknown as FindCtx;
  return { mods, home, cwd, far, all, used, ctx };
}

describe('skills-build', () => {
  it('every skill a bundled playbook names is shipped, and the mod ships no other', async () => {
    const x = await setup();
    expect(asked.length).toBeGreaterThan(0);
    expect(x.mods.mods.find((m) => m.id === 'skills-build')).toMatchObject({ kind: 'skills', problems: [] });
    const shipped = x.all().filter((s) => s.source === 'skills-build');
    expect(shipped.map((s) => s.name).sort()).toEqual(asked);
    for (const s of shipped) {
      expect(s, s.name).toMatchObject({ read: true });
      expect(s.problem, s.name).toBeUndefined();
      const { text, error } = await readSkill(s);
      expect(error).toBeUndefined();
      expect(text).not.toContain('[cut:');
    }
  });

  it('text only: no script, no other tool, no skill that is not shipped; the licence is with it', () => {
    const files = (fs.readdirSync(own, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(own, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort();
    expect(files).toEqual(['LICENSE.txt', 'mod.json', ...asked.map((n) => `skills/${n}/SKILL.md`)]);
    for (const n of asked) {
      const text = fs.readFileSync(path.join(own, 'skills', n, 'SKILL.md'), 'utf8');
      expect(text, n).not.toMatch(/superpowers|sub-?skill|claude|codex|general-purpose|EnterWorktree|human partner|https?:|npm (ci|install)|pip install/i);
      for (const [, file] of text.matchAll(/\]\(([^)]+)\)/g)) expect.fail(`${n} links to ${file}`);
    }
    const licence = fs.readFileSync(path.join(own, 'LICENSE.txt'), 'utf8');
    for (const words of ['MIT License', 'Jesse Vincent', '522986dabe61efd8bee711a6ffe30df679cf6195']) expect(licence).toContain(words);
  });

  it.each(['home', 'project', 'a mod of the user'])('a skill of the same name from %s wins', async (where) => {
    const x = await setup('my-skills');
    const root = where === 'home' ? path.join(x.home, 'skills') : where === 'project' ? path.join(x.cwd, '.claude', 'skills') : path.join(x.far, 'skills');
    for (const n of [...asked, 'ffmpeg']) put(root, n, `my ${n}`);
    for (const n of [...asked, 'ffmpeg']) {
      const got = x.used(n);
      expect(got, n).toHaveLength(1);
      expect((await readSkill(got[0]!)).text, n).toContain(`my ${n}`);
      expect(x.all().find((s) => s.name === n && /^skills-(build|media)$/.test(s.source))?.shadowedBy, n).toBe(got[0]!.source);
    }
    // the user's own is listed like any other skill of theirs
    expect(namesBlock(items(x.ctx))).toContain('writing-plans');
  });

  it('their names are not in the prompt, and they are found and loaded all the same', async () => {
    const x = await setup();
    const names = namesBlock(items(x.ctx));
    expect(names).toContain('ffmpeg');
    for (const n of asked) {
      expect(names, n).not.toContain(n);
      expect(await find(x.ctx, n.replaceAll('-', ' ')), n).toContain(`skill:${n}`);
      expect((await loadItem(x.ctx, `skill:${n}`)).text, n).toContain(`[skill ${n} begins]`);
    }
  });

  it('in a real chat the playbook does not call them missing, and a load gives the text', async () => {
    const load = (id: string) => ({ name: 'reins_load', input: { id } });
    const w = await bootLoop([{ tools: [load('playbook:template-milestone'), load('skill:writing-plans')], text: 'loaded' }]);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'yo');
    await w.settled(id, 1);
    const wire = JSON.stringify(w.fake.requests.at(-1)!.body.messages);
    expect(wire).toContain('Skills its steps use: writing-plans');
    expect(wire).not.toContain('not installed here');
    expect(wire).toContain('[skill writing-plans begins]');
  });
});
