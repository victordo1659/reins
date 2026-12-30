// W66: Clean and links, Restore and unread files, path rules (dot files, new files below a link, searches), Write and the byte order mark.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { globMatcher, isValidGlob, relPath } from '@reins/core';
import { findTool, type ToolCtx } from '../src/loop/tools.js';
import activate from '../src/mods/rules/index.js';
import { checkRules, writeRules, type Rule } from '../src/mods/rules/rules.js';
import { addWorktrees, cleanRun } from '../src/parallel-run.js';
import { createRestore } from '../src/restore.js';

/** The environment of every process started, so a test can read what git was given. */
const spawned = vi.hoisted(() => [] as Array<NodeJS.ProcessEnv>);
vi.mock('node:child_process', async (load) => {
  const real = await load<typeof import('node:child_process')>();
  return { ...real, spawn: ((...a: Parameters<typeof real.spawn>) => { const env = (a[2] as { env?: NodeJS.ProcessEnv } | undefined)?.env; if (env) spawned.push(env); return real.spawn(...a); }) as typeof real.spawn };
});

vi.setConfig({ testTimeout: 90_000 });
const win = process.platform === 'win32';
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'w66g-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const put = (dir: string, rel: string, data: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), data); };
const read = (dir: string, rel: string) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch (e) { return `<${(e as { code?: string }).code}>`; } };
const link = (to: string, at: string) => fs.symlinkSync(to, at, win ? 'junction' : 'dir');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Windows lets only some accounts make a real symbolic link. */
function canSymlink(): boolean {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'w66s-'));
  try { fs.symlinkSync(d, path.join(d, 'l'), 'dir'); return true; } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const ok = <T extends object>(x: T | { why: string }): T => { if ('why' in x) throw new Error(x.why); return x as T; };

describe('Clean after a parallel run', () => {
  it('removes a link in a copy as a link, at any depth, and leaves what it leads to', async () => {
    const repo = tmp();
    const folder = tmp();
    const git = (...a: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    };
    git('init', '-q', '-b', 'main');
    put(repo, '.gitignore', 'node_modules\ndeep\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    put(repo, 'node_modules/pkg/index.js', 'OWNER');
    const deps = { env: () => ({ ...process.env }), signal: new AbortController().signal, save: () => undefined, job: (j: { work: () => Promise<unknown> }) => j.work() } as never;
    const tasks = await addWorktrees(repo, folder, 'w66', [{ name: 'one', slug: 'one', playbook: '' }], [], deps);
    const dir = tasks[0]!.dir;
    link(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
    fs.mkdirSync(path.join(dir, 'deep', 'a', 'b'), { recursive: true });
    link(path.join(repo, 'node_modules'), path.join(dir, 'deep', 'a', 'b', 'mods'));
    const res = await cleanRun({ repo, folder, tasks, merged: [], notMerged: [], head: git('rev-parse', 'HEAD'), branch: 'main' } as never, deps);
    expect(res).toEqual({ removed: ['one'], kept: [], unfinished: false });
    expect(read(repo, 'node_modules/pkg/index.js')).toBe('OWNER');
    expect(fs.existsSync(dir)).toBe(false);
  });

  it.runIf(canSymlink())('puts a tracked link back when the copy could not be removed, so Clean can run again', async () => {
    const repo = tmp();
    const folder = tmp();
    const outside = tmp();
    const git = (...a: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    };
    git('init', '-q', '-b', 'main');
    git('config', 'core.symlinks', 'true');
    put(outside, 'x.txt', 'SAME\n');
    fs.symlinkSync(outside, path.join(repo, 'shared'), 'dir');
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    const deps = { env: () => ({ ...process.env }), signal: new AbortController().signal, save: () => undefined, job: (j: { work: () => Promise<unknown> }) => j.work() } as never;
    const tasks = await addWorktrees(repo, folder, 'w66', [{ name: 'one', slug: 'one', playbook: '' }], [], deps);
    const dir = tasks[0]!.dir;
    expect(fs.lstatSync(path.join(dir, 'shared')).isSymbolicLink()).toBe(true);
    git('worktree', 'lock', dir); // `worktree remove --force` now fails and leaves the copy as it is
    const job = { repo, folder, tasks, merged: [], notMerged: [], head: git('rev-parse', 'HEAD'), branch: 'main' } as never;
    const first = await cleanRun(job, deps);
    expect(first.kept[0]!.why).toContain('still in use');
    expect(fs.lstatSync(path.join(dir, 'shared')).isSymbolicLink()).toBe(true);
    expect(read(outside, 'x.txt')).toBe('SAME\n');
    git('worktree', 'unlock', dir);
    expect(await cleanRun(job, deps)).toEqual({ removed: ['one'], kept: [], unfinished: false });
    expect(read(outside, 'x.txt')).toBe('SAME\n');
  });
});

describe('git for restore points', () => {
  it('speaks English whatever the computer is set to, so its words can be read', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'A');
    spawned.length = 0;
    const r = createRestore({ home: tmp(), env: () => ({ ...process.env, LC_ALL: 'de_DE.UTF-8' }), settings: () => ({ keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 60000, skip: [] }) });
    ok(await r.take(dir, 'p'));
    expect([...new Set(spawned.map((e) => e.LC_ALL))]).toEqual(['C']);
  });
});

/** Holds `file` open with no sharing, as another program would, until the answer is called. */
async function lock(file: string): Promise<() => Promise<void>> {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'held'; Start-Sleep 120`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise<void>((res, rej) => { child.stdout!.once('data', () => res()); child.once('exit', () => rej(new Error('no lock'))); });
  return () => new Promise<void>((res) => { child.once('exit', () => res()); child.kill(); });
}

describe.runIf(win)('Restore and a file that could not be read', () => {
  const svc = () => createRestore({ home: tmp(), env: () => ({ ...process.env }), settings: () => ({ keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 60000, skip: [] }) });
  /** As Edit writes: a temp file and a rename, so the file is born now. */
  const replace = (dir: string, rel: string, text: string) => { put(dir, `${rel}.tmp`, text); fs.renameSync(path.join(dir, `${rel}.tmp`), path.join(dir, rel)); };

  it.each([false, true])('keeps it and names it (held by an earlier point: %s)', async (earlier) => {
    const dir = tmp();
    put(dir, 'locked.txt', 'OWNER-1');
    put(dir, 'a.txt', 'OLD');
    const r = svc();
    if (earlier) {
      ok(await r.take(dir, 'earlier'));
      put(dir, 'locked.txt', 'OWNER-2');
    }
    const free = await lock(path.join(dir, 'locked.txt'));
    const before = ok(await r.take(dir, 'before'));
    await free();
    expect(before.partial).toBeDefined();
    await sleep(50);
    replace(dir, 'locked.txt', 'AGENT');
    put(dir, 'a.txt', 'NEW');
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect(read(dir, 'locked.txt')).toBe('AGENT');
    expect(read(dir, 'a.txt')).toBe('OLD');
    expect(res).toEqual({ left: [], kept: ['locked.txt'] });
  });

  it('keeps a file the undo point could not read: changed or new since the point', async () => {
    const dir = tmp();
    put(dir, 'locked.txt', 'OWNER-1');
    put(dir, 'a.txt', 'OLD');
    const r = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(50);
    put(dir, 'locked.txt', 'AGENT-1');
    put(dir, 'new.txt', 'NEW-1');
    put(dir, 'a.txt', 'NEW');
    ok(await r.take(dir, 'mid'));
    put(dir, 'locked.txt', 'AGENT-2');
    put(dir, 'new.txt', 'NEW-2');
    const free = [await lock(path.join(dir, 'locked.txt')), await lock(path.join(dir, 'new.txt'))];
    const undo = ok(await r.take(dir, 'undo'));
    for (const f of free) await f();
    expect(undo.partial).toBeDefined();
    const res = ok(await r.put(dir, before.commit, undo.commit, before.at));
    expect(read(dir, 'locked.txt')).toBe('AGENT-2');
    expect(read(dir, 'new.txt')).toBe('NEW-2');
    expect(read(dir, 'a.txt')).toBe('OLD');
    expect({ left: res.left, kept: [...res.kept].sort() }).toEqual({ left: [], kept: ['locked.txt', 'new.txt'] });
  });

  it('brings it back from the earlier point when it was deleted since', async () => {
    const dir = tmp();
    put(dir, 'locked.txt', 'OWNER-1');
    const r = svc();
    ok(await r.take(dir, 'earlier'));
    put(dir, 'locked.txt', 'OWNER-2');
    const free = await lock(path.join(dir, 'locked.txt'));
    const before = ok(await r.take(dir, 'before'));
    await free();
    expect(before.partial).toBeDefined();
    fs.rmSync(path.join(dir, 'locked.txt'));
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect(read(dir, 'locked.txt')).toBe('OWNER-1');
    expect(res).toEqual({ left: [], kept: [] });
  });
});

const h = { relPath, globMatcher, isValidGlob };
const RULE: Rule = { id: 'r', words: 'Keep out of secret', on: true, do: 'block', check: { path: 'secret/**' } };
const BLOCKED = { block: 'Blocked by rule: Keep out of secret' };

describe('a Block path rule', () => {
  it('covers dot files and dot folders', () => {
    const cwd = tmp();
    for (const file_path of ['secret/.env', 'secret/.ssh/id']) expect(checkRules([RULE], { tool: 'Read', input: { file_path }, cwd }, h)).toEqual(BLOCKED);
  });
  it('holds for a new file several folders below a link', () => {
    const cwd = tmp();
    fs.mkdirSync(path.join(cwd, 'secret'));
    link(path.join(cwd, 'secret'), path.join(cwd, 'innocent'));
    expect(checkRules([RULE], { tool: 'Write', input: { file_path: 'innocent/new/deep/n.txt' }, cwd }, h)).toEqual(BLOCKED);
  });
  it('a search from a parent folder leaves the closed files out and says how many', async () => {
    const cwd = tmp();
    const home = tmp();
    put(cwd, 'secret/a.txt', 'PLAIN-SECRET');
    put(cwd, 'secret/.env', 'PLAIN-DOT');
    put(cwd, 'open.txt', 'PLAIN-OPEN');
    writeRules(home, [RULE]);
    // The mod's own PreToolUse check on the input object, then the tool on that same object, as the engine does it.
    let check!: (o: unknown) => unknown;
    activate({
      core: { globMatcher, isValidGlob, relPath } as never,
      registerHook: (x: { event: string; check: (host: unknown) => typeof check }) => { if (x.event === 'PreToolUse') check = x.check({ dir: home, redact: (s: string) => s }); },
      registerRoute: () => undefined,
    } as never);
    const ctx: ToolCtx = { cwd, home, policy: () => ({ mode: 'write', guards: [], allowShell: true }), signal: new AbortController().signal, redact: (s) => s, redactAll: (s) => s, platform: process.platform };
    const run = async (tool: string, input: Record<string, unknown>) => {
      expect(check({ tool, input, cwd })).toBeUndefined();
      return (await findTool(tool)!.run!(input, ctx, { abs: cwd, root: cwd })).text;
    };
    expect(await run('Grep', { pattern: 'PLAIN' })).toBe('open.txt:1:PLAIN-OPEN\n[left out 2 files that a rule blocks]');
    expect(await run('Glob', { pattern: '**' })).toBe('open.txt\n[left out 2 files that a rule blocks]');
  });
});

describe('Write and the byte order mark', () => {
  it('keeps the mark of the file it replaces, and Edit keeps it on a loose match', async () => {
    const cwd = tmp();
    put(cwd, 'a.ps1', '\ufeffWrite-Host old\r\n');
    const abs = path.join(cwd, 'a.ps1');
    const ctx: ToolCtx = { cwd, home: tmp(), policy: () => ({ mode: 'write', guards: [], allowShell: true }), signal: new AbortController().signal, redact: (s) => s, redactAll: (s) => s, platform: process.platform };
    const res = await findTool('Write')!.run!({ file_path: 'a.ps1', content: 'Write-Host new\n' }, ctx, { abs, root: cwd });
    expect(res.text).toContain('byte order mark');
    expect(read(cwd, 'a.ps1')).toBe('\ufeffWrite-Host new\r\n');
    await findTool('Edit')!.run!({ file_path: 'a.ps1', old_string: 'Write-Host new   ', new_string: 'Write-Host last' }, ctx, { abs, root: cwd });
    expect(read(cwd, 'a.ps1')).toBe('\ufeffWrite-Host last\r\n');
  });
});
