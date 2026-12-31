// One scratch git repository per kind per test file: `git init` + config + add + commit run once, and each test gets a copy of the folder.
// Copy first, make worktrees after: a worktree link holds an absolute path.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

const made = new Map<string, string>();

afterAll(() => {
  for (const d of made.values()) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch: a busy folder on Windows must not fail a file */ }
  }
  made.clear();
});

function init(dir: string, fill: (d: string) => void, commit: boolean): void {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  fs.mkdirSync(dir, { recursive: true });
  git('init', '-q', '-b', 'main');
  // No background upkeep after the commit: its lock file in .git/objects comes and goes while the folder is copied.
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['maintenance.auto', 'false'], ['gc.auto', '0']]) git('config', k!, v!);
  fill(dir);
  if (commit) { git('add', '-A'); git('commit', '-q', '-m', 'init'); }
}

/** A repository at `dir` with what `fill` writes, committed. The same `key` must mean the same files; `null` builds it in place. */
export function scratchRepo(dir: string, key: string | null, fill: (d: string) => void, commit = true): void {
  if (key === null) return init(dir, fill, commit);
  let from = made.get(key);
  if (!from) {
    from = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-tpl-'));
    try {
      init(from, fill, commit);
      // The sample hooks are a third of the files to copy and nothing runs them.
      const hooks = path.join(from, '.git', 'hooks');
      if (fs.existsSync(hooks)) for (const f of fs.readdirSync(hooks)) if (f.endsWith('.sample')) fs.rmSync(path.join(hooks, f));
    } catch (e) {
      try { fs.rmSync(from, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* keep the first error */ }
      throw e;
    }
    made.set(key, from);
  }
  fs.cpSync(from, dir, { recursive: true });
}
