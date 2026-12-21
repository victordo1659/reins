import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countsLine, namesBlock, type FindCtx, type Item } from '../src/finder.js';
import { findSkills, type SkillSource } from '../src/skills.js';

const FIXTURE = path.join(__dirname, 'fixtures', 'hermes-home');
const MANIFEST = path.join(__dirname, '..', 'src', 'mods', 'skills-hermes', 'mod.json');
const bundled = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as SkillSource;

let tmp: string;
let hermes: string;
let home: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-skillsherm-'));
  hermes = path.join(tmp, 'hermes');
  home = path.join(tmp, 'home');
  fs.mkdirSync(home);
  fs.cpSync(FIXTURE, hermes, { recursive: true });
  // node_modules is git-ignored, so the nested skill is made here and not kept in the fixture.
  const nested = path.join(hermes, 'skills', 'tooling', 'scripts', 'node_modules', 'x');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, 'SKILL.md'), '---\nname: nested-x\ndescription: Must not be listed.\n---\nBody.\n');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const env = (h = hermes): NodeJS.ProcessEnv => ({ HERMES_HOME: h, HOME: home, USERPROFILE: home });
const list = (read: boolean, browse: boolean, e = env()) =>
  findSkills({ home: path.join(tmp, 'reins'), cwd: tmp, sources: [{ ...bundled, read }], env: e, browse });

describe('skills-hermes', () => {
  it('read false: the agent gets nothing, Browse lists the live skills', () => {
    expect(list(false, false)).toEqual([]);
    const got = list(false, true);
    expect(got.length).toBe(7);
    expect(got.every((s) => s.source === 'skills-hermes' && !s.read)).toBe(true);
  });

  it('read true: the live skills are listed from HERMES_HOME with source skills-hermes', () => {
    const got = list(true, false);
    expect(got.every((s) => s.source === 'skills-hermes' && s.read)).toBe(true);
    expect(got.map((s) => s.name).sort()).toEqual(['Bad_Name', 'alpha', 'beta', 'paper-notes', 'shared', 'shared', 'tooling']);
  });

  it('skips .archive and a skill nested in node_modules', () => {
    const names = list(true, false).map((s) => s.name);
    expect(names).toHaveLength(7);
    expect(names).not.toContain('old-skill');
    expect(names).not.toContain('nested-x');
  });

  it('marks the duplicate shadowedBy and the bad name with a problem', () => {
    const got = list(true, false);
    const shared = got.filter((s) => s.name === 'shared');
    expect(shared.map((s) => s.shadowedBy)).toEqual([undefined, 'skills-hermes']);
    expect(got.find((s) => s.name === 'Bad_Name')?.problem).toMatch(/lowercase/);
  });

  it('path 2 does not double the list', () => {
    const got = list(true, false);
    expect(got).toHaveLength(7);
    expect(new Set(got.map((s) => s.dir)).size).toBe(got.length);
  });

  it('PIN: 400 skills are still one short counts line with no skill name; the names block (W52) holds all 400', () => {
    const root = path.join(tmp, 'many');
    for (let i = 0; i < 400; i++) {
      const d = path.join(root, 'skills', `pinned-skill-${i}`);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: pinned-skill-${i}\ndescription: Skill number ${i}.\n---\nBody.\n`);
    }
    const line = (n: number) => {
      const all = findSkills({ home: path.join(tmp, 'reins'), cwd: tmp, sources: [{ ...bundled, read: true }], env: env(root) }).slice(0, n);
      const ctx = { skills: () => all, playbooks: () => [], blocks: () => [], specs: () => [], loaded: new Set<string>() } as unknown as FindCtx;
      return countsLine(ctx, { mcp: 0 });
    };
    const big = line(400);
    expect(big).toContain('400 skills');
    expect(big).not.toContain('\n');
    expect(big).not.toContain('pinned-skill');
    // The 0-skill line is empty (nothing installed), so the base is the 1-skill line.
    expect(big.length - line(1).length).toBeLessThan(40);
    const all = findSkills({ home: path.join(tmp, 'reins'), cwd: tmp, sources: [{ ...bundled, read: true }], env: env(root) });
    const names = namesBlock(all.map((s) => ({ kind: 'skill', id: `skill:${s.name}`, name: s.name, line: s.description ?? '', words: '' }) as unknown as Item));
    expect(names).toContain('pinned-skill-399');
    expect(names).toContain('pinned-skill-0');
  });
});
