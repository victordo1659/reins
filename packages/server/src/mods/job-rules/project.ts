// The project's own rules (W38): one fixed file in the chat's folder, in the format of the job-rules mod's rule files.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { workerRulesIn } from './review.js';

export const RULES_FILE = '.reins/rules.json';

/** The rules of `cwd` for one worker. `sha` changes when the file does (a change signal only). No file: no text, no ids, no sha. */
export function projectRules(cwd: string, worker: string): { text: string; ids: string[]; error?: string; sha?: string } {
  const file = path.join(cwd, RULES_FILE);
  try { fs.lstatSync(file); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { text: '', ids: [] }; }
  let sha = 'unreadable';
  try { sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { /* a later fix changes the sha, so the engine reopens */ }
  return { ...workerRulesIn(cwd, [RULES_FILE], worker), sha };
}
