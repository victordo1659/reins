import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMods } from '../src/engines.js';
import { tempHome } from './mods-harness.js';
import { saveSkill } from '../src/skill-save.js';
import { findSkills, readSkill } from '../src/skills.js';

// the step kinds a playbook is checked against come from the mods
const mh = tempHome();
let mods: Awaited<ReturnType<typeof startMods>> | undefined;
beforeAll(async () => { mods = await startMods({ dir: mh.home, env: {} }); }, 120_000);   // the first load of the mods is slow on a busy PC
afterAll(() => { mods?.dispose(); mh.cleanup(); });

let tmp: string;
let home: string;
let cwd: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-skillsave-'));
  home = path.join(tmp, 'home');
  cwd = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(home, 'skills'), { recursive: true });
  fs.mkdirSync(cwd);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

const PROJECT = { id: 'skills-project', label: 'Project', read: true, paths: [{ path: '.agents/skills' }] };
const SECRET = 'sk-live-0123456789abcdef';
/** Run a save as the chat would: the skills found now, the taken playbook names, a key filter. */
const run = (input: unknown, playbookNames: string[] = []) =>
  saveSkill(input, { home, skills: findSkills({ home, cwd, sources: [PROJECT], env: {} }), playbookNames, has: (s) => s.includes(SECRET) });
const refused = (r: ReturnType<typeof run>) => ('refused' in r ? r.refused : undefined);
const dir = (name: string) => path.join(home, 'skills', name);
const read = (name: string, f = 'SKILL.md') => fs.readFileSync(path.join(dir(name), f), 'utf8');
const seed = (name: string, md = `---\nname: ${name}\ndescription: Seeded.\n---\nStep one.\nStep two.\n`, files: Record<string, string> = {}) => {
  fs.mkdirSync(dir(name), { recursive: true });
  fs.writeFileSync(path.join(dir(name), 'SKILL.md'), md);
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir(name), f)), { recursive: true }); fs.writeFileSync(path.join(dir(name), f), t); }
};
/** Every file below `d`, relative, to see that a refusal wrote nothing (temp files included). */
const listing = (d: string): string[] => fs.readdirSync(d, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).sort();

describe('create', () => {
  it('writes SKILL.md that findSkills reads with no problem, one-line description', () => {
    const r = run({ action: 'create', name: 'csv-report', description: 'Make a CSV: with, colons # and "quotes"', text: 'Do the thing.\n\nSecond.' });
    expect(r).toMatchObject({ name: 'csv-report', action: 'create' });
    expect('saved' in r && r.saved).toBe(`Saved the skill csv-report (create). It is in ${dir('csv-report')}.`);
    const s = findSkills({ home, cwd, sources: [], env: {} })[0]!;
    expect(s.problem).toBeUndefined();
    expect(s.description).toBe('Make a CSV: with, colons # and "quotes"');
    expect(read('csv-report')).toMatch(/^---\nname: csv-report\ndescription: .*\n---\n\nDo the thing\.\n\nSecond\.\n$/);
    expect(read('csv-report').split('\n')[2]).toMatch(/^description: /);
    expect(listing(path.join(home, 'skills'))).toEqual(['csv-report', 'csv-report/SKILL.md']);
  });

  it('refuses a name taken by a skill (usable or shadowed), a playbook name or a folder', () => {
    seed('taken');
    expect(refused(run({ action: 'create', name: 'taken', description: 'd', text: 't' }))).toBe('A skill or playbook named taken exists. Patch it, or pick another name.');
    fs.mkdirSync(path.join(cwd, '.agents', 'skills', 'shadow'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.agents', 'skills', 'shadow', 'SKILL.md'), '---\nname: shadow\ndescription: P.\n---\nx\n');
    expect(refused(run({ action: 'create', name: 'shadow', description: 'd', text: 't' }))).toMatch(/exists/);
    expect(refused(run({ action: 'create', name: 'wf', description: 'd', text: 't' }, ['wf']))).toMatch(/exists/);
    fs.mkdirSync(dir('bare'));
    expect(refused(run({ action: 'create', name: 'bare', description: 'd', text: 't' }))).toMatch(/exists/);
  });

  it('refuses bad names, descriptions and a SKILL.md past 120,000 characters, writing nothing', () => {
    for (const name of ['../x', 'C:x', 'a\\b', 'con', 'NUL', 'Bad', '', 'a/b']) expect(refused(run({ action: 'create', name, description: 'd', text: 't' })), name).toMatch(/name must be/);
    expect(refused(run({ action: 'create', name: 'a', description: 'two\nlines', text: 't' }))).toMatch(/one line/);
    expect(refused(run({ action: 'create', name: 'a', description: 'x'.repeat(1025), text: 't' }))).toMatch(/one line/);
    expect(refused(run({ action: 'create', name: 'a', description: 'd', text: 'x'.repeat(120_000) }))).toMatch(/over 120000/);
    expect(refused(run({ action: 'create', name: 'a', description: 'd', text: '   ' }))).toMatch(/empty/);
    expect(listing(path.join(home, 'skills'))).toEqual([]);
  });

  it('refuses an unknown field, an unknown action and a wrong type in words', () => {
    expect(refused(run({ action: 'create', name: 'a', description: 'd', text: 't', old_text: 'x' }))).toMatch(/does not take "old_text"/);
    expect(refused(run({ action: 'delete', name: 'a' }))).toMatch(/Unknown action "delete"/);
    expect(refused(run({ action: 'create', name: 'a', description: 5, text: 't' }))).toMatch(/description is not the right type/);
    expect(refused(run({ action: 'create', name: 'a', text: 't' }))).toMatch(/description is missing/);
    expect(refused(run('x'))).toMatch(/needs an action/);
  });
});

describe('keys', () => {
  it('a key in any field refuses with the skill words and writes nothing', () => {
    seed('k', undefined, { 'references/r.md': 'ref\n' });
    const before = listing(path.join(home, 'skills'));
    const words = 'That text contains a saved key, so it was not saved. Keys never go in a skill.';
    const k = (s: string) => `a ${SECRET} b${s}`;
    const calls = [
      { action: 'create', name: 'n', description: k(''), text: 't' },
      { action: 'create', name: 'n', description: 'd', text: k('') },
      { action: 'patch', name: 'k', old_text: k(''), text: 't' },
      { action: 'patch', name: 'k', old_text: 'Step one.', text: k('') },
      { action: 'patch', name: 'k', old_text: 'Step one.', text: 't', file: k('') },
      { action: 'file', name: 'k', file: 'references/x.md', text: k('') },
      { action: 'file', name: 'k', file: `references/${SECRET}.md`, text: 't' },
      { action: 'playbook', name: 'n', description: 'd', text: 't', files: { 'scripts/a.sh': k('') } },
      { action: 'playbook', name: 'n', description: 'd', text: 't', files: { [`scripts/${SECRET}.sh`]: 'x' } },
    ];
    for (const c of calls) expect(refused(run(c)), JSON.stringify(c).slice(0, 60)).toBe(words);
    expect(listing(path.join(home, 'skills'))).toEqual(before);
    expect(read('k')).toContain('Step one.');
  });
});

describe('playbook', () => {
  it('writes SKILL.md with the intro and plain steps, playbook.reins.md and the files', () => {
    const r = run({ action: 'playbook', name: 'weekly', description: 'Weekly report', text: 'Fetch the data.\nWrite the report.', files: { 'scripts/run.py': '#!/usr/bin/env python3\nprint(1)\n' } });
    expect(r).toMatchObject({ name: 'weekly', action: 'playbook' });
    expect(read('weekly')).toMatch(/\n---\n\nReins runs this as a playbook \(playbook\.reins\.md\)\. Other agents: follow the steps below\.\n\nFetch the data\.\nWrite the report\.\n$/);
    expect(read('weekly', 'playbook.reins.md')).toBe('---\nreins: 1\nname: weekly\nalways: []\n---\n\n## phase do\n> Fetch the data.\n> Write the report.\n');
    expect(read('weekly', 'scripts/run.py')).toContain('print(1)');
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir('weekly'), 'scripts', 'run.py')).mode & 0o111).toBe(0o111);
    const s = findSkills({ home, cwd, sources: [], env: {} })[0]!;
    expect(s.problem).toBeUndefined();
    expect(s.playbook).toBe(path.join(s.dir, 'playbook.reins.md'));
  });

  it('a whole .reins.md text gives plain steps in SKILL.md and is kept as the playbook file', () => {
    const whole = '---\nreins: 1\nname: w2\nalways: []\n---\n\n## phase one\n> Do A.\n> Do B.\n';
    run({ action: 'playbook', name: 'w2', description: 'Two', text: whole });
    expect(read('w2')).toMatch(/follow the steps below\.\n\nDo A\.\nDo B\.\n$/);
    expect(read('w2')).not.toContain('## phase');
    expect(read('w2', 'playbook.reins.md')).toBe(whole);
  });

  it('refuses a playbook that does not load, a file outside the four folders and a bad file path, writing nothing', () => {
    const bad = '---\nreins: 1\nname: w3\nalways: []\n---\n\n## nonsense block\n> Do A.\n';
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: bad }))).toMatch(/^Not saved/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x', files: { 'other/a.txt': 'x' } }))).toMatch(/must be under references/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x', files: { 'a.txt': 'x' } }))).toMatch(/must be under references/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x', files: { 'scripts/nul.txt': 'x' } }))).toMatch(/Windows/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x', files: { 'scripts/../x': 'x' } }))).toMatch(/relative path/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x', files: { 'scripts/a': 'x'.repeat(200_001) } }))).toMatch(/over 200 KB/);
    expect(refused(run({ action: 'playbook', name: 'w3', description: 'd', text: 'x' }, ['w3']))).toMatch(/exists/);
    expect(listing(path.join(home, 'skills'))).toEqual([]);
  });
});

describe('patch', () => {
  it('replaces one match and returns the saved words', () => {
    seed('p');
    const r = run({ action: 'patch', name: 'p', old_text: 'Step two.', text: 'Step 2, fixed.' });
    expect('saved' in r && r.saved).toBe(`Saved the skill p (patch). It is in ${fs.realpathSync(dir('p'))}.`);
    expect(read('p')).toBe('---\nname: p\ndescription: Seeded.\n---\nStep one.\nStep 2, fixed.\n');
    expect(listing(dir('p'))).toEqual(['SKILL.md']);
  });

  it('text with $ is written as it is', () => {
    seed('d');
    run({ action: 'patch', name: 'd', old_text: 'Step one.', text: 'cost $& and $1' });
    expect(read('d')).toContain('cost $& and $1');
  });

  it('refuses 0 and 2 matches and an empty old_text; the bytes stay', () => {
    seed('m', '---\nname: m\ndescription: D.\n---\nsame\nsame\n');
    const bytes = read('m');
    expect(refused(run({ action: 'patch', name: 'm', old_text: 'nope', text: 'x' }))).toMatch(/not found/);
    expect(refused(run({ action: 'patch', name: 'm', old_text: 'same', text: 'x' }))).toMatch(/found 2 times/);
    expect(refused(run({ action: 'patch', name: 'm', old_text: '', text: 'x' }))).toMatch(/empty/);
    expect(read('m')).toBe(bytes);
  });

  it('a CRLF file with an LF old_text patches and stays CRLF; a BOM is kept', () => {
    seed('c', '\uFEFF---\r\nname: c\r\ndescription: D.\r\n---\r\nline a\r\nline b\r\n');
    const r = run({ action: 'patch', name: 'c', old_text: 'line a\nline b', text: 'new a\nnew b' });
    expect(refused(r)).toBeUndefined();
    expect(fs.readFileSync(path.join(dir('c'), 'SKILL.md'), 'utf8')).toBe('\uFEFF---\r\nname: c\r\ndescription: D.\r\n---\r\nnew a\r\nnew b\r\n');
    // a match at the very start of the file still works with the BOM in front
    expect(refused(run({ action: 'patch', name: 'c', old_text: '---\nname: c', text: '---\nname: c' }))).toBeUndefined();
    expect(fs.readFileSync(path.join(dir('c'), 'SKILL.md'), 'utf8').startsWith('\uFEFF---\r\nname: c')).toBe(true);
  });

  it('patches another file of the skill and a nested one', () => {
    seed('f', undefined, { 'references/r.md': 'alpha\nbeta\n' });
    expect(refused(run({ action: 'patch', name: 'f', file: 'references/r.md', old_text: 'beta', text: 'gamma' }))).toBeUndefined();
    expect(read('f', 'references/r.md')).toBe('alpha\ngamma\n');
  });

  it('a patch that breaks the YAML refuses and the bytes stay equal', () => {
    seed('y');
    const bytes = read('y');
    const r = run({ action: 'patch', name: 'y', old_text: 'description: Seeded.', text: 'description: [unclosed' });
    expect(refused(r)).toMatch(/^Not saved: front matter could not be read/);
    expect(read('y')).toBe(bytes);
    expect(listing(dir('y'))).toEqual(['SKILL.md']);
  });

  it('a patch past 120,000 characters refuses', () => {
    seed('big');
    expect(refused(run({ action: 'patch', name: 'big', old_text: 'Step one.', text: 'x'.repeat(120_000) }))).toMatch(/over 120000/);
  });

  it('a patch that breaks playbook.reins.md refuses and the bytes stay equal', () => {
    const pb = '---\nreins: 1\nname: q\nalways: []\n---\n\n## phase do\n> Do A.\n';
    seed('q', undefined, { 'playbook.reins.md': pb });
    expect(refused(run({ action: 'patch', name: 'q', file: 'playbook.reins.md', old_text: '## phase do', text: '## nonsense do' }))).toMatch(/^Not saved/);
    expect(read('q', 'playbook.reins.md')).toBe(pb);
    expect(refused(run({ action: 'patch', name: 'q', file: 'playbook.reins.md', old_text: '> Do A.', text: '> Do C.' }))).toBeUndefined();
    expect(read('q', 'playbook.reins.md')).toContain('> Do C.');
  });

  it('a patch of the steps in SKILL.md reaches the run file; one changed by hand stays and the save says so', () => {
    expect(refused(run({ action: 'playbook', name: 'two', description: 'Make a thing in steps.', text: 'Rules: be careful.\n\n1. Pick. Take one.\n2. Build. Make it.' }))).toBeUndefined();
    const fix = (old_text: string, text: string) => run({ action: 'patch', name: 'two', old_text, text });
    expect(JSON.stringify(fix('Take one.', 'Take the oldest.'))).not.toContain('A run follows');
    expect(read('two', 'playbook.reins.md')).toContain('Take the oldest.');
    expect(JSON.stringify(run({ action: 'patch', name: 'two', file: 'playbook.reins.md', old_text: 'Make it.', text: 'Make it by hand.' }))).toContain('A run follows');
    expect(JSON.stringify(fix('Take the oldest.', 'Take the newest.'))).toContain('A run follows');
    expect(read('two', 'playbook.reins.md')).toContain('Make it by hand.');
    expect(read('two', 'playbook.reins.md')).not.toContain('Take the newest.');
  });

  it('a playbook of plain steps only is told what else a step can be; one with a judge is not', () => {
    const save = (name: string, text: string) => (run({ action: 'playbook', name, description: 'Make a thing.', text }) as { saved: string }).saved;
    const plain = save('plain', '1. Pick. Take one.\n2. Build. Make it.\n3. Look. See if it is good.');
    expect(plain).toContain('Blocks: 3 phase.');
    expect(plain).toContain('`by: judge`');
    const judged = save('judged', '1. Pick. Take one.\n2. Build. Make it.\n3. Look. by: judge. See if it is good.');
    expect(judged).toContain('Blocks: 3 phase, 1 repeat, 1 subagent.');
    expect(judged).not.toContain('`by: judge`');
  });

  it('refuses when the target changes between the check and the rename', () => {
    seed('r');
    const target = path.join(dir('r'), 'SKILL.md');
    const orig = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, d: string | NodeJS.ArrayBufferView, o?: fs.WriteFileOptions) => {
      orig(p, d, o);
      if (String(p).endsWith('.tmp')) orig(target, '---\nname: r\ndescription: Other.\n---\nsomeone else\n');
    }) as typeof fs.writeFileSync);
    expect(refused(run({ action: 'patch', name: 'r', old_text: 'Step one.', text: 'mine' }))).toBe('The skill changed meanwhile; load it again.');
    vi.restoreAllMocks();
    expect(read('r')).toContain('someone else');
    expect(listing(dir('r'))).toEqual(['SKILL.md']);
  });

  it('refuses a missing skill, a shadowed or project skill, and a bad file path', () => {
    expect(refused(run({ action: 'patch', name: 'none', old_text: 'a', text: 'b' }))).toMatch(/no skill none/);
    fs.mkdirSync(path.join(cwd, '.agents', 'skills', 'ps'), { recursive: true });
    const pmd = '---\nname: ps\ndescription: P.\n---\nbody\n';
    fs.writeFileSync(path.join(cwd, '.agents', 'skills', 'ps', 'SKILL.md'), pmd);
    // W52 F1: an imported skill is read-only; the words never invite editing its files
    expect(refused(run({ action: 'patch', name: 'ps', old_text: 'body', text: 'x' }))).toBe(`This skill is imported read-only from ${fs.realpathSync(path.join(cwd, '.agents', 'skills', 'ps'))}. Save the lesson as a new Reins skill (reins_skill create) or in memory.`);
    expect(fs.readFileSync(path.join(cwd, '.agents', 'skills', 'ps', 'SKILL.md'), 'utf8')).toBe(pmd);
    seed('ok');
    for (const file of ['../x', 'C:x', 'a\\b', 'scripts/nul.txt', '/etc/x']) expect(refused(run({ action: 'patch', name: 'ok', old_text: 'a', text: 'b', file })), file).toMatch(/relative path|Windows/);
    expect(refused(run({ action: 'patch', name: 'ok', old_text: 'a', text: 'b', file: 'nothing.md' }))).toMatch(/no file/);
  });

  it('refuses a linked home skill and writes nothing through the link', () => {
    const outside = path.join(tmp, 'other', 'lk');
    fs.mkdirSync(outside, { recursive: true });
    const md = '---\nname: lk\ndescription: Linked.\n---\nbody\n';
    fs.writeFileSync(path.join(outside, 'SKILL.md'), md);
    fs.symlinkSync(outside, dir('lk'), 'junction');
    expect(findSkills({ home, cwd, sources: [], env: {} })[0]?.name).toBe('lk');
    expect(refused(run({ action: 'patch', name: 'lk', old_text: 'body', text: 'x' }))).toMatch(/link or sits outside/);
    expect(refused(run({ action: 'file', name: 'lk', file: 'references/a.md', text: 'x' }))).toMatch(/link or sits outside/);
    expect(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8')).toBe(md);
    expect(listing(outside)).toEqual(['SKILL.md']);
  });

  it('refuses a references link that leads out of the skill', () => {
    seed('rl');
    const outside = path.join(tmp, 'elsewhere');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'x.md'), 'out\n');
    fs.symlinkSync(outside, path.join(dir('rl'), 'references'), 'junction');
    expect(refused(run({ action: 'patch', name: 'rl', file: 'references/x.md', old_text: 'out', text: 'in' }))).toMatch(/leads outside/);
    expect(refused(run({ action: 'file', name: 'rl', file: 'references/y.md', text: 'in' }))).toMatch(/leads outside/);
    expect(listing(outside)).toEqual(['x.md']);
    expect(fs.readFileSync(path.join(outside, 'x.md'), 'utf8')).toBe('out\n');
  });
});

describe('file', () => {
  it('adds a file in a new folder, replaces it, and a #! script is executable off Windows', () => {
    seed('fl');
    expect(run({ action: 'file', name: 'fl', file: 'scripts/go.sh', text: '#!/bin/sh\necho 1\n' })).toMatchObject({ action: 'file' });
    expect(read('fl', 'scripts/go.sh')).toBe('#!/bin/sh\necho 1\n');
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir('fl'), 'scripts', 'go.sh')).mode & 0o111).toBe(0o111);
    run({ action: 'file', name: 'fl', file: 'scripts/go.sh', text: 'echo 2\n' });
    expect(read('fl', 'scripts/go.sh')).toBe('echo 2\n');
    expect(listing(dir('fl'))).toEqual(['SKILL.md', 'scripts', 'scripts/go.sh']);
  });

  it('shows up in the skill listing', async () => {
    seed('lst');
    run({ action: 'file', name: 'lst', file: 'references/notes.md', text: 'n\n' });
    const s = findSkills({ home, cwd, sources: [], env: {} })[0]!;
    expect((await readSkill(s)).text).toContain('- references/notes.md');
  });

  it('refuses paths outside the four folders, bad paths, SKILL.md and a file past 1 MiB', () => {
    seed('fr');
    for (const file of ['SKILL.md', 'playbook.reins.md', 'other/a.md', 'scripts', '../x/a.md', 'scripts/../../a', 'C:x', 'scripts\\a', 'scripts/nul.txt', 'references/con']) {
      expect(refused(run({ action: 'file', name: 'fr', file, text: 'x' })), file).toMatch(/^Not saved/);
    }
    expect(refused(run({ action: 'file', name: 'fr', file: 'assets/big.bin', text: 'x'.repeat(1_048_577) }))).toMatch(/over 1 MiB/);
    expect(read('fr')).toContain('Step one.');
    expect(listing(dir('fr'))).toEqual(['SKILL.md']);
  });

  it('refuses when the target appears between the check and the rename', () => {
    seed('fa');
    const orig = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, d: string | NodeJS.ArrayBufferView, o?: fs.WriteFileOptions) => {
      orig(p, d, o);
      if (String(p).endsWith('.tmp')) orig(path.join(dir('fa'), 'references', 'n.md'), 'theirs');
    }) as typeof fs.writeFileSync);
    expect(refused(run({ action: 'file', name: 'fa', file: 'references/n.md', text: 'mine' }))).toBe('The skill changed meanwhile; load it again.');
    vi.restoreAllMocks();
    expect(read('fa', 'references/n.md')).toBe('theirs');
  });
});
