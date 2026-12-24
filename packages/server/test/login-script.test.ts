// The start-at-login script under a path with letters outside English. The real script hosts run it from a temp folder, with no window; the registry is not touched.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyLogin, loginPlan } from '../src/mods/park/login.js';

describe.skipIf(process.platform !== 'win32')('the start script finds a path with any letters', () => {
  async function started(host: string, name: string): Promise<boolean> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-login-'));
    try {
      const dir = path.join(root, name);
      const cli = path.join(dir, 'cli.mjs');
      const mark = path.join(dir, 'mark');
      let vbs = '';
      const done = applyLogin(true, {
        platform: 'win32', node: process.execPath, cli, dir, home: root,
        // the same write as server.ts
        fs: { mkdir: (d) => fs.mkdirSync(d, { recursive: true }), write: (f, t) => { vbs = f; fs.writeFileSync(f, t); }, rm: () => undefined },
        run: () => ({ status: 0 }),
      });
      expect(done).toEqual({ ok: true });
      fs.writeFileSync(cli, `import fs from 'node:fs'; fs.writeFileSync(new URL('./mark', import.meta.url), process.argv[2]);`);
      await new Promise<void>((resolve, reject) => spawn(host, ['//nologo', '//B', vbs], { stdio: 'ignore', windowsHide: true }).on('error', reject).on('close', () => resolve()));
      return fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === 'serve';
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
  }
  for (const host of ['cscript.exe', 'wscript.exe']) {
    for (const name of ['Dat Tran', 'Đạt Trần', 'Jürgen Müller', '山田太郎', 'a😀 b']) {
      it(`${host}: ${name}`, async () => { expect(await started(host, name)).toBe(true); }, 30_000);
    }
  }
});

describe('the login item', () => {
  const paths = { node: '/n"ode', cli: '/cli.js', dir: '/d', home: '/h' };
  const deps = (platform: string) => ({ ...paths, platform, fs: { mkdir() {}, write() {}, rm() {} }, run: () => ({ status: 0 }) });
  it('an English path reads as before in the script', () => {
    const p = loginPlan('win32', { ...paths, node: 'C:\\node.exe', cli: 'C:\\cli.js' }) as { files: { text: string }[] };
    expect(p.files[0]!.text).toContain('sh.Run("""C:\\node.exe"" ""C:\\cli.js"" serve", 0, True)');
  });
  it('off is fine where on was never possible: there is nothing to take away', () => {
    for (const platform of ['linux', 'win32']) {
      expect(applyLogin(true, deps(platform)).ok, platform).toBe(false);
      expect(applyLogin(false, deps(platform)), platform).toEqual({ ok: true });
    }
  });
});
