// W31 T8: the "Saved skill" line of the chat: the file now and before, and Undo, through the real routes.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { shaOf } from '../src/skill-undo.js';

afterEach(cleanup);

const OLD = '---\nname: csv\ndescription: Csv.\n---\nOld step.\n';
const NEW = '---\nname: csv\ndescription: Csv.\n---\nNew step.\n';

async function world() {
  const w = await bootLoop([]);
  const id = await w.session();
  const skills = path.join(w.dir, 'skills');
  fs.mkdirSync(skills, { recursive: true });
  const put = (name: string, file: string, text: string) => { const p = path.join(skills, name, ...file.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  /** A note row the way `callSkill` writes it; returns its seq. */
  const row = (data: Record<string, unknown>) => w.store.appendLog(id, { type: 'note', data: { text: 'Saved.', ...data } }).seq;
  const backup = (name: string, text: string) => { const p = path.join(w.dir, 'skill-undo', name, `1-${Math.random().toString(36).slice(2)}`); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const undo = (seq: number) => w.api('POST', `/api/sessions/${id}/skill`, { body: { seq } });
  const look = (seq: number) => w.api('GET', `/api/sessions/${id}/skill?seq=${seq}`);
  return { ...w, id, skills, put, row, backup, undo, look };
}

describe('the skill save line: See changes and Undo', () => {
  it('See changes gives the file now and the file before; a created file has no before', async () => {
    const w = await world();
    const file = w.put('csv', 'SKILL.md', NEW);
    const seq = w.row({ skill: 'csv', action: 'patch', file: 'SKILL.md', backup: w.backup('csv', OLD), sha: shaOf(NEW) });
    expect((await w.look(seq)).json).toMatchObject({ file: 'SKILL.md', before: OLD, after: NEW, changed: false });
    fs.writeFileSync(file, `${NEW}by hand\n`);
    expect((await w.look(seq)).json.changed).toBe(true);
    const made = w.row({ skill: 'csv', action: 'create', file: 'SKILL.md', sha: shaOf(`${NEW}by hand\n`) });
    expect((await w.look(made)).json).toMatchObject({ before: null });
  });

  it('Undo of a patch puts the old text back and logs a note', async () => {
    const w = await world();
    const file = w.put('csv', 'SKILL.md', NEW);
    const seq = w.row({ skill: 'csv', action: 'patch', file: 'SKILL.md', backup: w.backup('csv', OLD), sha: shaOf(NEW) });
    const r = await w.undo(seq);
    expect(r.status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).toBe(OLD);
    expect(w.rows(w.id, 'note').at(-1)?.data).toMatchObject({ undid: seq });
    expect(fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith('.'))).toEqual([]);   // no temp file left
    expect((await w.undo(seq)).status).toBe(409);   // once
  });

  it('Undo of a created skill removes the folder; of a created file, only the file', async () => {
    const w = await world();
    w.put('made', 'SKILL.md', NEW);
    w.put('made', 'references/a.md', 'a');
    const c = w.row({ skill: 'made', action: 'create', file: 'SKILL.md', sha: shaOf(NEW) });
    const later = w.row({ skill: 'made', action: 'file', file: 'references/a.md', sha: shaOf('a') });
    expect((await w.undo(later)).status).toBe(200);
    expect((await w.undo(c)).status).toBe(200);
    expect(fs.existsSync(path.join(w.skills, 'made'))).toBe(false);

    // the same file with no save behind it is a person's: it stops the undo
    w.put('mine', 'SKILL.md', NEW);
    w.put('mine', 'references/a.md', 'a');
    const m = await w.undo(w.row({ skill: 'mine', action: 'create', file: 'SKILL.md', sha: shaOf(NEW) }));
    expect(m.status).toBe(409);
    expect(m.json.error).toMatch(/references\/a\.md.*Nothing was removed/);
    expect(fs.readdirSync(path.join(w.skills, 'mine')).sort()).toEqual(['SKILL.md', 'references']);

    w.put('keep', 'SKILL.md', NEW);
    w.put('keep', 'references/b.md', 'b');
    const f = w.row({ skill: 'keep', action: 'file', file: 'references/b.md', sha: shaOf('b') });
    expect((await w.undo(f)).status).toBe(200);
    expect(fs.existsSync(path.join(w.skills, 'keep', 'references', 'b.md'))).toBe(false);
    expect(fs.existsSync(path.join(w.skills, 'keep', 'SKILL.md'))).toBe(true);
  });

  it('Undo is refused when the file changed since the save, and the file stays as it is', async () => {
    const w = await world();
    const file = w.put('csv', 'SKILL.md', NEW);
    const seq = w.row({ skill: 'csv', action: 'patch', file: 'SKILL.md', backup: w.backup('csv', OLD), sha: shaOf(NEW) });
    fs.writeFileSync(file, `${NEW}edited later\n`);
    const r = await w.undo(seq);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/changed after the save/);
    expect(fs.readFileSync(file, 'utf8')).toBe(`${NEW}edited later\n`);
    expect(w.rows(w.id, 'note').some((x) => (x.data as { undid?: number }).undid === seq)).toBe(false);
  });

  it('Undo is refused for a row that points outside <home>/skills or <home>/skill-undo', async () => {
    const w = await world();
    const outside = tmpDir();
    fs.writeFileSync(path.join(outside, 'SKILL.md'), NEW);
    // a skill folder that is a link out
    fs.symlinkSync(outside, path.join(w.skills, 'linked'), 'junction');
    const a = w.row({ skill: 'linked', action: 'create', file: 'SKILL.md', sha: shaOf(NEW) });
    expect((await w.undo(a)).status).toBe(409);
    expect(fs.existsSync(path.join(outside, 'SKILL.md'))).toBe(true);
    // a file path that climbs out
    w.put('csv', 'SKILL.md', NEW);
    fs.writeFileSync(path.join(w.skills, 'secret.txt'), 'x');
    const b = w.row({ skill: 'csv', action: 'file', file: '../secret.txt', sha: shaOf('x') });
    expect((await w.undo(b)).status).toBe(409);
    expect(fs.existsSync(path.join(w.skills, 'secret.txt'))).toBe(true);
    // a backup that is not in skill-undo
    const stray = path.join(outside, 'stray');
    fs.writeFileSync(stray, 'EVIL');
    const c = w.row({ skill: 'csv', action: 'patch', file: 'SKILL.md', backup: stray, sha: shaOf(NEW) });
    expect((await w.undo(c)).status).toBe(409);
    expect(fs.readFileSync(path.join(w.skills, 'csv', 'SKILL.md'), 'utf8')).toBe(NEW);
    // not a skill note at all, and a seq that is no row
    expect((await w.undo(999)).status).toBe(404);
  });

  it('Undo of an older save is refused while a newer save of the skill stands', async () => {
    const w = await world();
    w.put('csv', 'SKILL.md', NEW);
    const first = w.row({ skill: 'csv', action: 'patch', file: 'SKILL.md', backup: w.backup('csv', OLD), sha: shaOf(NEW) });
    w.row({ skill: 'csv', action: 'file', file: 'references/x.md', sha: shaOf('x') });
    const r = await w.undo(first);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/saved again/);
    expect(fs.readFileSync(path.join(w.skills, 'csv', 'SKILL.md'), 'utf8')).toBe(NEW);
  });
});
