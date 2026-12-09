// The keep guard (spec D4): files in the chat's folder that this process cannot read, which nothing could bring back if a tool overwrote them.
// The session hands `keepList` to the engine as `keep`; the tools refuse (once) a write or delete of one of these.
import fs from 'node:fs';
import path from 'node:path';

const DEPTH = 3;
const ENTRIES = 5000;

/** Can this process read the file? `accessSync` sees the mode bits only; on Windows it does not see an ACL deny, so the file is really opened too. */
function canRead(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.R_OK);
    fs.closeSync(fs.openSync(p, 'r'));
    return true;
  } catch {
    return false;
  }
}

/**
 * The reference files a shell command could replace without a word in its text (a build script, a Makefile, `go generate`): the list is taken before the first
 * shell command, the chat is told about it once, and after each command a file whose identity changed (inode, size, time) or is gone is named.
 * Pure watching: it never blocks a command. ponytail: the list is the 3 levels of `keepList`, taken once per engine.
 */
export function keepWatch(list: () => string[], cwd: () => string) {
  let seen: Map<string, string> | undefined;
  const sig = (p: string) => {
    try {
      const s = fs.statSync(p, { bigint: true });
      return `${s.ino}:${s.size}:${s.mtimeNs}`;
    } catch {
      return 'gone';
    }
  };
  const shown = (p: string) => `./${path.relative(cwd(), p).replace(/\\/g, '/')}`;
  return {
    /** Before a shell command: takes the first look; the words for the agent the first time only, when there is any such file. */
    before(): string | undefined {
      if (seen) return undefined;
      seen = new Map(list().map((p) => [p, sig(p)]));
      if (!seen.size) return undefined;
      return `Reins note: ${[...seen.keys()].map(shown).join(', ')} ${seen.size > 1 ? 'are reference files' : 'is a reference file'} you cannot read. ${seen.size > 1 ? 'They were' : 'It was'} here before this chat and nothing can bring ${seen.size > 1 ? 'them' : 'it'} back. Never overwrite or delete ${seen.size > 1 ? 'them' : 'it'}, and never build over ${seen.size > 1 ? 'them' : 'it'} (a build script too): build to another name.`;
    },
    /** After a shell command: the words when a watched file changed, said once per change. */
    after(): string | undefined {
      if (!seen?.size) return undefined;
      const hit: string[] = [];
      for (const [p, was] of seen) {
        const now = sig(p);
        if (now === was) continue;
        seen.set(p, now);
        hit.push(now === 'gone' ? `You deleted ${shown(p)}, the reference you cannot read; it is gone.` : `You replaced ${shown(p)}, the reference you cannot read; it is gone.`);
      }
      return hit.length ? `${hit.join(' ')} Do not build over it again; build to another name.` : undefined;
    },
  };
}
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
      } else if (e.isFile() && !canRead(p)) kept.push(p);
    }
  };
  walk(cwd, 1);
  return kept;
}
