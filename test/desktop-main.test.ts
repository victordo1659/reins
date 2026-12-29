// desktop/main.mjs run for real, in a child process, with a fake electron and a fake server (test/desktop-fake). No window opens.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fake = path.join(root, 'test', 'desktop-fake');
let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-desktop-'));
  const put = (from: string, to: string) => { const f = path.join(dir, to); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); };
  for (const f of ['main.mjs', 'tray.mjs', 'update.mjs']) put(path.join(process.env.DESKTOP_DIR ?? path.join(root, 'desktop'), f), f);
  put(path.join(fake, 'electron.mjs'), 'node_modules/electron/index.mjs');
  fs.writeFileSync(path.join(dir, 'node_modules/electron/package.json'), '{"name":"electron","type":"module","exports":"./index.mjs"}');
  put(path.join(fake, 'server.mjs'), 'stage/server/dist/cli.js');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(scenario: string): any {
  const home = fs.mkdtempSync(path.join(dir, 'home-'));
  const r = spawnSync(process.execPath, [path.join(fake, 'run.mjs'), dir, scenario], { encoding: 'utf8', windowsHide: true, timeout: 30_000, env: { ...process.env, REINS_HOME: home, REINS_NO_UPDATE_CHECK: '1' } });
  const line = r.stdout.trim().split('\n').at(-1);
  // The runner ends itself by a kill, so its answer counts, not its exit code.
  if (!line?.startsWith('{')) throw new Error(`${scenario}: ${r.stderr || r.error?.message || 'no answer'}`);
  return JSON.parse(line);
}

describe('sleep and wake', () => {
  it('takes back the park the sleep made', () => expect(run('wake')).toEqual({ asleep: true, awake: true }));
  it("leaves the person's own park alone", () => expect(run('wakeOwnPark')).toEqual({ parked: true }));
});

describe('the server under the window', () => {
  it('starts again, with its window shown, when the Reins it was opened on has ended', () => {
    expect(run('attachedGone')).toEqual({ before: 0, relaunches: 1, hidden: false, exits: [0] });
  });
  it('says why when Reins could not start', () => {
    expect(run('throws')).toEqual({ boxes: ['Reins could not start: the database is broken'], exits: [1] });
    expect(run('refuses')).toEqual({ boxes: ['Reins could not start: Reins seems to be running but does not answer.'], exits: [1] });
  });
  it("the menu's Exit and Cmd+Q wait for the clean stop", () => expect(run('appQuit')).toEqual({ early: 0, stopped: true, exits: [0] }));
  it('a start while it is closing brings it back after the stop', () => expect(run('startedWhileClosing')).toEqual({ stopped: true, relaunches: 1 }));
});

// Electron has no login item on Linux, so none is set there.
const item = (v: boolean) => (process.platform === 'linux' ? undefined : v);
describe('start at login', () => {
  it('off stays off when it was on before the first desktop start', () => expect(run('loginOffStays')).toEqual({ saved: false, item: item(false) }));
  it('is not turned on by a first start that nobody asked for', () => expect(run('loginNotAsked')).toEqual({ saved: false, item: item(false) }));
  it('off holds after Quit, and after leaving the window', () => {
    expect(run('loginOffThenQuit')).toEqual({ item: item(false) });
    expect(run('loginOffThenBlur')).toEqual({ item: item(false) });
  });
  it('stays on when the server does not answer', () => expect(run('loginKeptWhenServerGone')).toEqual({ item: item(true) }));
});

describe('links', () => {
  it('opens web and mail links outside, and nothing else', () => expect(run('links')).toEqual({ outside: ['https://example.com/', 'mailto:a@example.com'] }));
});
