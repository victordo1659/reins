// What the chat's "Saved skill" line does after the fact: show the file as it is now and as it was, and undo a `reins_skill` save.
// The row (`dir`, `file`, `backup`, `sha`) is only a pointer: every path is checked again here against `<home>/skills` and `<home>/skill-undo`, and a file
// that changed since the save is never touched.
import fs from 'node:fs';
import path from 'node:path';
import { isUnder } from './loop/paths.js';
import { followSteps, madeFiles, madePath, pathProblem, shaOf } from './skill-save.js';
import { homeSkillDir, SKILL_NAME } from './skills.js';

export { shaOf };

export interface SkillRow { skill: string; action: string; file: string; backup?: string; sha?: string }

/** Text shown in the app is cut here, so one huge file cannot fill the reply. */
const SHOW_MAX = 100_000;

type Where = { dir: string; target: string; backup?: string };

/** The real skill folder, the file in it, and the backup, or the words that refuse. */
function where(home: string, row: SkillRow): Where | { refused: string } {
  if (!SKILL_NAME.test(row.skill)) return { refused: 'That is not a skill name.' };
  const dir = homeSkillDir(home, row.skill);
  if (!dir) return { refused: 'The skill is gone, or its folder is not a plain folder in your skills folder.' };
  const bad = typeof row.file === 'string' ? pathProblem(row.file) : 'no file';
  if (bad) return { refused: `The file ${bad}.` };
  const target = path.join(dir, ...row.file.split('/'));
  let backup: string | undefined;
  if (row.backup !== undefined) {
    try {
      const root = fs.realpathSync(path.join(home, 'skill-undo', row.skill));
      backup = fs.realpathSync(row.backup);
      if (!isUnder(backup, root) || !fs.lstatSync(backup).isFile()) return { refused: 'The saved copy of the old file is not where it should be.' };
    } catch { return { refused: 'The saved copy of the old file is gone.' }; }
  }
  return { dir, target, ...(backup ? { backup } : {}) };
}

/** The target's bytes now, or null when it is not there (or not a plain file inside the skill). */
function nowBytes(dir: string, target: string): Buffer | null {
  try {
    if (!fs.lstatSync(target).isFile() || !isUnder(fs.realpathSync(target), dir)) return null;
    return fs.readFileSync(target);
  } catch { return null; }
}

const cut = (b: Buffer | null) => (b === null ? null : b.length > SHOW_MAX ? `${b.subarray(0, SHOW_MAX).toString('utf8')}\n...` : b.toString('utf8'));

/** The file now and before the save (`null`: not there, so a created file has no "before"). */
export function skillChange(home: string, row: SkillRow): { file: string; before: string | null; after: string | null; changed: boolean } | { refused: string } {
  const w = where(home, row);
  if ('refused' in w) return w;
  const now = nowBytes(w.dir, w.target);
  const old = w.backup ? fs.readFileSync(w.backup) : null;
  return { file: row.file, before: cut(old), after: cut(now), changed: row.sha !== undefined && now !== null && shaOf(now) !== row.sha };
}

/** Everything below `dir`: the files (a link counts as one and is not followed) as relative paths with `/`, and the folders, inner ones first. */
function below(dir: string, rel = ''): { files: string[]; dirs: string[] } {
  const files: string[] = [];
  const dirs: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (!e.isDirectory()) { files.push(r); continue; }
    const in1 = below(dir, r);
    files.push(...in1.files);
    dirs.push(...in1.dirs, r);
  }
  return { files, dirs };
}

/** Remove a skill folder a save made, file by file, and only when every file in it is as that save left it. `md`: its SKILL.md, which has the hash of the save. */
function removeMade(home: string, name: string, dir: string, md: Buffer): { undone: string } | { refused: string } {
  const { files: made, noted } = madeFiles(home, name, md);
  const { files, dirs } = below(dir);
  const own = files.filter((f) => { const b = nowBytes(dir, path.join(dir, f)); return b === null || made[f] !== shaOf(b); });
  if (own.length) {
    const list = `${own.slice(0, 5).join(', ')}${own.length > 5 ? ` and ${own.length - 5} more` : ''}`;
    const why = noted ? `These files in the skill ${name} were added or changed after the save: ${list}.` : `This save is from before Reins noted each file it wrote, so these files in the skill ${name} may be yours: ${list}.`;
    return { refused: `${why} Nothing was removed. Move them away and undo again, or delete the folder by hand.` };
  }
  try {
    // SKILL.md last: when a file is held open, the save can be undone again.
    for (const f of [...files.filter((x) => x !== 'SKILL.md'), 'SKILL.md']) fs.unlinkSync(path.join(dir, f));
  } catch { return { refused: `Reins could not remove every file of the skill ${name}; one may be open. Close it and undo again.` }; }
  // rmdir takes only an empty folder, so a file that came in meanwhile stays
  for (const d of [...dirs, '']) try { fs.rmdirSync(path.join(dir, d)); } catch { /* not empty, or in use: it stays */ }
  try { fs.rmSync(madePath(home, name, md), { force: true }); } catch { /* a note nobody reads any more */ }
  return { undone: `Removed the skill ${name}.` };
}

/**
 * Undo one save: put the backup back, or remove what the save created (the file for `file`, the folder for `create` and `playbook`).
 * Refused when the file, or for a whole skill any file in its folder, is not as the save left it, so nothing the user or another chat wrote is lost.
 */
export function undoSkill(home: string, row: SkillRow): { undone: string } | { refused: string } {
  const w = where(home, row);
  if ('refused' in w) return w;
  const now = nowBytes(w.dir, w.target);
  if (now === null) return { refused: 'The file is gone already.' };
  if (row.sha === undefined) return { refused: 'This save did not note what the file held, so Reins cannot tell if it changed since. Fix it by hand.' };
  if (shaOf(now) !== row.sha) return { refused: 'The file changed after the save, so it was left as it is.' };
  const whole = row.action === 'create' || row.action === 'playbook';
  if (!whole && w.backup === undefined && row.action === 'patch') return { refused: 'There is no copy of the old text, so this cannot be undone.' };
  if (w.backup !== undefined) {
    const tmp = path.join(path.dirname(w.target), `.${path.basename(w.target)}.${process.pid}.${Date.now().toString(36)}.undo`);
    fs.copyFileSync(w.backup, tmp);
    fs.renameSync(tmp, w.target);
    if (row.file === 'SKILL.md') followSteps(w.dir, row.skill, now.toString('utf8'));   // the run file was made from the text just undone
    return { undone: `Put back the old ${row.file} of the skill ${row.skill}.` };
  }
  if (whole) return removeMade(home, row.skill, w.dir, now);
  fs.unlinkSync(w.target);
  return { undone: `Removed ${row.file} from the skill ${row.skill}.` };
}
