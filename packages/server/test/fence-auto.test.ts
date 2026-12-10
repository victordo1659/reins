// W34 P2a (D1a, D1b): in a fenced parallel run, auto-approve is one global switch. On: the shell has no list, only git is held to the safe shapes.
// Off: the list stays, grown by the run's own gate and install, and saving work in git is allowed.
import { describe, it, expect, afterEach } from 'vitest';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTool, type Policy, type ToolRequest } from '@reins/core';
import { DENY_BRANCH, DENY_GIT, DENY_OFF } from '../src/approve-fence.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fauto-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

/** A fenced run's session with a held turn. `go(command)`: 'ran' when the guard and the approval both let it through, else the refusal words. */
async function setup(auto: boolean) {
  const store = openStore(':memory:');
  const t = testEngine([{ hold: true }]);
  const cwd = tmp();
  const parallel: NonNullable<SessionDeps['parallel']> = { fenced: () => true, capWords: () => undefined, approve: () => 'fence', job: () => ({ gate: 'make check', install: 'make deps' }) };
  let onApprove: ((r: ToolRequest) => Promise<{ behavior: string; message?: string }>) | undefined;
  let policy: (() => Policy) | undefined;
  const makeEngine: SessionDeps['makeEngine'] = (opts) => {
    onApprove = opts.onApprove as typeof onApprove;
    const e = t.makeEngine(opts);
    const open = e.open.bind(e);
    e.open = (o) => { policy = o.policy; return open(o); };
    return e;
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (auto) store.putSetting('autoApprove', true);
  const s = openSession({ store, makeEngine, dir: tmp(), parallel }, row, true);
  s.message('go');
  await until(() => t.turns.length === 1 && policy !== undefined && onApprove !== undefined);
  const go = async (command: string, tool = 'Bash'): Promise<string> => {
    const blocked = checkTool(policy!(), tool, { command }, cwd);
    if (blocked) return blocked.replace(/^Blocked by Reins: /, '');
    const d = await onApprove!({ tool, input: { command } });
    return d.behavior === 'allow' ? 'ran' : (d.message ?? 'denied').replace(/^The user said no: /, '');
  };
  return { cwd, go, stop: async () => { await s.close(); } };
}

describe('auto-approve on', () => {
  it('runs installs, npx and a read of $HOME, in both shells', async () => {
    const x = await setup(true);
    for (const c of ['npm install left-pad', 'npx jest', 'cat $HOME/x', 'git add -A && git commit -qm "x"', 'git status']) {
      expect(await x.go(c), c).toBe('ran');
      expect(await x.go(c, 'PowerShell'), c).toBe('ran');
    }
    await x.stop();
  });

  it('refuses a git command that could move the main project\'s branches', async () => {
    const x = await setup(true);
    for (const c of ['git branch -f main', 'git push . HEAD:main', 'git update-ref refs/heads/main HEAD', 'git stash', 'npm test && git branch -f main']) {
      expect(await x.go(c), c).toBe(DENY_BRANCH.slice(2));
    }
    await x.stop();
  });

  it('a save with `;`, a pipe, 2>&1 and a path-like word in the message runs (P2)', async () => {
    const x = await setup(true);
    for (const c of ['git add -A; git commit -m "Add /api/boards/:id/stats" 2>&1 | Select-Object -Last 3', 'Add-Content public/style.css ".a { x: 1 } /api/columns/ end"']) expect(await x.go(c, 'PowerShell'), c).toBe('ran');
    await x.stop();
  });

  it('a command naming another folder is still refused by the word rule', async () => {
    const x = await setup(true);
    expect(await x.go('cat ../other/x')).toMatch(/outside this task's folder/);
    await x.stop();
  });
});

describe('auto-approve off', () => {
  it('refuses what is off the list with the fence words', async () => {
    const x = await setup(false);
    for (const c of ['npm install left-pad', 'npx jest', 'cat $HOME/x']) expect(await x.go(c), c).toBe(DENY_OFF.slice(2));
    expect(await x.go('git branch -f main')).toBe(DENY_GIT.slice(2)); // a refused git shape: the words say Reins saves the work, not "blocked"
    await x.stop();
  });

  it('runs the run\'s own gate and install, exactly, and the new shapes', async () => {
    const x = await setup(false);
    for (const c of ['make check', 'make deps', 'npm test 2>&1 | tail -30', 'npm test -- src/a.ts', 'cd src && npm test']) expect(await x.go(c), c).toBe('ran');
    expect(await x.go('make check x')).toBe(DENY_OFF.slice(2));
    await x.stop();
  });

  it('the P0 shapes pass: `;` chains, a pipe to Select-Object or tail, 2>&1 (P2)', async () => {
    const x = await setup(false);
    for (const c of ['git add -A; git commit -m "x y" 2>&1 | Select-Object -Last 3', 'npm test 2>&1 | Select-Object -Last 15; git add -A; git commit -m "done"', 'git add -A && git commit -m "x" 2>&1 | tail -5', 'npm test 2>&1 | Select-String "^ℹ (pass|fail)"; git add -A; git commit -m "done"']) expect(await x.go(c, 'PowerShell'), c).toBe('ran');
    await x.stop();
  });

  it('allows saving work in git, and the commit lands in the copy', async () => {
    const x = await setup(false);
    const save = 'git -c user.email=a@b.c -c user.name=x commit -qm "x"';
    execSync('git init -q', { cwd: x.cwd });
    expect(await x.go(save)).toBe('ran');
    expect(await x.go('git add -A && git commit -qm "x" --allow-empty')).toBe('ran');
    execSync(save + ' --allow-empty', { cwd: x.cwd });
    expect(execSync('git log --oneline', { cwd: x.cwd }).toString()).toMatch(/ x/);
    for (const c of ['git commit --amend -qm "x"', 'git -C .. commit -qm "x"', 'git -c core.hooksPath=x commit -qm "x"', ]) expect(await x.go(c), c).toBe(DENY_GIT.slice(2));
    expect(await x.go('git commit -qm "a" ; rm x')).toBe(DENY_OFF.slice(2)); // the git part is a save; the refused part is rm
    await x.stop();
  });
});
