import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findSkills, type SkillSource } from '../src/skills.js';

let tmp = '';
afterEach(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); tmp = ''; });
const skill = (dir: string) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: x\ndescription: a test skill\n---\nbody\n'); };
const setup = () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skmod-'));
  const mod = path.join(tmp, 'mod'), home = path.join(tmp, 'home'), cwd = path.join(tmp, 'proj');
  for (const d of [mod, home, cwd]) fs.mkdirSync(d, { recursive: true });
  skill(path.join(mod, 'skills', 'x'));
  return { mod, home, cwd };
};
const src = (dir?: string, p = '@mod/skills'): SkillSource => ({ id: 'skills-media', read: true, paths: [{ path: p }], ...(dir ? { dir } : {}) });

describe('@mod/ skill paths', () => {
  it('a source with dir finds the skill', () => {
    const { mod, home, cwd } = setup();
    expect(findSkills({ home, cwd, sources: [src(mod)] }).map((s) => s.name)).toEqual(['x']);
  });
  it('no dir finds nothing', () => {
    const { home, cwd } = setup();
    expect(findSkills({ home, cwd, sources: [src()] })).toEqual([]);
  });
  it('a path that climbs out of the mod finds nothing', () => {
    const { mod, home, cwd } = setup();
    skill(path.join(tmp, 'outside', 'y'));
    expect(findSkills({ home, cwd, sources: [src(mod, '@mod/../outside')] })).toEqual([]);
  });
  it('a link inside is not followed', () => {
    const { mod, home, cwd } = setup();
    fs.rmSync(path.join(mod, 'skills', 'x'), { recursive: true });
    skill(path.join(tmp, 'elsewhere', 'x'));
    try { fs.symlinkSync(path.join(tmp, 'elsewhere', 'x'), path.join(mod, 'skills', 'x'), 'junction'); } catch { return; }
    expect(findSkills({ home, cwd, sources: [src(mod)] })).toEqual([]);
  });
});
