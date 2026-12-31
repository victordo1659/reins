// The disaster guard end to end: a real server and loop with a fake provider, auto-approve on. The blocked command is a force push whose `git` is a fake
// script on PATH that only writes a marker file, so nothing real runs even when the guard is off.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findGitBash } from '../src/loop/shell.js';
import { shellToolName } from '../src/loop/tools.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';
import { toolResults } from './loop-harness.js';

vi.setConfig({ testTimeout: 60_000 });
const win = process.platform === 'win32';
const PUSH = 'git push --force origin main';
const shell = (command: string, more: object = {}, name = shellToolName(process.platform)) => ({ name, input: { command, ...more } });

let marker = '';
let oldPath: string | undefined;
beforeEach(() => {
  const bin = tmpDir();
  marker = path.join(tmpDir(), 'ran.txt');
  // Both spellings on Windows: PowerShell starts the .cmd, Git Bash the one with no ending.
  if (win) fs.writeFileSync(path.join(bin, 'git.cmd'), `@echo %*>> "${marker}"\r\n`);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$@" >> "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
});
afterEach(async () => {
  process.env.PATH = oldPath;
  await cleanup();
});

const ran = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '');
const asked = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
const results = (w: LoopWorld) => JSON.stringify(asked(w).flatMap((r) => toolResults(r.body)).map((r) => r.content));
/** The agent reads why, the command did not run, and no person was asked anything. */
const blocked = (w: LoopWorld, id: string) => {
  expect(results(w)).toMatch(/Blocked by Reins: this force push .*say so in your reply/);
  expect(ran()).not.toContain('push');
  expect(w.rows(id, 'question').filter((r) => (r.data as { kind?: string }).kind !== 'trust')).toEqual([]); // a playbook asks its own question before it starts
};
async function boot(turns: Parameters<typeof bootLoop>[0]) {
  const w = await bootLoop(turns);
  w.store.putSetting('autoApprove', true);
  return w;
}

describe('the disaster guard in a real chat', () => {
  it('a chat: the agent is told, nobody is asked, and the next command runs', async () => {
    const w = await boot([{ tools: [shell(PUSH)], text: 'I did not push.' }, { tools: [shell('git push --force origin feat')], text: 'pushed' }]);
    const id = await w.session();
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    blocked(w, id);
    await w.say(id, 'to the branch then');
    await w.settled(id, 2, 30_000);
    expect(ran()).toContain('push --force origin feat');
  });

  it('a chat with auto-approve off: no card for a command that would be refused anyway', async () => {
    const w = await bootLoop([{ tools: [shell(PUSH)], text: 'no' }]);
    const id = await w.session();
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    blocked(w, id);
  });

  it('a background command', async () => {
    const w = await boot([{ tools: [shell(PUSH, { background: true })], text: 'no' }]);
    const id = await w.session();
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    blocked(w, id);
  });

  it.runIf(win && findGitBash())('Git Bash on Windows', async () => {
    // Git Bash puts its own git before the fake one, so the shell ends before it could get there.
    const w = await boot([{ tools: [shell(`exit 0; bash -c "${PUSH}"`, {}, 'Bash')], text: 'no' }]);
    w.store.putSetting('shell.windows', 'bash');
    const id = await w.session();
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    blocked(w, id);
  });

  it('a helper', async () => {
    const w = await boot([{ tools: [shell(PUSH)], text: 'worker done' }]);
    const file = path.join(w.cwd, 'flow.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: sub\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## subagent Worker\nmode: write\n> Push.\n');
    const id = await w.session();
    expect((await w.post(id, 'run', { path: file })).status).toBe(200);
    await vi.waitFor(() => expect(asked(w).length).toBeGreaterThanOrEqual(2), { timeout: 30_000 });
    blocked(w, id);
  });

  it('a parallel task', async () => {
    const w = await boot([{ tools: [shell(PUSH)], text: 'no' }]);
    const r = await w.api('POST', '/api/parallel', { body: { title: 'two', repo: w.cwd, tasks: [{ name: 'one', dir: tmpDir() }] } });
    expect(r.status, r.text).toBe(200);
    const id = r.json.tasks[0].sessionId as string;
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    blocked(w, id);
  });

  it('turned off like any mod, it stops nothing', async () => {
    const w = await boot([{ tools: [shell(PUSH)], text: 'pushed' }]);
    expect((await w.api('DELETE' as 'POST', '/api/mods/disaster-guard')).status).toBe(200);
    const id = await w.session();
    await w.say(id, 'push it');
    await w.settled(id, 1, 30_000);
    expect(ran()).toContain('push --force origin main');
  });
});
