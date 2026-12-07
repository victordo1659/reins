// Milestone P, Task 29 phase A, fix round, item 5: a helper process (the process-tree kill after a timeout or an abort) gets an env
// worked out when IT starts, not the one the command started with.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const killed = vi.hoisted(() => [] as Array<NodeJS.ProcessEnv | undefined>);
vi.mock('../src/proc.js', async (orig) => {
  const m = await orig<typeof import('../src/proc.js')>();
  return { ...m, killTree: (pid: number | undefined, env?: NodeJS.ProcessEnv) => { killed.push(env); m.killTree(pid, env); } };
});

const { STOP_GRACE_MS } = await import('../src/proc.js');
const { runCommand } = await import('../src/commands.js');
const { runShell } = await import('../src/loop/shell.js');

const node = JSON.stringify(process.execPath);
beforeEach(() => { killed.length = 0; });

describe('fix 5: helper processes ask for their env when they start', () => {
  // M9: a timeout tells the holder to stop (its stdin closes) and the holder ends its own tree, so the server starts no kill helper and
  // no env is handed to one. The server's own kill (with an env worked out at that moment) is only the fallback for a holder that hangs.
  it('a timed-out workflow command is ended by its holder: the server starts no kill helper', async () => {
    let n = 0;
    const env = () => ({ ...process.env, STARTED: String(++n) });
    const r = await runCommand(`${node} -e "setTimeout(() => {}, 20000)"`, { cwd: process.cwd(), timeoutMs: 400, env });
    expect(r.stdout).toContain('timed out');
    expect(killed).toEqual([]);
    expect(n).toBe(1); // only the command's own start asked for an env
  });

  // W33 K1a: the shell runs under the holder too. An abort ends the tree through the holder; the server's own kill (with a fresh env) is the fallback after
  // STOP_GRACE_MS and is cancelled when the command closes, so a pid that is gone is never killed.
  it('an abort of the shell tool is ended by its holder: the server starts no kill helper, even after the grace time', async () => {
    let n = 0;
    const ac = new AbortController();
    const ctx = {
      cwd: process.cwd(), env: () => ({ ...process.env, STARTED: String(++n) }), redactStream: () => ({ push: (t: string) => t, end: () => '' }),
      platform: process.platform, signal: ac.signal, redact: (t: string) => t, redactAll: (t: string) => t,
    };
    const running = runShell({ command: process.platform === 'win32' ? 'Start-Sleep -Seconds 20' : 'sleep 20' }, ctx as never);
    await new Promise((r) => setTimeout(r, 1500));
    ac.abort();
    await running;
    await new Promise((r) => setTimeout(r, STOP_GRACE_MS + 1000));
    expect(killed).toEqual([]);
    expect(n).toBe(1);
  }, 30_000);
});
