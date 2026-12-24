// Undo of a whole skill or playbook removes what Reins wrote and nothing a person wrote, and a save never harms text it was not asked to change.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMods } from '../src/engines.js';
import { saveSkill } from '../src/skill-save.js';
import { shaOf, undoSkill, type SkillRow } from '../src/skill-undo.js';
import { findSkills } from '../src/skills.js';
import { tempHome } from './mods-harness.js';

// the step kinds a playbook is checked against come from the mods
const mh = tempHome();
let mods: Awaited<ReturnType<typeof startMods>> | undefined;
beforeAll(async () => { mods = await startMods({ dir: mh.home, env: {} }); }, 120_000);   // the first load of the mods is slow on a busy PC
afterAll(() => { mods?.dispose(); mh.cleanup(); });

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-made-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

const at = (name: string, file = '') => path.join(home, 'skills', name, ...file.split('/').filter(Boolean));
const read = (name: string, file: string) => fs.readFileSync(at(name, file), 'utf8');
const put = (name: string, file: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(at(name, file)), { recursive: true }); fs.writeFileSync(at(name, file), text); };
const listing = (name: string) => fs.readdirSync(at(name), { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).sort();
const run = (input: Record<string, unknown>) => saveSkill(input, { home, skills: findSkills({ home, cwd: home, sources: [], env: {} }), playbookNames: [], has: () => false });
/** A save and the row the chat keeps of it: `file` is SKILL.md for a whole skill, the hash is of that file. */
function save(input: Record<string, unknown>): SkillRow {
  const r = run(input);
  if ('refused' in r) throw new Error(r.refused);
  const file = typeof input.file === 'string' ? input.file : 'SKILL.md';
  return { skill: r.name, action: r.action, file, sha: shaOf(fs.readFileSync(at(r.name, file))) };
}
const SHIP = { action: 'playbook', name: 'ship', description: 'Ship it', text: 'Build.\nDeploy.', files: { 'scripts/run.py': 'print(1)\n' } };
const refused = (r: ReturnType<typeof undoSkill> | ReturnType<typeof run>) => ('refused' in r ? r.refused : undefined);

describe('undo of a whole skill', () => {
  it('a playbook as Reins left it goes', () => {
    expect(undoSkill(home, save(SHIP))).toEqual({ undone: 'Removed the skill ship.' });
    expect(fs.existsSync(at('ship'))).toBe(false);
  });

  it('a playbook.reins.md changed by hand stops it, and names the file', () => {
    const row = save(SHIP);
    fs.appendFileSync(at('ship', 'playbook.reins.md'), '> My own step.\n');
    const before = listing('ship');
    expect(refused(undoSkill(home, row))).toMatch(/playbook\.reins\.md.*Nothing was removed/);
    expect(listing('ship')).toEqual(before);
    expect(read('ship', 'playbook.reins.md')).toContain('My own step.');
  });

  it('a file a person added stops it, and names the file', () => {
    const row = save(SHIP);
    put('ship', 'references/mine.md', 'mine');
    expect(refused(undoSkill(home, row))).toMatch(/references\/mine\.md.*Nothing was removed/);
    expect(read('ship', 'references/mine.md')).toBe('mine');
    expect(read('ship', 'SKILL.md')).toContain('Deploy.');
  });

  it('a changed script of the playbook stops it', () => {
    const row = save(SHIP);
    put('ship', 'scripts/run.py', 'print(2)\n');
    expect(refused(undoSkill(home, row))).toMatch(/scripts\/run\.py/);
    expect(read('ship', 'scripts/run.py')).toBe('print(2)\n');
  });

  it('a file a person removed does not stop it', () => {
    const row = save(SHIP);
    fs.unlinkSync(at('ship', 'scripts/run.py'));
    expect(undoSkill(home, row)).toHaveProperty('undone');
    expect(fs.existsSync(at('ship'))).toBe(false);
  });

  it('a file of a later save, undone first, leaves the way free', () => {
    const made = save({ action: 'create', name: 'notes', description: 'Notes', text: 'One.' });
    const later = save({ action: 'file', name: 'notes', file: 'references/a.md', text: 'a' });
    expect(undoSkill(home, later)).toHaveProperty('undone');
    expect(undoSkill(home, made)).toHaveProperty('undone');   // the empty references folder is no reason to stop
    expect(fs.existsSync(at('notes'))).toBe(false);
  });

  describe('a save from before Reins noted its files', () => {
    const old = (input: Record<string, unknown>) => { const row = save(input); fs.rmSync(path.join(home, 'skill-undo'), { recursive: true, force: true }); return row; };

    it('a plain skill and a playbook of plain steps still go', () => {
      expect(undoSkill(home, old({ action: 'create', name: 'notes', description: 'Notes', text: 'One.' }))).toHaveProperty('undone');
      expect(undoSkill(home, old({ ...SHIP, files: undefined }))).toHaveProperty('undone');
      expect(fs.readdirSync(path.join(home, 'skills'))).toEqual([]);
    });

    it('a file it cannot vouch for stops it', () => {
      const row = old(SHIP);
      expect(refused(undoSkill(home, row))).toMatch(/scripts\/run\.py/);
      expect(listing('ship')).toContain('scripts/run.py');
      fs.rmSync(at('ship', 'scripts'), { recursive: true });
      fs.appendFileSync(at('ship', 'playbook.reins.md'), '> My own step.\n');
      expect(refused(undoSkill(home, row))).toMatch(/playbook\.reins\.md/);
    });
  });
});

describe('a save', () => {
  it('refuses a patch of a file that is not UTF-8: the other bytes would be lost', () => {
    save({ action: 'create', name: 'notes', description: 'Notes', text: 'One.' });
    const latin = Buffer.from('caf\u00e9 one\ntwo\n', 'latin1');
    put('notes', 'references/old.txt', latin);
    expect(refused(run({ action: 'patch', name: 'notes', file: 'references/old.txt', old_text: 'two', text: 'three' }))).toMatch(/UTF-8/);
    expect(fs.readFileSync(at('notes', 'references/old.txt')).equals(latin)).toBe(true);
  });

  it('refuses two files whose names differ only in capitals: on Windows and Mac one would write over the other', () => {
    expect(refused(run({ ...SHIP, files: { 'scripts/Run.py': 'first', 'scripts/run.py': 'second' } }))).toMatch(/capital/);
    expect(refused(run({ ...SHIP, files: { 'scripts/A/x.py': 'first', 'scripts/a/X.py': 'second' } }))).toMatch(/capital/);
    expect(fs.existsSync(at('ship'))).toBe(false);
  });

  it('refuses a file name that ends in a dot or a space: Windows Explorer cannot open or delete it', () => {
    save({ action: 'create', name: 'notes', description: 'Notes', text: 'One.' });
    for (const file of ['references/a.md.', 'references/a.md ', 'references/x /a.md']) expect(refused(run({ action: 'file', name: 'notes', file, text: 'x' })), file).toMatch(/Windows/);
    expect(listing('notes')).toEqual(['SKILL.md']);
  });
});
