// node run.mjs <folder with main.mjs, a fake electron and a fake server> <scenario>: prints one line of JSON. No Electron, no window.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, scenario] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(path.join(dir, f)).href);
const { app, powerMonitor, seen } = await load('node_modules/electron/index.mjs');
const { state } = await load('stage/server/dist/cli.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f) => { for (let i = 0; i < 200 && !f(); i++) await sleep(25); return !!f(); };
const start = async (o = {}) => { Object.assign(state, o); await load('main.mjs'); if (['own', 'attached'].includes(state.mode)) await until(() => seen.trays.length); };
const menu = (label) => seen.trays[0].menu.find((m) => m.label === label).click();
const marker = path.join(process.env.REINS_HOME, 'electron-userData', 'login-seeded');

const SCENARIOS = {
  async wake() {
    await start();
    powerMonitor.emit('suspend');
    powerMonitor.emit('suspend');
    const asleep = state.parked;
    powerMonitor.emit('resume');
    return { asleep, awake: await until(() => !state.parked) };
  },
  async wakeOwnPark() {
    await start();
    Object.assign(state, { parked: true, at: Date.now() - 1000 });
    powerMonitor.emit('suspend');
    powerMonitor.emit('resume');
    await sleep(400);
    return { parked: state.parked };
  },
  async attachedGone() {
    await start({ mode: 'attached' });
    app.emit('second-instance');
    await sleep(200);
    const before = seen.relaunches.length;
    state.server.closeAllConnections();
    state.server.close();
    process.argv.push('--hidden');
    app.emit('second-instance');
    await until(() => seen.exits.length);
    return { before, relaunches: seen.relaunches.length, hidden: seen.relaunches[0]?.includes('--hidden'), exits: seen.exits };
  },
  async refuses() { await start({ mode: 'refuses' }); await until(() => seen.exits.length); return { boxes: seen.boxes, exits: seen.exits }; },
  async throws() { await start({ mode: 'throws' }); await until(() => seen.exits.length); return { boxes: seen.boxes, exits: seen.exits }; },
  async appQuit() {
    await start();
    app.on('will-quit', () => {});
    app.quit();
    const early = seen.exits.length;
    await until(() => seen.exits.length);
    return { early, stopped: state.stopped, exits: seen.exits };
  },
  async startedWhileClosing() {
    await start();
    menu('Quit');
    await until(() => seen.windows[0].gone);
    app.emit('second-instance');
    await until(() => seen.exits.length);
    return { stopped: state.stopped, relaunches: seen.relaunches.length };
  },
  // Turned on in plain Reins before the desktop app was used, then off in the desktop app.
  async loginOffStays() {
    await start({ settings: { 'desktop.tray': true, 'start.atLogin': true } });
    state.settings['start.atLogin'] = false;
    seen.windows[0].close();
    await until(() => !seen.windows[0].visible);
    return { saved: state.settings['start.atLogin'], item: seen.login.at(-1) };
  },
  async loginOffThenQuit() {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, '1');
    await start({ settings: { 'desktop.tray': true, 'start.atLogin': true } });
    state.settings['start.atLogin'] = false;
    menu('Quit');
    await until(() => seen.exits.length);
    return { item: seen.login.at(-1) };
  },
  async loginOffThenBlur() {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, '1');
    await start({ settings: { 'desktop.tray': true, 'start.atLogin': true } });
    state.settings['start.atLogin'] = false;
    seen.windows[0].emit('blur');
    await until(() => seen.login.at(-1) === false);
    return { item: seen.login.at(-1) };
  },
  async loginKeptWhenServerGone() {
    await start({ mode: 'attached', settings: { 'desktop.tray': true, 'start.atLogin': true } });
    state.server.closeAllConnections();
    state.server.close();
    seen.windows[0].close();
    await until(() => !seen.windows[0].visible);
    return { item: seen.login.at(-1) };
  },
  async links() {
    await start();
    const own = new URL(seen.loads[0]).origin;
    for (const url of ['https://example.com/', 'mailto:a@example.com', 'file:///C:/x.exe', `${own}/x`]) seen.windows[0].webContents.openHandler({ url });
    return { outside: seen.outside };
  },
};
// Not process.exit: on Windows, Node can abort in its own cleanup (src\win\async.c) when that comes right after a fetch.
const answer = JSON.stringify(await SCENARIOS[scenario]());
process.stdout.write(`${answer}\n`, () => process.kill(process.pid, 'SIGKILL'));
