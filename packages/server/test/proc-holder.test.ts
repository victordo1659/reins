// M9 T7: a workflow command runs under a detached holder, so a hard kill of the server leaves no process behind. Plain processes, no boot.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { alive as aliveHelper, until } from './helpers.js';
import { loopTmp } from './loop-harness.js';

const spawned = vi.hoisted(() => [] as Array<{ command: string; args: string[]; opts: { detached?: boolean; stdio?: unknown[] } }>);
vi.mock('node:child_process', async (orig) => {
  const m = await orig<typeof import('node:child_process')>();
  return {
    ...m,
    spawn: ((command: string, ...rest: unknown[]) => {
      const args = rest.find(Array.isArray) as string[] | undefined;
      const opts = rest.find((r) => r && typeof r === 'object' && !Array.isArray(r)) as { detached?: boolean; stdio?: unknown[] } | undefined;
      spawned.push({ command, args: args ?? [], opts: opts ?? {} });
      return (m.spawn as (...a: unknown[]) => unknown)(command, ...rest);
    }) as typeof m.spawn,
  };
});

const { runCommand } = await import('../src/commands.js');
const { HOLDER, MSYS_GRACE_MS, spawnHeld, stopHeld } = await import('../src/proc.js');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A folder with child.mjs: it writes its pid to the file named in argv[2], then stays alive. */
function fixture() {
  const dir = loopTmp('proc-holder-');
  dirs.push(dir);
  const child = path.join(dir, 'child.mjs');
  fs.writeFileSync(child, 'import fs from "node:fs"; fs.writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);');
  const pidFile = path.join(dir, 'pid.txt');
  const cmd = `"${process.execPath}" "${child}" "${pidFile}"`;
  const pid = () => Number(fs.readFileSync(pidFile, 'utf8'));
  const waitPid = async () => { await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0, 20_000); return pid(); };
  return { dir, cmd, waitPid };
}
const alive = aliveHelper;

/** A server stand-in: it starts the holder exactly as runCommand does, then is killed hard. */
async function hardKill(cmd: string, waitPid: () => Promise<number>) {
  const script = `const { spawn } = require('child_process'); const c = spawn(process.execPath, ['-e', ${JSON.stringify(HOLDER)}, '--', ${JSON.stringify(cmd)}], { detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }); c.stdin.on('error', () => {}); setInterval(() => {}, 1000);`;
  const fake = spawn(process.execPath, ['-e', script], { stdio: 'ignore', windowsHide: true });
  const pid = await waitPid();
  expect(alive(pid)).toBe(true);
  fake.kill('SIGKILL');
  await until(() => !alive(pid), 10_000);
}

describe('the holder', () => {
  it('ends the command when the server is killed hard', async () => {
    const f = fixture();
    await hardKill(f.cmd, f.waitPid);
  }, 30_000);

  it('ends it when the shell is a parent of the command', async () => {
    const f = fixture();
    await hardKill(`${f.cmd} && echo next`, f.waitPid);
  }, 30_000);

  it('runCommand starts the holder: node -e, detached, stdin a pipe', async () => {
    spawned.length = 0;
    await runCommand('echo hi', { cwd: process.cwd() });
    const s = spawned.find((x) => x.command === process.execPath);
    expect(s).toBeDefined();
    expect(s!.args[0]).toBe('-e');
    expect(s!.opts.detached).toBe(true);
    expect(s!.opts.stdio?.[0]).toBe('pipe');
  });

  it('a timeout ends the command', async () => {
    const f = fixture();
    const p = runCommand(f.cmd, { cwd: f.dir, timeoutMs: 6000 });
    const pid = await f.waitPid();
    expect((await p).stdout).toContain('timed out');
    await until(() => !alive(pid), 10_000);
  }, 30_000);

  it('an abort ends the command', async () => {
    const f = fixture();
    const ac = new AbortController();
    const p = runCommand(f.cmd, { cwd: f.dir, signal: ac.signal });
    const pid = await f.waitPid();
    ac.abort();
    await p;
    await until(() => !alive(pid), 10_000);
  }, 30_000);

  // The CI race (M9): an abort that lands while the holder is still starting its shell. Killing the holder's tree from the server missed
  // the shell, which then held the output pipe open, so runCommand (and a server stop) waited for ever. Seen locally 1 in 39 at 10 ms.
  it('an abort right after the start always ends the call, at any moment', async () => {
    for (const delay of [0, 2, 5, 10, 10, 15, 20, 30, 50, 80]) {
      const ac = new AbortController();
      const p = runCommand('node -e "setTimeout(()=>{},60000)"', { cwd: process.cwd(), signal: ac.signal });
      setTimeout(() => ac.abort(), delay);
      const r = await Promise.race([p.then(() => 'ended'), new Promise((res) => setTimeout(() => res('hung'), 8000))]);
      expect(r, `abort after ${delay} ms`).toBe('ended');
    }
  }, 120_000);

  it('a command that starts with a dash reaches the shell, not node', async () => {
    const r = await runCommand('--version', { cwd: process.cwd() });
    expect(r.exitCode).not.toBe(0);
    expect(r.stdout).not.toContain(process.version);
  });
  it('spawnHeld: the command reads stdin and writes stdout through the holder', async () => {
    const dir = loopTmp('held-io-');
    dirs.push(dir);
    const echo = path.join(dir, 'echo.mjs');
    fs.writeFileSync(echo, 'process.stdin.setEncoding("utf8"); let s = ""; process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => console.log("got:" + s));');
    const h = spawnHeld(`"${process.execPath}" "${echo}"`, { cwd: dir, env: process.env });
    let out = '';
    h.child.stdout.on('data', (d) => (out += d));
    h.child.stdin.end('hello');
    await new Promise((r) => h.child.on('close', r));
    expect(out.trim()).toBe('got:hello');
  }, 30_000);

  // Blender shows its console again when a render ends: with a hidden window an empty PowerShell window then stood on the screen.
  it.runIf(process.platform === 'win32')('spawnHeld noWindow: the command has no window a program could show, and its streams and exit code arrive whole', async () => {
    const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow();'; "window=$([W.U]::GetConsoleWindow())"; [Console]::In.ReadToEnd(); 'x' * 300000; [Console]::Error.WriteLine('err'); exit 7`;
    const h = spawnHeld({ file: ps, args: ['-NoProfile', '-NonInteractive', '-Command', script], noWindow: true }, { cwd: process.cwd(), env: process.env });
    let out = '', err = '';
    h.child.stdout.on('data', (d) => (out += d));
    h.child.stderr.on('data', (d) => (err += d));
    h.child.stdin.end('hello');
    const code = await new Promise((r) => h.child.on('close', r));
    expect([code, err.trim(), /window=0\b/.test(out), out.includes('hello'), out.split('x').length > 300_000]).toEqual([7, 'err', true, true, true]);
  }, 60_000);

  it('spawnHeld noWindow: a program left running that prints on does not hold the command', async () => {
    const dir = loopTmp('held-chatty-');
    dirs.push(dir);
    const chatty = path.join(dir, 'chatty.mjs');
    fs.writeFileSync(chatty, 'process.stdout.on("error", () => process.exit()); setInterval(() => console.log("tick"), 50); setTimeout(() => process.exit(), 15000);');
    const main = path.join(dir, 'main.mjs');
    fs.writeFileSync(main, 'import { spawn } from "node:child_process"; spawn(process.execPath, [process.argv[2]], { stdio: "inherit", detached: true }).unref(); setTimeout(() => process.exit(3), 500);');
    const h = spawnHeld({ file: process.execPath, args: [main, chatty], noWindow: true }, { cwd: dir, env: process.env });
    h.child.stdout.resume();
    const started = Date.now();
    expect(await new Promise((r) => h.child.on('exit', r))).toBe(3);
    expect(Date.now() - started).toBeLessThan(8000);
    h.child.stdout.destroy();
    h.child.stderr.destroy();
    await new Promise((r) => setTimeout(r, 500));   // it stops at its next line, so its folder can go
  }, 30_000);

  // The life link is fd 3, not stdin: stdin belongs to the command (the MCP pipes). Closing the link ends the tree, grandchild too.
  it('spawnHeld: the life link closed ends the command and its grandchild', async () => {
    const dir = loopTmp('held-link-');
    dirs.push(dir);
    const pidFile = path.join(dir, 'pid.txt');
    const grand = path.join(dir, 'grand.mjs');
    fs.writeFileSync(grand, 'import fs from "node:fs"; fs.writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);');
    const mid = path.join(dir, 'mid.mjs');
    fs.writeFileSync(mid, 'import { spawn } from "node:child_process"; spawn(process.execPath, [process.argv[2], process.argv[3]], { stdio: "ignore" }); setInterval(() => {}, 1000);');
    const h = spawnHeld(`"${process.execPath}" "${mid}" "${grand}" "${pidFile}"`, { cwd: dir, env: process.env });
    await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').length > 0, 20_000);
    const gpid = Number(fs.readFileSync(pidFile, 'utf8'));
    expect(alive(gpid)).toBe(true);
    expect(alive(h.child.pid!)).toBe(true);
    h.link.destroy();
    await until(() => !alive(gpid) && !alive(h.child.pid!), 10_000);
  }, 40_000);

  // W33 K1a: the { file, args } form runs with no shell, stdin passed through, and the same hard-kill rule.
  it('spawnHeld { file, args }: no shell, the args arrive whole, and stdin is the command\'s', async () => {
    const dir = loopTmp('held-file-');
    dirs.push(dir);
    const echo = path.join(dir, 'echo.mjs');
    fs.writeFileSync(echo, 'process.stdin.setEncoding("utf8"); let s = ""; process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => console.log(JSON.stringify([process.argv[2], s])));');
    const tricky = 'a b & echo "x" %PATH%';   // a shell would split or expand this
    const h = spawnHeld({ file: process.execPath, args: [echo, tricky] }, { cwd: dir, env: process.env });
    let out = '';
    h.child.stdout.on('data', (d) => (out += d));
    h.child.stdin.end('hello');
    await new Promise((r) => h.child.on('close', r));
    expect(JSON.parse(out.trim())).toEqual([tricky, 'hello']);
  }, 30_000);

  it('spawnHeld { file, args }: a hard kill of the parent ends the grandchild', async () => {
    const f = fixture();
    const spec = JSON.stringify({ file: process.execPath, args: [path.join(f.dir, 'child.mjs'), path.join(f.dir, 'pid.txt')] });
    const script = `const { spawn } = require('child_process'); const c = spawn(process.execPath, ['-e', ${JSON.stringify(HOLDER)}, '--', '', ${JSON.stringify(spec)}], { detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }); c.stdin.on('error', () => {}); setInterval(() => {}, 1000);`;
    const fake = spawn(process.execPath, ['-e', script], { stdio: 'ignore', windowsHide: true });
    const pid = await f.waitPid();
    expect(alive(pid)).toBe(true);
    fake.kill('SIGKILL');
    await until(() => !alive(pid), 10_000);
  }, 30_000);

  it('stopHeld ends the command and its tree, and its cancel stops the late kill', async () => {
    const f = fixture();
    const h = spawnHeld(f.cmd, { cwd: f.dir, env: process.env });
    const pid = await f.waitPid();
    const cancel = stopHeld(h);
    await until(() => !alive(pid), 10_000);
    cancel();
  }, 30_000);

  it('a command path holding a space runs', async () => {
    const dir = loopTmp('held space ');
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'a b.mjs'), 'console.log("spaced");');
    const r = await runCommand(`"${process.execPath}" "${path.join(dir, 'a b.mjs')}"`, { cwd: dir });
    expect(r.stdout.trim()).toBe('spaced');
  });
});

describe('the holder of a Git Bash command', () => {
  // A fake bash whose search always takes its whole time limit and finds one more process: the worst case.
  it('looks before it kills, and is done before its grace ends', () => {
    let now = 0;
    const seen: string[] = [];
    let end = () => {};
    const fakes: Record<string, unknown> = {
      child_process: {
        spawn: () => ({ pid: 77, on: () => {} }),
        spawnSync: (file: string, args: string[], o: { timeout?: number }) => {
          if (file !== 'bash') { seen.push(`kill ${args.filter((a) => /^\d+$/.test(a)).join(' ')}`); return {}; }
          seen.push('find');
          now += o.timeout!;
          return { stdout: '88\n' };
        },
      },
      net: { Socket: class { on(e: string, f: () => void) { if (e === 'end') end = f; return this; } resume() {} } },
      path,
      crypto: { randomUUID: () => 'mark' },
    };
    const proc = { env: {}, versions: {}, platform: 'win32', argv: ['node', '', JSON.stringify({ file: 'bash', args: [], msys: true })], exit: () => {} };
    new Function('require', 'process', 'console', 'Date', HOLDER)((m: string) => fakes[m], proc, console, { now: () => now });
    end();
    expect(seen.slice(0, 2)).toEqual(['find', 'kill 77 88']);
    expect(now).toBeLessThan(MSYS_GRACE_MS);
  });
});