import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { afterMain, autoPark, loginItem, onBeforeQuit, onClose, opensWindow, parkByHand, parkNow, quitWords, readBackground, readTray, sameOrigin, showAtStart, stopHold, trayMenu, trayTip } from '../desktop/tray.mjs';

const pkg = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'));
const url = 'http://127.0.0.1:4310/#token=abc123';
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

describe('readTray', () => {
  it('reads true and false from the setting', async () => {
    expect(await readTray(url, answer({ 'desktop.tray': true }))).toBe(true);
    expect(await readTray(url, answer({ 'desktop.tray': false }))).toBe(false);
  });
  it('reads a failure, a refusal or odd text as the default, on', async () => {
    expect(await readTray(url, vi.fn(async () => { throw new Error('down'); }))).toBe(true);
    expect(await readTray(url, answer({}, false))).toBe(true);
    expect(await readTray(url, answer({}))).toBe(true);
    expect(await readTray('not a url', answer({ 'desktop.tray': false }))).toBe(true);
  });
  it('sends the token in a header, not in the address', async () => {
    const f = answer({ 'desktop.tray': true });
    await readTray(url, f);
    const [asked, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(asked).toBe('http://127.0.0.1:4310/api/restore/settings');
    expect(asked).not.toContain('abc123');
    expect(init.headers.authorization).toBe('Bearer abc123');
  });
});

describe('background in the tray', () => {
  const on = { open: () => undefined, quit: () => undefined, stopComputer: () => undefined, park: () => undefined };
  const labels = (count: number, holds: string[]) => trayMenu(count, holds, on).map((i) => i.label);
  it('shows Open, Park and Quit alone when nothing runs', () => {
    expect(labels(0, [])).toEqual(['Open', 'Park', 'Quit']);
    expect(trayTip(0, [])).toBe('Reins');
    expect(quitWords(0)).toBe('');
  });
  it('shows a disabled count and a tooltip for 2 jobs', () => {
    expect(labels(2, [])).toEqual(['Open', '2 in background', 'Park', 'Quit']);
    expect(trayMenu(2, [], on)[1]!.enabled).toBe(false);
    expect(trayTip(2, [])).toBe('Reins · 2 in background');
    expect(quitWords(2)).toBe('2 background jobs are running. Quit stops them.');
  });
  it('shows the stop item and tooltip while the computer is held, and the item calls stop', () => {
    const stopComputer = vi.fn();
    const menu = trayMenu(0, ['computer'], { ...on, stopComputer });
    expect(menu.map((i) => i.label)).toEqual(['Open', 'Stop computer control', 'Park', 'Quit']);
    menu[1]!.click!();
    expect(stopComputer).toHaveBeenCalled();
    expect(trayTip(0, ['computer'])).toBe('Reins is controlling your computer');
  });
  it('reads the count and the holds, and a failure as nothing', async () => {
    const f = answer({ bg: 2, holds: [{ name: 'computer' }] });
    expect(await readBackground(url, f)).toEqual({ count: 2, holds: ['computer'] });
    const [asked, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(asked).toBe('http://127.0.0.1:4310/api/background/count');
    expect(init.headers.authorization).toBe('Bearer abc123');
    const none = { count: 0, holds: [] };
    expect(await readBackground(url, vi.fn(async () => { throw new Error('down'); }))).toEqual(none);
    expect(await readBackground(url, answer({}, false))).toEqual(none);
    expect(await readBackground('not a url', answer({ bg: 3 }))).toEqual(none);
  });
  it('stopHold posts to the hold stop route', async () => {
    const f = vi.fn(async () => ({ ok: true }));
    await stopHold(url, 'computer', f);
    const [asked, init] = f.mock.calls[0] as unknown as [string, { method: string }];
    expect(asked).toBe('http://127.0.0.1:4310/api/holds/computer/stop');
    expect(init.method).toBe('POST');
  });
});

describe('park', () => {
  const on = { open: () => undefined, quit: () => undefined, stopComputer: () => undefined };
  it('the tray menu has a Park item that calls the park action', () => {
    const park = vi.fn();
    const menu = trayMenu(0, [], { ...on, park });
    const item = menu.find((i) => i.label === 'Park');
    expect(item).toBeDefined();
    item!.click!();
    expect(park).toHaveBeenCalledTimes(1);
  });
  it('parkNow on an event posts {auto:true} to /api/park with the token in a header', () => {
    const f = vi.fn(async () => ({ ok: true }));
    expect(parkNow(url, true, f)).toBeUndefined();
    expect(f).toHaveBeenCalledTimes(1);
    const [asked, init] = f.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(asked).toBe('http://127.0.0.1:4310/api/park');
    expect(asked).not.toContain('abc123');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer abc123');
    expect(init.headers['content-type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ auto: true });
  });
  it('F1 B6: autoPark calls the in-process park hook and sends no request when the hook is there', () => {
    const hook = vi.fn();
    const f = vi.fn(async () => ({ ok: true }));
    autoPark(() => hook, url, f);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(f).not.toHaveBeenCalled();
  });
  it('F1 B6: autoPark with no hook (the window opened a server that was already running) posts {auto:true}', () => {
    const f = vi.fn(async () => ({ ok: true }));
    autoPark(() => undefined, url, f);
    const [asked, init] = f.mock.calls[0] as unknown as [string, { body: string }];
    expect(asked).toBe('http://127.0.0.1:4310/api/park');
    expect(JSON.parse(init.body)).toEqual({ auto: true });
  });
  it('F1 NB3: parkByHand says whether the server took the park, so a failed click can be shown', async () => {
    expect(await parkByHand(url, vi.fn(async () => ({ ok: true })))).toBe(true);
    expect(await parkByHand(url, vi.fn(async () => ({ ok: false })))).toBe(false);
    expect(await parkByHand(url, vi.fn(() => Promise.reject(new Error('down'))))).toBe(false);
    expect(await parkByHand('not a url', vi.fn(async () => ({ ok: true })))).toBe(false);
  });
  it('parkNow by hand posts an empty body', () => {
    const f = vi.fn(async () => ({ ok: true }));
    parkNow(url, false, f);
    const [, init] = f.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body)).toEqual({});
  });
  it('parkNow returns at once and never throws, even when fetch rejects, throws, or the address is bad', async () => {
    const rejected = vi.fn(() => Promise.reject(new Error('down')));
    expect(() => parkNow(url, true, rejected)).not.toThrow();
    expect(() => parkNow(url, true, vi.fn(() => { throw new Error('sync'); }))).not.toThrow();
    expect(() => parkNow('not a url', true, vi.fn(async () => ({ ok: true })))).not.toThrow();
    expect(() => parkNow(undefined as unknown as string, true, vi.fn(async () => ({ ok: true })))).not.toThrow();
    // Let the rejected promise settle: an unhandled rejection would fail the run.
    await new Promise((r) => setTimeout(r, 0));
    expect(rejected).toHaveBeenCalledTimes(1);
  });
});

describe('loginItem', () => {
  it('starts hidden at login on Windows and macOS', () => {
    for (const p of ['win32', 'darwin']) {
      expect(loginItem(true, p)).toEqual({ openAtLogin: true, args: ['--hidden'] });
      expect(loginItem(false, p)).toEqual({ openAtLogin: false, args: ['--hidden'] });
    }
  });
  it('has no login item on Linux', () => expect(loginItem(true, 'linux')).toBeUndefined());
});

describe('onClose', () => {
  it('hides when the tray is on', () => expect(onClose(true, false)).toBe('hide'));
  it('closes when the tray is off', () => expect(onClose(false, false)).toBe('close'));
  it('closes when quitting, tray or not', () => {
    expect(onClose(true, true)).toBe('close');
    expect(onClose(false, true)).toBe('close');
  });
});

describe('quitting', () => {
  it('exits with the code when the server failed, waits then quits when it ran or was already running', () => {
    expect(afterMain(1)).toBe('exit');
    expect(afterMain(0)).toBe('wait-then-quit');
  });
  it('Cmd+Q sets quitting so the close button does not hide the window', () => {
    let quitting = false;
    const handlers: Record<string, () => void> = {};
    onBeforeQuit({ on: (e: string, f: () => void) => { handlers[e] = f; } }, () => { quitting = true; });
    expect(quitting).toBe(false);
    handlers['before-quit']!();
    expect(quitting).toBe(true);
    expect(onClose(true, quitting)).toBe('close');
  });
});

// main.mjs needs Electron, so the smoke run's promises are read from its text: nothing here starts it.
describe('the smoke run never shows a window', () => {
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
  it('shows the window at start only without --smoke and --hidden', () => {
    expect(showAtStart(['reins', '--smoke'])).toBe(false);
    expect(showAtStart(['reins', '--hidden'])).toBe(false);
    expect(showAtStart(['reins', '--smoke', '--hidden'])).toBe(false);
    expect(showAtStart(['reins'])).toBe(true);
  });
  it('has no other way to show it: show() does nothing in smoke, the start asks showAtStart', () => {
    expect(main.match(/win\.show\(\)/g)).toHaveLength(2);
    expect(main).toMatch(/const show = \(\) => \{ if \(!smoke && win\) \{[^\n]*win\.show\(\);/);
    expect(main).toMatch(/if \(showAtStart\(process\.argv\)\) win\.show\(\);/);
  });
  it('takes its own home and userData before asking for the single instance lock', () => {
    const lock = main.indexOf('requestSingleInstanceLock');
    const home = main.indexOf("process.env.REINS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smoke-'))");
    const data = main.indexOf("app.setPath('userData', path.resolve(process.env.REINS_HOME, 'electron'))");
    expect(home).toBeGreaterThan(-1);
    expect(data).toBeGreaterThan(home);
    expect(lock).toBeGreaterThan(data);
  });
  it('leaves the temp home to main.mjs: smoke.mjs sets none', () => {
    const smoke = readFileSync(new URL('../desktop/smoke.mjs', import.meta.url), 'utf8');
    expect(smoke).not.toMatch(/REINS_HOME|mkdtemp/);
  });
  it('a smoke run that hangs says so and exits 1, before smoke.mjs gives up', () => {
    const timer = /setTimeout\(\(\) => \{ console\.log\('SMOKE FAIL: timed out'\); app\.exit\(1\); \}, ([\d_]+)\);/.exec(main);
    expect(timer).not.toBeNull();
    expect(Number(timer![1]!.replace(/_/g, ''))).toBeLessThan(90_000);
    expect(timer!.index).toBeLessThan(main.indexOf('requestSingleInstanceLock'));
  });
  it('fails when the window was shown', () => {
    expect(main).toContain('win.isVisible()');
    expect(main).toContain('SMOKE FAIL: the window was shown');
  });
});

describe('a second window (W59)', () => {
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
  it('opens one only for our own address with w=1', () => {
    const at = 'http://127.0.0.1:4310/#token=t&s=a&v=sessions';
    expect(opensWindow(`${at}&w=1`, url)).toBe(true);
    expect(opensWindow(at, url)).toBe(false);
    expect(opensWindow('http://127.0.0.1:4311/#w=1', url)).toBe(false);
    expect(opensWindow('https://example.com/#w=1', url)).toBe(false);
    expect(opensWindow('not an address', url)).toBe(false);
    expect(opensWindow(`${at}&w=1`, undefined)).toBe(false);
  });
  it('knows our own origin, which never goes to the outside browser', () => {
    expect(sameOrigin('http://127.0.0.1:4310/#token=t', url)).toBe(true);
    expect(sameOrigin('https://example.com/', url)).toBe(false);
    expect(sameOrigin('http://127.0.0.1:4310/', undefined)).toBe(false);
    expect(main).toMatch(/const external = [^\n]*!sameOrigin\(url, address\)/);
  });
  it('a failed load of either window never prints the address', () => {
    const loads = main.split('\n').filter((l) => l.includes('.loadURL(url)'));
    expect(loads).toHaveLength(2);
    for (const l of loads) expect(l).toMatch(/\.catch\(\(\) => console\.error\('[^'$]*'\)\)/);
  });
  // a guard, not fail-first: it held before
  it('never lets Electron open a child window itself', () => expect(main).not.toMatch(/action: 'allow'/));
});

describe('desktop package', () => {
  it('packs tray.mjs', () => expect(pkg.build.files).toContain('tray.mjs'));
  it('packs every picture main.mjs loads: the builder leaves its own build folder out, and the tray icon was empty', () => {
    const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
    const used = [...main.matchAll(/'build', '([^']+)'/g)].map((m) => `build/${m[1]}`);
    expect(used).toContain('build/icon.ico');
    for (const f of used) expect(pkg.build.files).toContain(f);
  });
});
