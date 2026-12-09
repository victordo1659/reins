// The keep guard (spec D4): files in the chat's folder that this process cannot read, which nothing could bring back if a tool overwrote them.
// The session hands `keepList` to the engine as `keep`; the tools refuse (once) a write or delete of one of these.
import fs from 'node:fs';
import path from 'node:path';

const DEPTH = 3;
const ENTRIES = 5000;

/** Absolute paths of the unreadable files under `cwd`, whatever their git state. ponytail: 3 levels and 5,000 entries; deeper ones are not guarded. */
export function keepList(cwd: string): string[] {
  const kept: string[] = [];
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    let names: fs.Dirent[];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of names) {
      if (++seen > ENTRIES) return;
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < DEPTH) walk(p, depth + 1);
      } else if (e.isFile()) {
        try {
          fs.accessSync(p, fs.constants.R_OK);
        } catch {
          kept.push(p);
        }
      }
    }
  };
  walk(cwd, 1);
  return kept;
}
