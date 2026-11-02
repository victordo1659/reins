import { execFile } from 'node:child_process';
import path from 'node:path';

// The only file that names OS commands for the running-program list. Any failure rejects; the caller keeps its last good list.

/** One program name per line of the list command's output. Unique and sorted. */
export const parseRunning = (out: string, platform: NodeJS.Platform): string[] => {
  const names = new Set<string>();
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const name = platform === 'win32' ? /^"([^"]*)"/.exec(line)?.[1] : line.slice(line.lastIndexOf('/') + 1).trim();
    if (name) names.add(name);
  }
  return [...names].sort();
};

/** The names of the programs running now. */
export function listRunning(env: () => NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  // Windows: the helper is started by its absolute path under System32 and with that folder as its cwd, so a file in the project can never stand in for it.
  const sys = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const [file, args, cwd] = platform === 'win32' ? [path.win32.join(sys, 'tasklist.exe'), ['/fo', 'csv', '/nh'], sys] : ['ps', ['-A', '-o', 'comm='], undefined];
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, env: env(), windowsHide: true, timeout: 3000, maxBuffer: 2 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve(parseRunning(out, platform))));
  });
}
