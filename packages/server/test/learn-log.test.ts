// W40 T2: the change log and the one Undo path (spec 2.8, 2.9).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendLine, codeOf, dayCount, dayPasses, daySpend, findByCode, listChanges, newId, readLines, undoChange, undoneQuotes,
  type LearnLine, type PassLine, type UndoDeps,
} from '../src/learn-log.js';
import { applyBatch, userPath, projectPath } from '../src/memory-files.js';
import { shaOf } from '../src/skill-undo.js';

let home: string;
let cwd: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-learn-home-'));
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-learn-proj-'));
});
afterEach(() => {
  vi.useRealTimers();
  for (const d of [home, cwd]) fs.rmSync(d, { recursive: true, force: true });
});

const deps = (hardCap = false, budget = 0) => {
  const markChat = vi.fn();
  const apply: UndoDeps['applyBatch'] = (dir, ops) => applyBatch({ dir: home, cwd: dir, ops, has: () => false, budgets: { user: budget, project: budget }, hardCap, git: async () => '' });
  return { applyBatch: apply, markChat };
};
const line = (over: Partial<LearnLine> = {}): LearnLine => ({ v: 1, id: newId(), at: Date.now(), kind: 'memory', by: 'learn', what: 'a rule', chat: { session: 's1', seq: 7 }, undo: null, ...over });
const add = (l: LearnLine) => { appendLine(home, l); return l; };

/** Saves through the real applyBatch and logs the change, as the session will. */
async function memory(ops: unknown, over: Partial<LearnLine> = {}): Promise<LearnLine> {
  const r = await deps().applyBatch(cwd, ops);
  if ('refused' in r) throw new Error(r.refused);
  return add(line({ cwd, undo: r.changes[0]!, ...over }));
}
const skillFile = (name: string, file = 'SKILL.md') => path.join(home, 'skills', name, file);
function skill(name: string, action: string, text: string, file = 'SKILL.md'): LearnLine {
  const target = skillFile(name, file);
  let backup: string | undefined;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) {
    backup = path.join(home, 'skill-undo', name, `${newId()}-${file}`);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(target, backup);
  }
  fs.writeFileSync(target, text);
  return add(line({ kind: 'skill', what: `a fix to the skill ${name} (${file})`, undo: { skill: name, action, file, sha: shaOf(text), ...(backup ? { backup } : {}) } }));
}
const read = (f: string) => fs.readFileSync(f, 'utf8');
const CHANGED = 'The rule changed after Reins saved it, so it was left as it is.';

describe('the log', () => {
  it('reads back a line and skips a torn last line', () => {
    const a = add(line());
    fs.appendFileSync(path.join(home, 'learned.jsonl'), '{"v":1,"id":"l_to');
    expect(readLines(home)).toEqual([a]);
    const b = add(line());
    expect(readLines(home)).toEqual([a, b]);
  });

  it('gives a 4 hex code, 6 on a clash, and finds by it', () => {
    expect(newId()).toMatch(/^l_[0-9a-f]{8}$/);
    expect(codeOf('l_3f9a2c1d', ['l_3f9a2c1d', 'l_a1c00000'])).toBe('3f9a');
    expect(codeOf('l_3f9a2c1d', ['l_3f9a2c1d', 'l_3f9a0000'])).toBe('3f9a2c');
    const a = add(line({ id: 'l_3f9a2c1d' }));
    const b = add(line({ id: 'l_3f9a0000' }));
    expect(findByCode(home, '3F9A2C')?.id).toBe(a.id);
    expect(findByCode(home, '3f9a00')?.id).toBe(b.id);
    expect(findByCode(home, '3f9a')).toBeUndefined();
    expect(findByCode(home, '3f')).toBeUndefined();
  });

  it('lists newest first with undone and undoable', () => {
    const a = add(line({ undo: { target: 'user', op: 'add', text: 'x' } }));
    const b = add(line({ kind: 'note' }));
    appendLine(home, { v: 1, undid: a.id, at: 123 });
    const got = listChanges(home);
    expect(got.map((c) => c.id)).toEqual([b.id, a.id]);
    expect(got[0]).toMatchObject({ code: b.id.slice(2, 6), undoable: false });
    expect(got[0]!.undone).toBeUndefined();
    expect(got[1]).toMatchObject({ undone: 123, undoable: true });
  });

  it('counts the day from local midnight', () => {
    const now = new Date(2026, 11, 17, 0, 30).getTime();
    const late = new Date(2026, 11, 16, 23, 30).getTime();
    add(line({ at: now }));
    add(line({ at: late }));
    add(line({ at: now, by: 'agent' }));
    const pass = (at: number, spent: number, unknown = false): PassLine => ({ v: 1, pass: true, rows: 1, flagged: 0, spent, unknown, at, session: 's1' });
    appendLine(home, pass(late, 9));
    appendLine(home, pass(now, 0.25));
    appendLine(home, pass(now, 0, true));
    expect(dayCount(home, now)).toBe(1);
    expect(dayPasses(home, now)).toBe(2);
    expect(daySpend(home, now)).toBe(0.25);
  });

  it('gives the quotes undone in the last days', () => {
    const now = Date.now();
    const a = add(line({ why: { signal: 'model', quote: 'no, pnpm' } }));
    const b = add(line({ why: { signal: 'rule', quote: 'old one' } }));
    add(line({ why: { signal: 'rule', quote: 'kept' } }));
    appendLine(home, { v: 1, undid: a.id, at: now });
    appendLine(home, { v: 1, undid: b.id, at: now - 31 * 86_400_000 });
    expect(undoneQuotes(home, 30, now)).toEqual(['no, pnpm']);
  });
});

describe('undo', () => {
  it('undoes a rule whose words are inside a longer rule', async () => {
    const l = await memory([{ op: 'add', target: 'user', text: 'Use tabs' }]);
    await memory([{ op: 'add', target: 'user', text: 'Use tabs in Go files' }]);
    expect(await undoChange(home, l.id, deps())).toHaveProperty('undone');
    expect(read(userPath(home)).split(/\r?\n/).filter((x) => x.startsWith('- '))).toEqual(['- Use tabs in Go files']);
  });

  it('undoes a memory add after an unrelated save, once', async () => {
    const l = await memory([{ op: 'add', target: 'user', text: 'Use pnpm, not npm.' }], { what: 'a rule in About you: "Use pnpm, not npm."' });
    await memory([{ op: 'add', target: 'user', text: 'Answer short.' }]);
    const d = deps();
    const words = 'Undone: a rule in About you: "Use pnpm, not npm."';
    expect(await undoChange(home, l.id, d)).toEqual({ undone: words });
    expect(read(userPath(home))).not.toContain('pnpm');
    expect(read(userPath(home))).toContain('Answer short.');
    expect(readLines(home).filter((x) => 'undid' in x)).toHaveLength(1);
    expect(d.markChat.mock.calls).toEqual([['s1', 7, words]]);
    expect(await undoChange(home, l.id, d)).toEqual({ refused: 'This change is undone already.' });
    expect(d.markChat).toHaveBeenCalledTimes(1);
  });

  it('undoes a replace and a remove in the project file', async () => {
    await memory([{ op: 'add', target: 'project', text: 'One track.' }]);
    const rep = await memory([{ op: 'replace', target: 'project', old_text: 'One track.', text: 'A track per part.' }]);
    expect(await undoChange(home, rep.id, deps())).toHaveProperty('undone');
    expect(read(projectPath(cwd))).toContain('- One track.');
    const rem = await memory([{ op: 'remove', target: 'project', old_text: 'One track.' }]);
    expect(await undoChange(home, rem.id, deps())).toHaveProperty('undone');
    expect(read(projectPath(cwd))).toContain('- One track.');
  });

  it('refuses a rule edited by hand or held twice, and passes on the hard cap', async () => {
    const l = await memory([{ op: 'add', target: 'user', text: 'Use pnpm.' }]);
    fs.writeFileSync(userPath(home), '- Use pnpm only.\n');
    const d = deps();
    expect(await undoChange(home, l.id, d)).toEqual({ refused: CHANGED });
    fs.writeFileSync(userPath(home), '- Use pnpm.\n- use  PNPM.\n');
    expect(await undoChange(home, l.id, d)).toEqual({ refused: CHANGED });
    const rem = add(line({ undo: { target: 'user', op: 'remove', old: 'x'.repeat(200) } }));
    expect(await undoChange(home, rem.id, deps(true, 5))).toMatchObject({ refused: expect.stringContaining('over the budget') });
    expect(d.markChat).not.toHaveBeenCalled();
    expect(readLines(home).filter((x) => 'undid' in x)).toHaveLength(0);
  });

  it('says Reins cannot undo a skill change with no undo', async () => {
    const l = add(line({ kind: 'skill', undo: null }));
    expect(await undoChange(home, l.id, deps())).toEqual({ refused: 'Reins cannot undo this one.' });
  });

  it('refuses knowl and an unknown id', async () => {
    const l = add(line({ kind: 'note' }));
    expect(await undoChange(home, l.id, deps())).toEqual({ refused: 'Reins cannot undo this one here. Use the Memory page.' });
    expect(await undoChange(home, 'l_00000000', deps())).toEqual({ refused: 'There is no such change.' });
  });

  it('undoes a skill create, patch and file, newer first', async () => {
    const made = skill('notes', 'create', 'one');
    const patched = skill('notes', 'patch', 'two');
    const extra = skill('notes', 'file', 'ref', 'ref.md');
    expect(await undoChange(home, made.id, deps())).toEqual({ refused: 'Undo the newer change to the skill notes first.' });
    expect(await undoChange(home, extra.id, deps())).toHaveProperty('undone');
    expect(fs.existsSync(skillFile('notes', 'ref.md'))).toBe(false);
    expect(await undoChange(home, patched.id, deps())).toHaveProperty('undone');
    expect(read(skillFile('notes'))).toBe('one');
    expect(await undoChange(home, made.id, deps())).toHaveProperty('undone');
    expect(fs.existsSync(path.dirname(skillFile('notes')))).toBe(false);
  });

  it('refuses a skill file changed after the save', async () => {
    const l = skill('notes', 'create', 'one');
    fs.writeFileSync(skillFile('notes'), 'mine');
    expect(await undoChange(home, l.id, deps())).toEqual({ refused: 'The file changed after the save, so it was left as it is.' });
    expect(read(skillFile('notes'))).toBe('mine');
  });
});
