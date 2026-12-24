import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyLogin, loginPlan, type LoginDeps } from '../src/mods/park/login.js';

const win = { node: 'C:\\Program Files\\nodejs\\node.exe', cli: 'C:\\Users\\a b\\reins\\dist\\cli.js', dir: 'C:\\Users\\a b\\.reins', home: 'C:\\Users\\a b' };
const mac = { node: '/usr/local/bin/node', cli: '/opt/reins/dist/cli.js', dir: '/Users/a/.reins', home: '/Users/a' };
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

describe('loginPlan', () => {
  it('win32: a vbs that starts serve hidden, and a Run value pointing at it', () => {
    const p = loginPlan('win32', win);
    const vbs = 'C:\\Users\\a b\\.reins\\start-reins.vbs';
    expect(p).toEqual({
      files: [{ path: vbs, text: expect.stringContaining('sh.Run("""C:\\Program Files\\nodejs\\node.exe"" ""C:\\Users\\a b\\reins\\dist\\cli.js"" serve", 0, True)') }],
      on: [{ cmd: 'reg', args: ['add', RUN, '/v', 'Reins', '/t', 'REG_SZ', '/d', `wscript.exe "${vbs}"`, '/f'] }],
      off: { run: [{ cmd: 'reg', args: ['delete', RUN, '/v', 'Reins', '/f'] }], remove: [vbs] },
    });
  });
  it('darwin: a launch agent with RunAtLoad', () => {
    const p = loginPlan('darwin', mac);
    expect(p).toMatchObject({ on: [], off: { run: [], remove: ['/Users/a/Library/LaunchAgents/ai.reins.serve.plist'] } });
    const f = (p as { files: { path: string; text: string }[] }).files[0]!;
    expect(f.path).toBe('/Users/a/Library/LaunchAgents/ai.reins.serve.plist');
    expect(f.text).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(f.text).toContain('<string>/usr/local/bin/node</string>\n    <string>/opt/reins/dist/cli.js</string>\n    <string>serve</string>');
  });
  it('linux: nothing, and it says so', () => {
    expect(loginPlan('linux', mac)).toEqual({ unsupported: 'Starting Reins at login is not supported on linux yet.' });
  });
  it('refuses a quote in a path', () => {
    expect(loginPlan('win32', { ...win, node: 'C:\\no"de.exe' })).toEqual({ error: 'The node path has a quote in it, so Reins will not write it into a start file.' });
    expect(loginPlan('darwin', { ...mac, cli: '/a"b/cli.js' })).toHaveProperty('error');
  });
});

function fake(platform: string, base: typeof win | typeof mac): { deps: LoginDeps; files: Map<string, string>; reg: Set<string> } {
  const files = new Map<string, string>();
  const reg = new Set<string>();
  const deps: LoginDeps = {
    platform, ...base,
    fs: { mkdir: () => undefined, write: (p, t) => void files.set(p, t), rm: (p) => void files.delete(p) },
    run: (_cmd, args) => { if (args[0] === 'add') reg.add('Reins'); else reg.delete('Reins'); return { status: 0 }; },
  };
  return { deps, files, reg };
}

describe('applyLogin', () => {
  it('off after on leaves nothing behind (win32)', () => {
    const { deps, files, reg } = fake('win32', win);
    expect(applyLogin(true, deps)).toEqual({ ok: true });
    expect(files.size).toBe(1);
    expect(reg.size).toBe(1);
    expect(applyLogin(false, deps)).toEqual({ ok: true });
    expect(files.size).toBe(0);
    expect(reg.size).toBe(0);
  });
  it('off after on leaves nothing behind (darwin)', () => {
    const { deps, files } = fake('darwin', mac);
    applyLogin(true, deps);
    expect(files.size).toBe(1);
    applyLogin(false, deps);
    expect(files.size).toBe(0);
  });
  it('says so on linux and on a refused path, and writes nothing', () => {
    const l = fake('linux', mac);
    expect(applyLogin(true, l.deps)).toEqual({ ok: false, note: 'Starting Reins at login is not supported on linux yet.' });
    const w = fake('win32', { ...win, cli: 'C:\\x"y.js' });
    expect(applyLogin(true, w.deps).ok).toBe(false);
    expect(w.files.size).toBe(0);
  });
  it('reports a failed reg add, and ignores a failed reg delete', () => {
    const { deps } = fake('win32', win);
    expect(applyLogin(true, { ...deps, run: () => ({ status: 1, error: 'denied' }) })).toEqual({ ok: false, note: 'Reins could not set the login item: denied' });
    expect(applyLogin(false, { ...deps, run: () => ({ status: 1 }) })).toEqual({ ok: true });
  });
});

// The real script in Windows' own script host, hidden, with a small stand-in for the server. The registry is not touched.
describe.skipIf(process.platform !== 'win32')('the start script starts Reins again (W61)', () => {
  /** `ends`: what each start does. A number is its exit code; 'kill' ends it by force; 'off' removes the script (the setting turned off), then ends by force. */
  let said = '';
  async function starts(ends: (number | 'kill' | 'off')[]): Promise<number> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins login '));
    try {
      const cli = path.join(dir, 'cli.mjs');
      const log = path.join(dir, 'log');
      const plan = loginPlan('win32', { node: process.execPath, cli, dir, home: dir }) as { files: { path: string; text: string }[] };
      const vbs = plan.files[0]!;
      fs.writeFileSync(vbs.path, vbs.text.replace(/Sleep \d+/, 'Sleep 50'));
      fs.writeFileSync(cli, `import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(log)}, 'x');
const end = ${JSON.stringify(ends)}[fs.readFileSync(${JSON.stringify(log)}, 'utf8').length - 1] ?? 0;
if (end === 'off') fs.rmSync(${JSON.stringify(vbs.path)});
if (typeof end === 'number') process.exit(end);
process.kill(process.pid, 'SIGKILL');
`);
      await new Promise<void>((resolve, reject) => spawn('cscript.exe', ['//nologo', vbs.path], { stdio: 'ignore', windowsHide: true }).on('error', reject).on('close', () => resolve()));
      said = fs.existsSync(path.join(dir, 'server.log')) ? fs.readFileSync(path.join(dir, 'server.log'), 'utf8') : '';
      return fs.readFileSync(log, 'utf8').length;
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  }
  it('after a kill and after an error, until it is stopped on purpose', async () => {
    expect(await starts(['kill', 1, 0])).toBe(3);
  }, 30_000);
  it('not once the setting is off', async () => {
    expect(await starts(['off', 0])).toBe(1);
  }, 30_000);
  it('writes each death with its exit code, a hard crash of Windows too, and no clean stop (W64)', async () => {
    expect(await starts([7, 0xC0000409, 0])).toBe(3);
    expect(said.trim().split('\r\n')).toEqual([expect.stringMatching(/ended with exit code 7 \(0x7\)$/), expect.stringMatching(/\(0xC0000409\)$/)]);
  }, 30_000);
  it('not without end when it dies at once each time', async () => {
    expect(await starts(Array(20).fill(1))).toBe(5);
  }, 30_000);
});
