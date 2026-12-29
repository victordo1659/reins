// W66 hunt fixes: a command may not end the server it runs in, a guard holds with a `workdir`, and a background log stops growing.
// No command here ever runs: every question is answered with a no.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackground, type BgItem } from '../src/background.js';
import { stopsReins } from '../src/proc.js';
import { rig, toolResults, type Rig } from './loop-harness.js';

const SHELL = process.platform === 'win32' ? 'PowerShell' : 'Bash';
const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'w66-loop-'));
  dirs.push(d);
  return d;
};

/** One shell call, its question (if any) answered with a no: what the model was told, and whether the person was asked. */
async function one(args: Record<string, unknown>, guards: string[] = [], cwd = tmp()) {
  let asked = 0;
  const r = await rig('openai-chat', { host: { onApprove: async () => { asked++; return { behavior: 'deny', message: 'no' }; } } });
  rigs.push(r);
  r.push({ toolCalls: [{ id: 'a', name: SHELL, args: JSON.stringify(args) }] }, { text: 'done' });
  await (await r.open({ cwd, policy: () => ({ mode: 'write', guards, allowShell: true }) })).turn('go');
  return { said: String(toolResults(r.fake.requests.at(-1)!.body)[0]!.content), asked };
}

describe('a command that would end Reins itself', () => {
  const me = { pid: 4321, exec: 'C:\\Program Files\\nodejs\\node.exe' };

  it.each([
    'Stop-Process -Id 4321 -Force',
    'Stop-Process 4321',
    'spps -Id 12,4321',
    'kill 4321',
    'kill -9 4321',
    'taskkill /PID 4321 /F',
    'taskkill //F //PID 4321',
    'Stop-Process -Name node',
    'Stop-Process -Name:node -Force',
    'Stop-Process -ProcessName chrome, node',
    'Stop-Process -Name no*',
    'taskkill /IM node.exe /F',
    'taskkill /F /IM "Reins.exe"',
    'taskkill /FI "IMAGENAME eq node.exe"',
    'Get-Process node | Stop-Process',
    'Get-Process -Name node,chrome | Where-Object { $_.CPU -gt 5 } | Stop-Process -Force',
    'gps node | % { $_.Kill() }',
    'Get-Process -Id 4321 | Stop-Process',
    'Stop-Process -Id (Get-Process node).Id',
    '(Get-Process node).Kill()',
    'pkill node',
    'killall -9 node',
    'kill $(pgrep node)',
    'cd app; cmd /c "taskkill /im node.exe /f"',
    'powershell -NoProfile -Command "Stop-Process -Name node"',
    'docker ps -q; Stop-Process -Name node',
    'docker ps -q | ForEach-Object { taskkill /IM node.exe }',
  ])('refuses: %s', (command) => {
    expect(stopsReins(command, me)).toContain('would stop Reins itself');
  });

  it.each([
    'Stop-Process -Id 999',
    'Stop-Process -Name chrome -Force',
    'taskkill /IM chrome.exe /F',
    'taskkill /PID 999 /T',
    'kill 999',
    'Get-Process node',
    'Get-Process node; Stop-Process -Id 999',
    'Get-Process chrome | Stop-Process; node server.js',
    'Get-Process -Id 4321 | Select-Object Name',
    'node build.js 4321',
    'git commit -m "taskkill /IM node.exe is refused"',
    'echo 4321',
    'docker kill web',
    'docker ps --filter name=node -q | xargs docker kill',
    'docker compose -f node.yml ps node; docker compose kill node',
    'podman ps --filter name=node -q | xargs podman kill',
    'docker-compose kill node',
  ])('lets through: %s', (command) => {
    expect(stopsReins(command, me)).toBeUndefined();
  });

  it('knows the desktop app by its name', () => {
    expect(stopsReins('Stop-Process -Name Reins', { pid: 1, exec: '/opt/Reins/reins' })).toBeDefined();
    expect(stopsReins('Stop-Process -Name node', { pid: 1, exec: 'C:\\x\\Reins.exe' })).toBeUndefined();
  });

  it('is refused before anyone is asked, with this server\'s own pid', async () => {
    const got = await one({ command: `Stop-Process -Id ${process.pid} -Force` });
    expect(got.said).toContain('would stop Reins itself');
    expect(got.asked).toBe(0);
  });
});

describe('a guard and the shell workdir', () => {
  it('holds for a file named from inside the guarded folder', async () => {
    const cwd = tmp();
    fs.mkdirSync(path.join(cwd, 'migrations'));
    fs.writeFileSync(path.join(cwd, 'migrations', '1.sql'), 'x');
    const got = await one({ command: 'Remove-Item 1.sql', workdir: 'migrations' }, ['migrations/**'], cwd);
    expect(got.said).toContain('is guarded (migrations/**)');
    expect(got.asked).toBe(0);
  });
});

describe('a background log', () => {
  it('stops growing at its limit, says so once, and the end and exit code still come', async () => {
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdout, stderr: new PassThrough() });
    const pipe = () => ({ dec: { write: (b: Buffer) => b.toString(), end: () => '' }, red: { push: (t: string) => t, end: () => '' } });
    const ended: BgItem[] = [];
    const bg = createBackground({ log: () => {}, onEnd: (i) => ended.push(i), logMax: 1000 });
    const dir = tmp();
    const { id, log } = bg.forChat('s').start({ kind: 'shell', name: 'n', cwd: dir, outDir: dir, held: { child, link: { destroy() {} }, pipes: [pipe(), pipe()], initial: '' } } as never);
    for (let i = 0; i < 50; i++) stdout.write(`${'a'.repeat(99)}\n`);
    stdout.write('the last line\n');
    await new Promise((ok) => setImmediate(ok));
    child.emit('exit', 3);
    child.emit('close');
    const text = fs.readFileSync(log, 'utf8');
    expect(text.length).toBeLessThan(1200);
    expect(text.match(/no more output is written here/g)).toHaveLength(1);
    expect(text).not.toContain('the last line');
    expect(bg.tail(id, 100)).toContain('the last line');
    expect(ended).toMatchObject([{ exit: 3, lastLine: 'the last line' }]);
  });
});
