import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// On Windows a hard kill of the server ends its direct children and leaves their children (measured, M9 spec 3). So the shell is not a direct child: a detached
// holder starts it and sits on a pipe from the server. The pipe closing means the server is gone, however it died; the holder ends the tree it still owns.
// The pipe is fd 3, so the command keeps the holder's stdin, stdout and stderr: the server's own pipes to the command (an MCP server speaks over them).
// argv: the command line (run by a shell), or with a second argument the JSON `{ file, args }` (run with no shell). No pid is stored, so none can be reused.
// `msys`: the file is Git for Windows' bash. For Windows, a program it starts is a child of a process that has ended already, so `taskkill /T` does not find
// it. The holder marks the command's env, which all it starts inherits, and at the end asks that same bash which of its processes (`/proc`) carry the mark, or are children of one that does (`env -i` drops the mark), before anything is
// killed: a child whose parent has ended can no longer be told apart. All searches together stay under `MSYS_FIND_MS`, so the holder is done before its grace ends.
// `sweep`: when the command ends by itself, what it left running goes too. Windows keeps the ended parent's id on each, so they are looked up by it.
// ponytail: one whose own parent in between has ended as well is not found (Git Bash's mark finds its own). A Windows job object would get all.
// `noWindow`: on Windows the command gets a console with no window at all, not a hidden one: Blender shows its console again when a render ends, and an empty
// PowerShell window then stood on the person's screen. libuv does that only when no pipe is inherited, so the holder passes the three streams on itself.
export const MSYS_FIND_MS = 12_000;
export const HOLDER = `
const { spawn, spawnSync } = require('child_process');
const net = require('net');
const path = require('path');
const env = { ...process.env };
if (process.versions.electron) delete env.ELECTRON_RUN_AS_NODE;
const a = process.argv[2] ? JSON.parse(process.argv[2]) : undefined;
const mark = require('crypto').randomUUID();
if (a && a.msys) env.REINS_COMMAND = mark;
const since = Date.now() - 1000;
const pump = !!a && !!a.noWindow && process.platform === 'win32';
const c = a ? spawn(a.file, a.args, { env, windowsHide: true, stdio: pump ? 'pipe' : 'inherit' }) : spawn(process.argv[1], { env, shell: true, windowsHide: true, stdio: 'inherit' });
c.on('error', (e) => { console.error(String(e.message)); process.exit(127); });
const sys = path.win32.join(process.env.SystemRoot ?? 'C:\\\\Windows', 'System32');
const kill = (pids) => spawnSync(path.win32.join(sys, 'taskkill.exe'), [...pids.flatMap((p) => ['/pid', p]), '/T', '/F'], { stdio: 'ignore', windowsHide: true, cwd: sys });
const pidsOf = (file, args, env, timeout) => (spawnSync(file, args, { env, encoding: 'utf8', windowsHide: true, cwd: sys, timeout }).stdout || '').split(/\\s+/).filter((p) => /^\\d+$/.test(p));
// Ends the marked processes. first: killed together with what the first search finds, never before it.
const marked = (first) => {
  const find = 'k=" "; for f in $(grep -lzxF REINS_COMMAND=' + mark + ' /proc/[0-9]*/environ 2>/dev/null); do f=\${f#/proc/}; k+="\${f%/environ} "; done; '
    + 'n=1; while [ $n ]; do n=; for d in /proc/[0-9]*; do p=\${d#/proc/}; [[ $k != *" $p "* ]] && read -r q 2>/dev/null < $d/ppid && [[ $k == *" $q "* ]] && k+="$p " && n=1; done; done; '
    + 'for p in $k; do read -r w 2>/dev/null < /proc/$p/winpid && echo "$w"; done';
  const until = Date.now() + ${MSYS_FIND_MS};
  // Again until none is left: one may have been starting another just then.
  for (let i = 0; i < 5; i++) {
    const ms = until - Date.now();
    const left = ms > 0 ? pidsOf(a.file, ['-c', find], { SystemRoot: process.env.SystemRoot }, ms) : [];
    const pids = i ? left : [...first, ...left];
    if (pids.length) kill(pids);
    if (!left.length) break;
  }
};
const orphans = () => {
  const ask = "$all=@(([wmisearcher]'SELECT ProcessId,ParentProcessId,CreationDate FROM Win32_Process').Get());$t=[DateTimeOffset]::FromUnixTimeMilliseconds(" + since + ").UtcDateTime;$q=@(" + c.pid + ");"
    + "for($i=0;$i -lt $q.Count;$i++){foreach($p in $all){if($p.ParentProcessId -eq $q[$i] -and [Management.ManagementDateTimeConverter]::ToDateTime($p.CreationDate).ToUniversalTime() -ge $t){$q+=$p.ProcessId}}};for($i=1;$i -lt $q.Count;$i++){$q[$i]}";
  const left = pidsOf(path.win32.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ask], process.env, 10000);
  if (left.length) kill(left);
};
const end = () => {
  if (process.platform === 'win32') {
    if (a && a.msys) marked([String(c.pid)]); else kill([String(c.pid)]);
  } else process.kill(0, 'SIGKILL');
  process.exit(1);
};
c.on('exit', (code) => { if (a && a.sweep && process.platform === 'win32') { orphans(); if (a.msys) marked([]); } if (pump) last(code ?? 1); else process.exit(code ?? 1); });
let last;
if (pump) {
  for (const s of [process.stdin, process.stdout, process.stderr, c.stdin]) s.on('error', () => {});
  process.stdin.pipe(c.stdin);
  c.stdout.pipe(process.stdout);
  c.stderr.pipe(process.stderr);
  // Out when all output is passed on: at the end of both pipes, or once they are quiet, or after a second (a program left running may hold them open, and print on).
  last = (code) => {
    const out = () => process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
    const until = Date.now() + 1000;
    let t = setTimeout(out, 200);
    for (const s of [c.stdout, c.stderr]) s.on('data', () => { if (Date.now() < until) { clearTimeout(t); t = setTimeout(out, 200); } });
    c.on('close', () => { clearTimeout(t); out(); });
  };
}
new net.Socket({ fd: 3, readable: true }).on('end', end).on('close', end).on('error', end).resume();
`;

/**
 * Runs a command line under the holder, in the folder. The child's stdin, stdout and stderr are the command's own; `link` is the life link:
 * ending or destroying it makes the holder end the command's tree (the server dying does the same). Spawn errors arrive on `child`.
 */
export function spawnHeld(cmd: string | { file: string; args: string[]; msys?: boolean; sweep?: boolean; noWindow?: boolean }, o: { cwd: string; env?: NodeJS.ProcessEnv }) {
  const argv = typeof cmd === 'string' ? [cmd] : ['', JSON.stringify(cmd)];
  // Inside the desktop app `execPath` is the app, so the holder runs as Node (it drops the variable again before it starts the command).
  const env = process.versions.electron ? { ...(o.env ?? process.env), ELECTRON_RUN_AS_NODE: '1' } : o.env;
  const child = spawn(process.execPath, ['-e', HOLDER, '--', ...argv], { cwd: o.cwd, ...(env ? { env } : {}), windowsHide: true, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  const link = child.stdio[3] as import('node:stream').Duplex;
  link.on('error', () => {});
  return { child: child as ChildProcessWithoutNullStreams, link, ...(typeof cmd === 'object' && cmd.msys ? { graceMs: MSYS_GRACE_MS } : {}) };
}
export const STOP_GRACE_MS = 3000;
/** The holder of a Git Bash command looks for its processes first, and must not be killed while it does. */
export const MSYS_GRACE_MS = 15_000;
/**
 * Ends a held command the way `commands.ts` does: the life link is destroyed (the holder ends its tree), and a tree kill follows after the grace
 * period for a holder that does not end. Answers the cancel of that kill (call it when the child has closed).
 */
export function stopHeld(h: Pick<ReturnType<typeof spawnHeld>, 'child' | 'link'> & { graceMs?: number }, env?: () => NodeJS.ProcessEnv | undefined): () => void {
  h.link.destroy();
  const t = setTimeout(() => killTree(h.child.pid, env?.()), h.graceMs ?? STOP_GRACE_MS); // the kill helper's env is worked out when it runs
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

/** The words of a command, by statement. Quoted text is one word; brackets and commas only part words. A pipeline stays one statement. */
function statements(command: string): string[][] {
  const out: string[][] = [[]];
  for (const m of command.matchAll(/"([^"]*)"|'([^']*)'|(\|\||&&|[;&\r\n])|(\|)|([^\s"'`;&|(){},$=]+)/g)) {
    if (m[3] !== undefined) out.push([]);
    else out.at(-1)!.push((m[1] ?? m[2] ?? m[4] ?? m[5])!);
  }
  return out;
}

const KILLS = /^(stop-process|spps|kill|taskkill|pkill|killall|\.kill)$/;
const FINDS = /^(get-process|gps|ps|pgrep|pidof)$/;
const baseName = (word: string) => word.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '');

/**
 * Why a shell command must not run: it would end this server (its pid, or a kill by the name of its program or of Reins). Undefined: it may run.
 * ponytail: reads the words of the command only. A pid or a name kept in a variable or worked out at run time, `wmic`, a script file and
 * `process.kill` in a program all get through. It can over-block: a `Where-Object` filter that leaves this process out is not read.
 */
export function stopsReins(command: string, me: { pid: number; exec: string } = { pid: process.pid, exec: process.execPath }): string | undefined {
  const program = baseName(me.exec);
  const pid = String(me.pid);
  const isMine = (word: string) => {
    const glob = baseName(word);
    if (!glob || glob.startsWith('-')) return false;
    const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    return re.test(program) || re.test('reins');
  };
  const hit = (words: string[]): boolean => {
    // A command handed to another shell as text (`cmd /c "..."`, `powershell -Command "..."`) is read the same way.
    if (words.some((w, i) => i > 0 && /\s/.test(w) && /^(\/{1,2}[ck]|-c|-command)$/i.test(words[i - 1]!) && statements(w).some(hit))) return true;
    const low = words.map((w) => (/\.kill$/i.test(w) ? '.kill' : baseName(w)));
    // `docker ps` and `docker compose kill` act on containers, not on this computer's processes.
    let docker = false;
    low.forEach((w, i) => {
      if (words[i] === '|') docker = false;
      else if (/^(docker|podman)(-compose)?$/.test(w)) docker = true;
      else if (docker && (w === 'ps' || w === 'kill')) low[i] = '';
    });
    const kill = low.findIndex((w) => KILLS.test(w));
    if (kill < 0) return false;
    return words.some((word, i) => {
      const w = low[i]!;
      // What a lookup names: `Get-Process node | Stop-Process`, `kill $(pgrep node)`. Its words end at the pipe.
      if (FINDS.test(w)) {
        for (let j = i + 1; j < words.length && words[j] !== '|'; j++) {
          if (words[j] === pid || (!words[j]!.startsWith('-') && !/^\d+$/.test(words[j]!) && isMine(words[j]!))) return true;
        }
        return false;
      }
      if (!KILLS.test(w)) return false;
      const byName = w === 'pkill' || w === 'killall';
      let flag = '';
      for (let j = i + 1; j < words.length && words[j] !== '|'; j++) {
        const arg = words[j]!;
        if (arg.startsWith('-') || /^\/{1,2}[a-z]+$/i.test(arg)) { flag = arg.replace(/^[-/]+/, '').toLowerCase(); continue; }
        if (arg === pid && !byName) return true;
        // A name counts only where a name is meant: -Name (or its short forms), taskkill /IM and /FI, pkill and killall.
        const named = byName || (w === 'taskkill' ? flag === 'im' : /^(n|na|nam|name|processname)(:|$)/.test(flag));
        if (named && isMine(arg)) return true;
        const filter = w === 'taskkill' && flag === 'fi' ? /^(imagename|pid)\s+eq\s+(\S+)$/i.exec(arg) : null;
        if (filter && (filter[1]!.toLowerCase() === 'pid' ? filter[2] === pid : isMine(filter[2]!))) return true;
      }
      // `-Name:node` and `-Id:123` are one word.
      return words.slice(i + 1).some((a) => a.toLowerCase() === `-id:${pid}`) || words.slice(i + 1).some((a) => { const m = /^-(?:n|name|processname):(.+)$/i.exec(a); return !!m && isMine(m[1]!); });
    });
  };
  if (!statements(command).some(hit)) return undefined;
  return `Blocked by Reins: this command would stop Reins itself (it runs as ${program}, process ${pid}), so this chat would end. Name the exact process instead: find the process id of the one you mean and stop only that one.`;
}

/** Runs a Node script with this process's runtime. Inside the desktop app `execPath` is the app, so ELECTRON_RUN_AS_NODE makes it Node. */
export function spawnNode(args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, args, { cwd: o.cwd, shell: false, windowsHide: true, stdio: 'pipe', env: { ...o.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) } });
}
