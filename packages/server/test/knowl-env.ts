// A temp world for the REAL Knowl tests: the developer's HOME, KNOWL_HOME and git config are never touched.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const entryOf = (): string | undefined => {
  try {
    const pkg = createRequire(import.meta.url).resolve('@dat999zx/knowl/package.json');
    const entry = path.join(path.dirname(pkg), 'dist', 'index.js');
    return fs.existsSync(entry) ? entry : undefined;
  } catch {
    return undefined;
  }
};

/** With REINS_REQUIRE_REAL=1 (CI) a missing bundled Knowl is a failure, not a skip: the REAL groups must have run. */
export function checkReal(entry: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  if (!entry && env.REINS_REQUIRE_REAL === '1') throw new Error('REINS_REQUIRE_REAL=1 but @dat999zx/knowl is not installed: the REAL groups cannot run.');
}

/** The bundled Knowl entry (`dist/index.js`), or undefined when the package is not installed. */
export const bundledEntry: string | undefined = entryOf();
checkReal(bundledEntry);

const WIN_KEEP = ['SystemRoot', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT'];

/** A temp world: HOME, USERPROFILE, APPDATA, KNOWL_HOME inside it; `env` is PATH plus those plus KNOWL_NO_UPDATE_CHECK=1 and KNOWL_SKIP_MODEL_DOWNLOAD=1, and on win32 also SystemRoot, TEMP, TMP, ComSpec and PATHEXT copied from process.env (Node, git and libsql's DLL loading need them). */
export function knowlWorld(): { root: string; env: NodeJS.ProcessEnv; repo(name?: string): string; worktree(repo: string, name: string): string; plain(name?: string): string; cleanup(): void } {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-knowl-')));
  const home = path.join(root, 'home');
  const appData = path.join(home, 'AppData');
  const knowlHome = path.join(root, 'knowl-home');
  for (const d of [home, appData, knowlHome]) fs.mkdirSync(d, { recursive: true });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? process.env.Path ?? '',
    HOME: home, USERPROFILE: home, APPDATA: appData, KNOWL_HOME: knowlHome,
    KNOWL_NO_UPDATE_CHECK: '1', KNOWL_SKIP_MODEL_DOWNLOAD: '1',
  };
  if (process.platform === 'win32') for (const k of WIN_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k];
  // a git call failed once in a busy parallel run with its reason not recorded: try again a few times and keep git's own words if it keeps failing.
  const git = (cwd: string, args: string[]) => {
    for (let i = 1; ; i++) {
      try { return execFileSync('git', args, { cwd, env, stdio: 'pipe' }); } catch (e) {
        if (i >= 4) throw new Error(`git ${args.join(' ')} failed: ${String((e as { stderr?: Buffer }).stderr ?? e)}`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * i);
      }
    }
  };
  const real = (p: string) => fs.realpathSync.native(p);
  return {
    root, env,
    repo(name = 'repo') {
      const d = path.join(root, name);
      fs.mkdirSync(d, { recursive: true });
      git(d, ['init', '-q']);
      fs.writeFileSync(path.join(d, 'README.md'), '# scratch\n');
      git(d, ['add', '.']);
      git(d, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'first']);
      return real(d);
    },
    worktree(repo, name) {
      const d = path.join(root, name);
      git(repo, ['worktree', 'add', '-q', '-b', name, d]);
      return real(d);
    },
    plain(name = 'plain') {
      const d = path.join(root, name);
      fs.mkdirSync(d, { recursive: true });
      return real(d);
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}
