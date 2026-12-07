// W33 J2: `reins ask` keeps watching while background items live and prints each wake turn's answer; Ctrl-C stops the items and leaves. In-process through main, with the fake provider.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { shellToolName } from '../src/loop/tools.js';
import { openStore } from '../src/store.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { until } from './helpers.js';
import { tmpDir } from './http-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupAll();
});
vi.setConfig({ testTimeout: 60_000 });

const win = process.platform === 'win32';
/** A background command that lives `secs` seconds, then prints and exits. */
function startOf(cwd: string, secs: number) {
  const file = path.join(cwd, 'bg.mjs');
  fs.writeFileSync(file, `console.log('bg-finished'); setTimeout(() => process.exit(0), ${secs * 1000});`);
  return { name: shellToolName(process.platform), input: { command: `${win ? '& ' : ''}'${process.execPath}' '${file}'`, background: true } };
}

describe('reins ask and a background job', () => {
  it('prints the first answer, then the wake answer, then ends', async () => {
    const cwd = tmpDir();
    const f = await fakeHome([{ tools: [startOf(cwd, 2)], text: 'FIRST-ANSWER' }, { text: 'WAKE-ANSWER' }], { cwd });
    const stdout = new PassThrough();
    let out = '';
    stdout.on('data', (d) => (out += d));
    const code = await main(['ask', '--auto', '--no-review', 'start it'], { stdout, stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env });
    expect(code).toBe(0);
    const first = out.indexOf('FIRST-ANSWER');
    const waiting = out.indexOf('Waiting for 1 background job(s). Press Ctrl-C to stop them and exit.');
    const wake = out.indexOf('WAKE-ANSWER');
    expect(first).toBeGreaterThan(-1);
    expect(waiting).toBeGreaterThan(first);
    expect(wake).toBeGreaterThan(waiting);
    expect(out.split('Waiting for').length).toBe(2);   // said once
    expect(f.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toHaveLength(3);
  });

  it('Ctrl-C while an item lives stops it, sends no wake and exits 130', async () => {
    const cwd = tmpDir();
    const f = await fakeHome([{ tools: [startOf(cwd, 300)], text: 'FIRST-ANSWER' }, { text: 'WAKE-ANSWER' }], { cwd });
    const stdout = new PassThrough();
    let out = '';
    stdout.on('data', (d) => (out += d));
    let press: () => void = () => {};
    const run = main(['ask', '--auto', '--no-review', 'start it'], { stdout, stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env, onInterrupt: (h: () => void) => { press = h; return () => {}; } } as never);
    await until(() => out.includes('Waiting for 1 background job(s)'), 30_000);
    press();
    expect(await run).toBe(130);
    expect(out).not.toContain('WAKE-ANSWER');
    const store = openStore(path.join(f.dir, 'reins.db'));
    try {
      const rows = store.listSessions().flatMap((s) => store.readLog(s.id));
      expect(rows.filter((r) => r.type === 'bg_ended')).toHaveLength(1);
    } finally { store.close(); }
    expect(f.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toHaveLength(2);
  });
});
