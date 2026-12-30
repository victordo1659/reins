import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEMPLATE_NAME } from '../src/agent-tools.js';
import { findSkills, homeSkillDir, readSkill, SKILL_NAME, skillTextProblem, type Skill } from '../src/skills.js';

let tmp: string;
let home: string;
let cwd: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-skills-'));
  home = path.join(tmp, 'home');
  cwd = path.join(tmp, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** One skill folder: `SKILL.md` with the given text, plus extra files. */
const put = (dir: string, text: string, files: Record<string, string> = {}) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), text);
  for (const [f, t] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), t);
  }
};
const fm = (name: string, description: string, body = 'Body.') => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;
const own = (name: string, text: string, files?: Record<string, string>) => put(path.join(home, 'skills', name), text, files);
const proj = (name: string, text: string) => put(path.join(cwd, '.agents', 'skills', name), text);
const PROJECT = { id: 'skills-project', label: 'Project', read: true, paths: [{ path: '.agents/skills' }, { path: '.claude/skills' }] };
const find = (sources = [PROJECT], env: NodeJS.ProcessEnv = {}) => findSkills({ home, cwd, sources, env });
const byName = (list: Skill[], name: string) => list.find((s) => s.name === name);

describe('findSkills', () => {
  it('finds flat and grouped folders by SKILL.md and does not enter a skill further', () => {
    own('flat', fm('flat', 'A flat one.'));
    put(path.join(home, 'skills', 'group', 'inner'), fm('inner', 'Grouped.'));
    put(path.join(home, 'skills', 'flat', 'nested'), fm('nested', 'Inside a skill.'));
    const list = find();
    expect(list.map((s) => s.name).sort()).toEqual(['flat', 'inner']);
    expect(byName(list, 'inner')).toMatchObject({ source: 'home', description: 'Grouped.' });
  });

  it('a linked skill folder at the top level is found', () => {
    const target = path.join(tmp, 'elsewhere', 'linked-one');
    put(target, fm('linked-one', 'Behind a link.'));
    fs.mkdirSync(path.join(home, 'skills'), { recursive: true });
    fs.symlinkSync(target, path.join(home, 'skills', 'linked-one'), 'junction');
    expect(byName(find(), 'linked-one')).toMatchObject({ description: 'Behind a link.' });
  });

  it('skips dot entries', () => {
    own('.trash', fm('trashed', 'Gone.'));
    put(path.join(home, 'skills', '.system', 'sys'), fm('sys', 'Hidden.'));
    expect(find()).toEqual([]);
  });

  it('the front matter name wins when valid, else the folder name', () => {
    own('folder-a', fm('chosen-name', 'x'));
    own('folder-b', fm('Not Valid', 'x'));
    own('folder-c', 'No front matter.\n');
    expect(find().map((s) => s.name).sort()).toEqual(['chosen-name', 'folder-b', 'folder-c']);
  });

  it('a | description is read whole and collapsed', () => {
    own('multi', '---\nname: multi\ndescription: |\n  First line\n  second   line\n\n  third\n---\nBody\n');
    expect(byName(find(), 'multi')!.description).toBe('First line second line third');
  });

  it('a long description is cut at 250 with ...', () => {
    own('long', fm('long', 'x'.repeat(400)));
    const d = byName(find(), 'long')!.description;
    expect(d).toBe(`${'x'.repeat(250)}...`);
  });

  it('no description uses the first body line that is not a heading', () => {
    own('nodesc', '---\nname: nodesc\n---\n# Title\n\nDoes the thing\nmore\n');
    const s = byName(find(), 'nodesc')!;
    expect(s.description).toBe('Does the thing');
    expect(s.problem).toBeUndefined();
  });

  it('no description and an empty body gives the problem, and the skill is not usable', () => {
    own('blank', '---\nname: blank\n---\n');
    const s = byName(find(), 'blank')!;
    expect(s.problem).toBe('has no description, so the agent cannot tell when to use it');
  });

  it('disable-model-invocation sets userOnly', () => {
    own('quiet', '---\nname: quiet\ndescription: Only by hand.\ndisable-model-invocation: true\n---\nB\n');
    own('loud', fm('loud', 'By anyone.'));
    const list = find();
    expect(byName(list, 'quiet')!.userOnly).toBe(true);
    expect(byName(list, 'loud')!.userOnly).toBeUndefined();
  });

  it('home beats the project and the loser is listed with shadowedBy', () => {
    own('same', fm('same', 'From home.'));
    proj('same', fm('same', 'From the project.'));
    proj('only-here', fm('only-here', 'Project only.'));
    const list = find();
    const same = list.filter((s) => s.name === 'same');
    expect(same.map((s) => [s.source, s.shadowedBy])).toEqual([['home', undefined], ['skills-project', 'home']]);
    expect(byName(list, 'only-here')!.source).toBe('skills-project');
  });

  it('a missing source path is skipped; project sources read in their order', () => {
    proj('a', fm('a', 'one'));
    put(path.join(cwd, '.claude', 'skills', 'b'), fm('b', 'two'));
    expect(find().map((s) => s.name)).toEqual(['a', 'b']);
  });

  it('a dirEnv path reads the folder the variable names', () => {
    const cfg = path.join(tmp, 'cfg');
    put(path.join(cfg, 'skills', 'from-env'), fm('from-env', 'Env.'));
    const src = { id: 'skills-x', label: 'X', read: false, paths: [{ path: '~/.x/skills', dirEnv: 'X_DIR' }] };
    const list = findSkills({ home, cwd, sources: [src], env: { X_DIR: cfg }, browse: true });
    expect(byName(list, 'from-env')).toMatchObject({ source: 'skills-x', read: false });
  });

  it('a Browse source is scanned only when asked (the agent and the palette never pay for it)', () => {
    const cfg = path.join(tmp, 'cfg2');
    put(path.join(cfg, 'skills', 'far-one'), fm('far-one', 'Far.'));
    const src = { id: 'skills-y', label: 'Y', read: false, paths: [{ path: '~/.y/skills', dirEnv: 'Y_DIR' }] };
    expect(find([src], { Y_DIR: cfg }).some((s) => s.name === 'far-one')).toBe(false);
    expect(findSkills({ home, cwd, sources: [src], env: { Y_DIR: cfg }, browse: true }).some((s) => s.name === 'far-one')).toBe(true);
  });

  it('a project folder that is a link out of the project is not read', () => {
    const outside = path.join(tmp, 'outside');
    put(path.join(outside, 'sneaky'), fm('sneaky', 'Out.'));
    fs.mkdirSync(path.join(cwd, '.agents'), { recursive: true });
    fs.symlinkSync(outside, path.join(cwd, '.agents', 'skills'), 'junction');
    expect(find()).toEqual([]);
  });

  it('bad YAML is a problem, not a throw', () => {
    own('broken', '---\nname: [unclosed\n---\nBody\n');
    const s = byName(find(), 'broken')!;
    expect(s.problem).toMatch(/^front matter could not be read/);
  });

  it('SKILL_NAME is the template name rule', () => {
    expect(SKILL_NAME.source).toBe(TEMPLATE_NAME.source);
  });
});

describe('skill triggers', () => {
  const withTriggers = (value: string) => `---\nname: t\ndescription: A skill.\ntriggers: ${value}\n---\nBody.\n`;
  const load = (text: string) => { own('t', text); return byName(find(), 't')!; };

  it('triggers: [pdf, acrobat] is read', () => {
    expect(load(withTriggers('[pdf, acrobat]')).triggers).toEqual(['pdf', 'acrobat']);
  });

  it('a skill with no triggers has none', () => {
    expect(load(fm('t', 'A skill.')).triggers).toBeUndefined();
  });

  it('a string value, a non-string entry and a 41-character entry are each dropped, and the skill still loads', () => {
    const s = load(withTriggers('pdf'));
    expect(s.triggers).toBeUndefined();
    expect(s.problem).toBeUndefined();
    const mixed = load(withTriggers(`[pdf, 42, ${'x'.repeat(41)}, acrobat]`));
    expect(mixed.triggers).toEqual(['pdf', 'acrobat']);
    expect(mixed.problem).toBeUndefined();
    expect(load(withTriggers(`[${'x'.repeat(41)}]`)).triggers).toBeUndefined();
  });

  it('an entry of one line only, at most 20 entries', () => {
    expect(load(withTriggers('["two\\nlines", ok]')).triggers).toEqual(['ok']);
    const many = Array.from({ length: 25 }, (_, i) => `w${i}`);
    expect(load(withTriggers(`[${many.join(', ')}]`)).triggers).toEqual(many.slice(0, 20));
  });
});

describe('readSkill', () => {
  const get = (name: string) => byName(find(), name)!;

  it('gives begin and end marks, the body, and the file list', async () => {
    own('rn', fm('rn', 'Notes.', 'Step one.'), { 'scripts/run.sh': 'echo', 'references/a.md': 'a', '.hidden/x': 'x' });
    const r = await readSkill(get('rn'));
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('[skill rn begins]\nStep one.');
    expect(r.text).toContain('[skill rn ends]');
    expect(r.text).not.toContain('description: Notes.');
    expect(r.text).toContain(`Files in ${fs.realpathSync(path.join(home, 'skills', 'rn'))}:`);
    expect(r.text).toContain('- references/a.md');
    expect(r.text).toContain('- scripts/run.sh');
    expect(r.text).not.toContain('.hidden');
  });

  it('file reads one file of the skill', async () => {
    own('rn', fm('rn', 'Notes.'), { 'references/a.md': 'alpha text' });
    expect(await readSkill(get('rn'), 'references/a.md')).toEqual({ text: 'alpha text' });
  });

  it('refuses ../x, an absolute path, and a link inside the skill that leads out', async () => {
    own('rn', fm('rn', 'Notes.'));
    fs.writeFileSync(path.join(home, 'skills', 'secret.txt'), 'top secret');
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'top secret');
    fs.symlinkSync(outside, path.join(home, 'skills', 'rn', 'out'), 'junction');
    for (const file of ['../secret.txt', path.join(home, 'skills', 'secret.txt'), 'out/secret.txt']) {
      const r = await readSkill(get('rn'), file);
      expect(r.error, file).toBe(true);
      expect(r.text, file).not.toContain('top secret');
      expect(r.text, file).toMatch(/^Blocked by Reins/);
    }
  });

  it('a missing file is an error with words', async () => {
    own('rn', fm('rn', 'Notes.'));
    const r = await readSkill(get('rn'), 'nope.md');
    expect(r).toMatchObject({ error: true });
    expect(r.text).toContain('no file');
  });

  it('a long file ends with the cut words and the absolute path', async () => {
    own('rn', fm('rn', 'Notes.'), { 'big.txt': 'y'.repeat(130_000) });
    const r = await readSkill(get('rn'), 'big.txt');
    const abs = path.join(fs.realpathSync(path.join(home, 'skills', 'rn')), 'big.txt');
    expect(r.text.endsWith(`[cut: about 10,000 more characters, from line 1 of 1, are in ${abs}. Read that file with offset 1 before you rely on what is missing.]`)).toBe(true);
    expect(r.text.length).toBeLessThan(121_000);
  });

  it('text goes through the redaction function when one is given', async () => {
    own('rn', fm('rn', 'Notes.', 'key SECRET here'));
    const r = await readSkill(get('rn'), undefined, { redact: (t) => t.replace('SECRET', '[hidden]') });
    expect(r.text).toContain('key [hidden] here');
  });

  it('a long file list is cut at 200 with a count', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 205; i++) files[`f/${String(i).padStart(3, '0')}.txt`] = '';
    own('rn', fm('rn', 'Notes.'), files);
    const r = await readSkill(get('rn'));
    expect(r.text).toContain('(and 6 more)');
  });
});

describe('a skill folder that is also a playbook (W31)', () => {
  it('sets playbook to the absolute path when playbook.reins.md is a plain file, and not for a folder of that name', () => {
    own('with', fm('with', 'Has steps.'), { 'playbook.reins.md': '---\nreins: 1\n---\n' });
    own('without', fm('without', 'Plain.'));
    own('dirnamed', fm('dirnamed', 'A folder is not a file.'));
    fs.mkdirSync(path.join(home, 'skills', 'dirnamed', 'playbook.reins.md'));
    const list = find();
    expect(byName(list, 'with')!.playbook).toBe(path.join(home, 'skills', 'with', 'playbook.reins.md'));
    expect(byName(list, 'without')!.playbook).toBeUndefined();
    expect(byName(list, 'dirnamed')!.playbook).toBeUndefined();
  });

  it('skillTextProblem is the pure front matter check: the same words findSkills gives', () => {
    expect(skillTextProblem(fm('ok-one', 'Fine.'), 'ok-one')).toBeUndefined();
    expect(skillTextProblem('---\nname: x\ndescription: [\n---\nB\n', 'x')).toMatch(/^front matter could not be read: /);
    expect(skillTextProblem('---\nname: x\n---\n# H\n', 'x')).toBe('has no description, so the agent cannot tell when to use it');
    expect(skillTextProblem(fm('Bad_Name', 'D.'), 'Bad_Folder')).toBe('the name must be lowercase letters, digits and hyphens');
    own('bad', '---\nname: bad\n---\n');
    expect(byName(find(), 'bad')!.problem).toBe(skillTextProblem('---\nname: bad\n---\n', 'bad'));
  });

  it('homeSkillDir gives the real folder of a real home skill, and nothing for a link, a dot name, a path or a miss', () => {
    own('real-one', fm('real-one', 'Mine.'));
    expect(homeSkillDir(home, 'real-one')).toBe(fs.realpathSync(path.join(home, 'skills', 'real-one')));
    const target = path.join(tmp, 'elsewhere', 'linked-one');
    put(target, fm('linked-one', 'Behind a link.'));
    fs.symlinkSync(target, path.join(home, 'skills', 'linked-one'), 'junction');
    expect(homeSkillDir(home, 'linked-one')).toBeUndefined();
    for (const n of ['', '.trash', '../elsewhere', 'a/b', 'a\\b', 'missing']) expect(homeSkillDir(home, n)).toBeUndefined();
  });
});