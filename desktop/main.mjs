// Reins desktop: one window around the reins-ai server. The server's own `main` already takes `open` and `stop`,
// so this file only decides what "open the app" means (load it in a window) and when to stop (window closed).
import { app, BrowserWindow, dialog, Menu, nativeImage, net, Notification, powerMonitor, shell, Tray } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';
import { pathToFileURL } from 'node:url';
import { Readable, Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { APP_ID, LATEST, latestOf, newer } from './update.mjs';
import { afterMain, answering, autoPark, dropPlainLogin, loginItem, onBeforeQuit, onClose, opensOutside, opensWindow, parkByHand, quitWords, readBackground, readStart, sameOrigin, showAtStart, stopHold, trayMenu, trayTip, unparkAfterSleep } from './tray.mjs';

const smoke = process.argv.includes('--smoke');
const here = import.meta.dirname;
let said = ''; // the server's last error line: why it did not start, for the box
const sink = (log) => new Writable({ write(chunk, _enc, done) { if (log) { said = String(chunk).trimEnd() || said; console.error(String(chunk).trimEnd()); } done(); } });

// The same guard as cli.ts: a parent or terminal that is gone must not stop the app before it parks.
for (const out of [process.stdout, process.stderr]) out?.on('error', (e) => { if (!['EPIPE', 'EIO', 'EOF'].includes(e.code)) throw e; });

// The smoke run takes its own home and userData before the lock, which lives in userData: else it shares the lock of a
// running Reins, quits, and that Reins shows its window. A REINS_HOME already set is replaced: it may be the real one.
// resolve: setPath wants an absolute path, TMPDIR may be relative. The timer: a hidden window nobody can close must not stay.
if (smoke) {
  process.env.REINS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smoke-'));
  app.setPath('userData', path.resolve(process.env.REINS_HOME, 'electron'));
  setTimeout(() => { console.log('SMOKE FAIL: timed out'); app.exit(1); }, 80_000);
}

if (!app.requestSingleInstanceLock()) app.quit();

let win;
let stop = () => {};
const stopped = new Promise((resolve) => { stop = resolve; });
let toast; // held until clicked or closed: a collected toast loses its click handler on Windows
let tray; // the tray icon, which stays for the whole run so a hidden window can always be opened again
let address; // the server's address with its token, from the first open
let parkHook; // the server's in-process auto park (main's io.onPark); none when the window opened a server already running
let quitting = false;
let serving = false; // our own server runs, so quitting waits for its clean stop
let again = false; // Reins was started once more while it was closing: start it when this one has ended
let sleptAt; // when the PC went to sleep
let loginSet; // the login item as we last set it

const show = () => { if (!smoke && win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } };

const restart = () => app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--hidden') });

// The person asks for the window. When it was opened on another Reins (a `reins serve`) and that one has ended, the page
// is dead for good: start again, which brings up a server of our own.
async function reopen() {
  if (smoke) return;
  if (!win) { again = quitting; return; }
  if (address && !parkHook && !(await answering(address, globalThis.fetch))) { restart(); app.exit(0); return; }
  show();
}

// Read desktop.tray and start.atLogin from the server and set the login item to match start.atLogin; returns the tray value.
// Only the person turns start.atLogin on: nothing here saves it.
async function applyTray() {
  const { ok, tray: on, atLogin } = await readStart(address, globalThis.fetch);
  if (!ok) return on;
  const login = atLogin === true;
  if (login === loginSet) return on;
  loginSet = login;
  const item = loginItem(login, process.platform);
  if (item) app.setLoginItemSettings(item);
  if (login) void dropPlainLogin(address, globalThis.fetch);
  return on;
}

let bg = { count: 0, holds: [] }; // the last look at the background items, for the tooltip, the menu and the Quit warning

function quit() {
  quitting = true;
  tray?.destroy();
  if (win) win.close(); else stop();
}

// Quit with live background items asks first: Quit stops them.
async function askQuit() {
  await applyTray(); // a choice made just before Quit counts too
  const words = quitWords((await readBackground(address, globalThis.fetch)).count);
  if (!words) return quit();
  const { response } = await dialog.showMessageBox({ type: 'warning', message: words, buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1 });
  if (response === 0) quit();
}

function paintTray() {
  tray.setToolTip(trayTip(bg.count, bg.holds));
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu(bg.count, bg.holds, { open: () => void reopen(), quit: () => void askQuit(), stopComputer: () => void stopHold(address, 'computer', globalThis.fetch), park: () => void parkClick() })));
}

// A manual Park from the tray: a failure is shown, since nothing else would tell the person.
async function parkClick() {
  if (await parkByHand(address, globalThis.fetch)) return;
  toast = new Notification({ title: 'Reins could not park', body: 'Open Reins and press Park there.' });
  toast.on('click', () => { toast = undefined; show(); });
  toast.on('close', () => { toast = undefined; });
  toast.show();
}

async function setupTray() {
  await applyTray();
  // Windows picks the size it needs from the .ico, whose small ones are drawn thicker.
  tray = new Tray(process.platform === 'win32' ? path.join(here, 'build', 'icon.ico') : nativeImage.createFromPath(path.join(here, 'build', 'icon.png')).resize({ width: 16, height: 16 }));
  paintTray();
  tray.on('click', () => void reopen());
  const poll = globalThis.setInterval(() => {
    if (!tray || tray.isDestroyed()) return globalThis.clearInterval(poll);
    void readBackground(address, globalThis.fetch).then((now) => { bg = now; if (tray && !tray.isDestroyed()) paintTray(); });
  }, 5000);
}

// One look at the newest release; a new version is told once. No download, nothing run: a click opens the page.
async function check() {
  try {
    const r = await net.fetch(LATEST, { signal: globalThis.AbortSignal.timeout(5000) });
    if (!r.ok) return;
    const found = latestOf(await r.json());
    if (!found || !newer(app.getVersion(), `v${found.version}`)) return;
    const file = path.join(app.getPath('userData'), 'update.json');
    let told;
    try { told = JSON.parse(fs.readFileSync(file, 'utf8')).told; } catch { /* first time */ }
    if (told === found.version) return;
    fs.writeFileSync(file, JSON.stringify({ told: found.version }));
    toast = new Notification({ title: `Reins ${found.version} is out`, body: 'Click to open the download page.' });
    toast.on('click', () => { toast = undefined; shell.openExternal(found.url); });
    toast.on('close', () => { toast = undefined; });
    toast.show();
  } catch { /* offline or odd answer: do nothing */ }
}

const look = () => ({ backgroundColor: '#0f0f11', title: 'Reins', autoHideMenuBar: true, icon: path.join(here, 'build', 'icon.png') });

// Links to other sites go to the user's browser; a window only ever shows the local server.
const external = (url) => opensOutside(url) && !sameOrigin(url, address) && shell.openExternal(url);

// What every window of Reins gets. A chat opened in a new window is made here, as a normal window that really closes.
function guard(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (!opensWindow(url, address)) external(url);
    else if (!smoke) {
      const more = new BrowserWindow({ ...look(), width: 1100, height: 800, minWidth: 900, minHeight: 600 });
      guard(more);
      // the error's text holds the address, and the address holds the token: it is not logged
      more.loadURL(url).catch(() => console.error('The new window did not load.'));
    }
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== new URL(w.webContents.getURL() || url).origin) { e.preventDefault(); external(url); }
  });
  // Electron's default menu (hidden, accelerators live) closes the window on Ctrl+W; the page uses it to close a chat tab. Ignore the menu for that key only.
  w.webContents.on('before-input-event', (_e, i) => { w.webContents.setIgnoreMenuShortcuts((i.control || i.meta) && !i.alt && !i.shift && i.key.toLowerCase() === 'w'); });
}

async function start() {
  const { main } = await import(pathToFileURL(path.join(here, 'stage', 'server', 'dist', 'cli.js')).href);
  app.setAppUserModelId(APP_ID);
  win = new BrowserWindow({ ...look(), width: 1360, height: 860, minWidth: 900, minHeight: 600, show: false });
  win.once('ready-to-show', () => {
    if (showAtStart(process.argv)) win.show();
    if (!smoke && process.env.REINS_NO_UPDATE_CHECK !== '1') setTimeout(check, 10_000);
  });
  guard(win);
  if (smoke) win.webContents.once('did-finish-load', async () => {
    const ok = await win.webContents.executeJavaScript(
      `new Promise((r) => { let n = 0; const t = setInterval(() => { if (document.querySelector('#root')?.children.length || ++n > 100) { clearInterval(t); r(n <= 100); } }, 200); })`);
    let memory = ok;
    if (ok) memory = await win.webContents.executeJavaScript(
      `fetch('/api/memory', { headers: { authorization: 'Bearer ' + sessionStorage.getItem('reins-token') } })
        .then((r) => r.json()).then((m) => !!m.backend && (m.lines ?? []).some((l) => /^Knowl used by Reins: bundled \\d+\\.\\d+\\.\\d+/.test(l.text))).catch(() => false)`);
    // The page only reads the bundled Knowl's version from its package; run it the way the server does, so a copy that cannot load fails here.
    if (memory) {
      const entry = path.join(path.dirname(createRequire(path.join(here, 'stage', 'server', 'package.json')).resolve('@dat999zx/knowl/package.json')), 'dist', 'index.js');
      const ran = spawnSync(process.execPath, [entry, '--version'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KNOWL_NO_UPDATE_CHECK: '1' }, encoding: 'utf8', timeout: 60_000 });
      memory = ran.status === 0 && /\d+\.\d+\.\d+/.test(ran.stdout);
      if (!memory) console.log(`the bundled Knowl did not run: ${((ran.stderr || ran.stdout || String(ran.error)).split(String.fromCharCode(10)).find((l) => /Error/.test(l)) ?? 'no answer').trim()}`);
    }
    // The page and PDF readers are loaded by the server only when a page is read, so load them here, from the stage folder, the way the server will.
    let web = memory;
    if (memory) {
      const ran = spawnSync(process.execPath, ['--input-type=module', '-e', `for (const d of ['@mozilla/readability', 'linkedom', 'unpdf']) await import(d);`], { cwd: path.join(here, 'stage', 'server'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 60_000 });
      web = ran.status === 0;
      if (!web) console.log(`the web deps did not load: ${((ran.stderr || String(ran.error)).split(String.fromCharCode(10)).find((l) => /Error/.test(l)) ?? 'no answer').trim()}`);
    }
    // The keys reach the page: Ctrl+K opens the command bar, and Ctrl+W leaves the window open.
    let keys = web;
    if (web) {
      const send = (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers }); };
      send('K', ['control']);
      keys = await win.webContents.executeJavaScript(`new Promise((r) => setTimeout(() => r(!!document.querySelector('[role="dialog"][aria-label="Command bar"]')), 500))`);
      send('Escape');
      send('W', ['control']);
      await new Promise((r) => setTimeout(r, 500));
      keys = keys && !!win && !win.isDestroyed();
    }
    const shown = !!win && !win.isDestroyed() && win.isVisible();
    // The pictures of the tray and the window are in the package: a missing file gives an empty icon and no error.
    const icons = ['icon.png', ...(process.platform === 'win32' ? ['icon.ico'] : [])].every((f) => !nativeImage.createFromPath(path.join(here, 'build', f)).isEmpty());
    if (!icons) { console.log('SMOKE FAIL: icons'); app.exit(1); return; }
    console.log(shown ? 'SMOKE FAIL: the window was shown' : !ok ? 'SMOKE FAIL: the UI did not render' : !memory ? 'SMOKE FAIL: memory' : !web ? 'SMOKE FAIL: web deps' : keys ? 'SMOKE OK' : 'SMOKE FAIL: keys');
    app.exit(!shown && ok && memory && web && keys ? 0 : 1);
  });
  // Not the smoke run: it exits by itself. The close button hides the window to the tray when the setting says so.
  if (!smoke) win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    void applyTray().then((on) => {
      if (onClose(on, quitting) === 'hide') win?.hide();
      else { quitting = true; tray?.destroy(); win?.close(); }
    });
  });
  // Leaving the window: a login choice just made in Settings holds even when the PC is shut down with Reins still open.
  if (!smoke) win.on('blur', () => { if (address && !quitting) void applyTray(); });
  // The main window really closing ends Reins, so the other windows go with it.
  win.on('closed', () => { win = undefined; for (const w of BrowserWindow.getAllWindows()) w.destroy(); stop(); });
  // The OS is going away (Windows shutdown or log off, macOS sleep or shutdown): park in-process, so park.json is written
  // before the handler returns (final review B6). Before the server has opened there is neither a hook nor an address: nothing happens.
  if (!smoke) {
    const onOsEvent = () => autoPark(() => parkHook, address, globalThis.fetch);
    win.on('session-end', onOsEvent);
    powerMonitor.on('suspend', () => { sleptAt ??= Date.now(); onOsEvent(); });
    powerMonitor.on('resume', () => {
      const since = sleptAt;
      sleptAt = undefined;
      if (since !== undefined && address) void unparkAfterSleep(address, since, globalThis.fetch);
    });
    powerMonitor.on('shutdown', onOsEvent);
  }
  serving = true;
  const code = await main([], {
    stdout: sink(false), stderr: sink(true), stdin: Readable.from([]), env: process.env, fetch: globalThis.fetch,
    // the server does not wait for this load, and its error's text holds the address with the token: it is not logged
    open: (url) => { address = url; if (!smoke) void setupTray(); return win?.loadURL(url).catch(() => console.error('The window did not load.')); }, stop: stopped,
    onPark: (park) => { parkHook = park; },
  });
  serving = false;
  // 0 with the window still open = a Reins server was already running and we opened its address: stay until the window closes.
  if (afterMain(code) === 'exit') failed(said, code);
  else { await stopped; if (again) restart(); app.quit(); }
}

// Reins did not start: say why, since nothing else would show.
function failed(why, code) {
  if (!smoke) dialog.showErrorBox('Reins could not start', why || 'No reason was given.');
  app.exit(code);
}

app.on('second-instance', () => void reopen());
app.on('activate', () => void reopen()); // macOS: a click on the dock icon brings a hidden window back
onBeforeQuit(app, () => { quitting = true; });
// Cmd+Q and the menu's Exit end the app once its windows are closed: hold that until the server has stopped, as the tray's Quit does.
app.on('will-quit', (e) => { if (serving) { e.preventDefault(); stop(); } });
app.on('window-all-closed', () => stop());
app.whenReady().then(start).catch((e) => { console.error(e); failed(e instanceof Error ? e.message : String(e), 1); });
