import fs from 'node:fs/promises';
import path from 'node:path';
import { isNetworkForm } from './loop/paths.js';

const NOT_A_FOLDER = 'That is not a folder.';
const MAX = 20;

/**
 * The folders a typed path points at: `D:/cod` gives the folders of `D:/` that start with `cod`; `D:/coding/` gives the ones inside it.
 * Async, so a big folder never holds the server. Hidden folders show only when the typed name starts with a dot.
 * A network form is refused as text before any filesystem call (a share can hang).
 */
export async function listFolders(typed: string): Promise<string[]> {
  if (typeof typed !== 'string' || typed.includes('\0') || !path.isAbsolute(typed) || isNetworkForm(typed)) throw new Error(NOT_A_FOLDER);
  const inside = /[\\/]$/.test(typed);
  const dir = inside ? typed : path.dirname(typed);
  const prefix = inside ? '' : path.basename(typed).toLowerCase();
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    throw new Error(NOT_A_FOLDER);
  }
  return entries
    .filter((e) => e.isDirectory() && e.name.toLowerCase().startsWith(prefix) && (prefix.startsWith('.') || !e.name.startsWith('.')))
    .map((e) => e.name).sort((a, b) => a.localeCompare(b)).slice(0, MAX).map((n) => path.join(dir, n));
}