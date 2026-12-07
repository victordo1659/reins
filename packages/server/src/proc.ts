import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// On Windows a hard kill of the server ends its direct children and leaves their children (measured, M9 spec 3). So the shell is not a direct child: a detached
// holder starts it and sits on a pipe from the server. The pipe closing means the server is gone, however it died; the holder ends the tree it still owns.
// The pipe is fd 3, so the command keeps the holder's stdin, stdout and stderr: the server's own pipes to the command (an MCP server speaks over them).
// argv: the command line (run by a shell), or with a second argument the JSON `{ file, args }` (run with no shell). No pid is stored, so none can be reused.
export const HOLDER = `
const { spawn, spawnSync } = require('child_process');
const net = require('net');
const path = require('path');
const env = { ...process.env };
if (process.versions.electron) delete env.ELECTRON_RUN_AS_NODE;
const a = process.argv[2] ? JSON.parse(process.argv[2]) : undefined;
const c = a ? spawn(a.file, a.args, { env, windowsHide: true, stdio: 'inherit' }) : spawn(process.argv[1], { env, shell: true, windowsHide: true, stdio: 'inherit' });
c.on('error', (e) => { console.error(String(e.message)); process.exit(127); });
const end = () => {
  const sys = path.win32.join(process.env.SystemRoot ?? 'C:\\\\Windows', 'System32');
  if (process.platform === 'win32') spawnSync(path.win32.join(sys, 'taskkill.exe'), ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, cwd: sys });
  else process.kill(0, 'SIGKILL');
  process.exit(1);
};
c.on('exit', (code) => process.exit(code ?? 1));
new net.Socket({ fd: 3, readable: true }).on('end', end).on('close', end).on('error', end).resume();
`;

/**
 * Runs a command line under the holder, in the folder. The child's stdin, stdout and stderr are the command's own; `link` is the life link:
 * ending or destroying it makes the holder end the command's tree (the server dying does the same). Spawn errors arrive on `child`.
 */
export function spawnHeld(cmd: string | { file: string; args: string[] }, o: { cwd: string; env?: NodeJS.ProcessEnv }) {
  const argv = typeof cmd === 'string' ? [cmd] : ['', JSON.stringify(cmd)];
  // Inside the desktop app `execPath` is the app, so the holder runs as Node (it drops the variable again before it starts the command).
  const env = process.versions.electron ? { ...(o.env ?? process.env), ELECTRON_RUN_AS_NODE: '1' } : o.env;
  const child = spawn(process.execPath, ['-e', HOLDER, '--', ...argv], { cwd: o.cwd, ...(env ? { env } : {}), windowsHide: true, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  const link = child.stdio[3] as import('node:stream').Duplex;
  link.on('error', () => {});
  return { child: child as ChildProcessWithoutNullStreams, link };
}
export const STOP_GRACE_MS = 3000;
/**
 * Ends a held command the way `commands.ts` does: the life link is destroyed (the holder ends its tree), and a tree kill follows after the grace
 * period for a holder that does not end. Answers the cancel of that kill (call it when the child has closed).
 */
export function stopHeld(h: Pick<ReturnType<typeof spawnHeld>, 'child' | 'link'>, env?: () => NodeJS.ProcessEnv | undefined): () => void {
  h.link.destroy();
  const t = setTimeout(() => killTree(h.child.pid, env?.()), STOP_GRACE_MS); // the kill helper's env is worked out when it runs
  return () => clearTimeout(t);
}
/**
 * Kill a process and everything it started. On Windows a plain kill leaves the children
 * running (Phase 0 P0.5b), so use taskkill /T. Elsewhere the child was spawned detached,
 * so its pid is also its process group.
 */
export function killTree(pid: number | undefined, env?: NodeJS.ProcessEnv): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    // Locating a system file, not building the child's env: this server's own SystemRoot says where Windows is. The helper is started by its
    // absolute path and with the system folder as its cwd, so a file in the project (or in this server's cwd) can never stand in for it.
    const sys = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
    const exe = path.win32.join(sys, 'taskkill.exe');
    // Absent: nothing is started; the caller's timers finish the call.
    if (!fs.existsSync(exe)) return;
    spawnSync(exe, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, cwd: sys, ...(env ? { env } : {}) });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** Runs a Node script with this process's runtime. Inside the desktop app `execPath` is the app, so ELECTRON_RUN_AS_NODE makes it Node. */
export function spawnNode(args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, args, { cwd: o.cwd, shell: false, windowsHide: true, stdio: 'pipe', env: { ...o.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) } });
}
