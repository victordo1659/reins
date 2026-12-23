// The desktop app's "keep running in the tray" choice, with no Electron in it so a test can load it.

// The setting desktop.tray from the server at `url` (the address holds the token after `#token=`). Any failure reads as on, the default.
export async function readTray(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const token = new globalThis.URLSearchParams(u.hash.replace(/^#/, '')).get('token') ?? '';
    const r = await fetchFn(`${u.origin}/api/restore/settings`, { headers: { authorization: `Bearer ${token}` }, signal: globalThis.AbortSignal.timeout(5000) });
    if (!r.ok) return true;
    return (await r.json())['desktop.tray'] !== false;
  } catch { return true; }
}

const tokenOf = (u) => new globalThis.URLSearchParams(u.hash.replace(/^#/, '')).get('token') ?? '';

// desktop.tray and start.atLogin together. atLogin is undefined when the server does not give it (not saved, or an older server).
// `ok` false: the server did not answer, so nothing is known about the login item and it must stay as it is.
export async function readStart(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const r = await fetchFn(`${u.origin}/api/restore/settings`, { headers: { authorization: `Bearer ${tokenOf(u)}` }, signal: globalThis.AbortSignal.timeout(5000) });
    if (!r.ok) return { ok: false, tray: true, atLogin: undefined };
    const j = await r.json();
    return { ok: true, tray: j['desktop.tray'] !== false, atLogin: typeof j['start.atLogin'] === 'boolean' ? j['start.atLogin'] : undefined };
  } catch { return { ok: false, tray: true, atLogin: undefined }; }
}

// Whether the server the window was opened on is still there. A slow one is; another server on its port (which refuses our token) is not.
export async function answering(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    return (await fetchFn(`${u.origin}/api/background/count`, { headers: { authorization: `Bearer ${tokenOf(u)}` }, signal: globalThis.AbortSignal.timeout(5000) })).ok;
  } catch (e) { return e?.name === 'TimeoutError'; }
}

// The PC woke: take back the park its sleep made at `since`, so jobs and chats go on. A park from before that is the person's own and stays.
// More than one look: a park sent as a request may land only after the wake. True when it was taken back.
export async function unparkAfterSleep(url, since, fetchFn, { tries = 5, waitMs = 1000 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => globalThis.setTimeout(r, waitMs));
    try {
      const u = new globalThis.URL(url);
      const headers = { authorization: `Bearer ${tokenOf(u)}`, 'content-type': 'application/json' };
      const r = await fetchFn(`${u.origin}/api/park`, { headers, signal: globalThis.AbortSignal.timeout(5000) });
      const s = r.ok ? await r.json() : {};
      if (!s.parked) continue;
      if (!(s.at >= since)) return false;
      if ((await fetchFn(`${u.origin}/api/park/unpark`, { method: 'POST', headers, body: '{}', signal: globalThis.AbortSignal.timeout(5000) })).ok) return true;
    } catch { /* the next look */ }
  }
  return false;
}

// Save start.atLogin once, from the old tray choice. True when the server took it.
export async function seedLogin(url, value, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const r = await fetchFn(`${u.origin}/api/restore/settings`, { method: 'PUT', headers: { authorization: `Bearer ${tokenOf(u)}`, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'start.atLogin', value }), signal: globalThis.AbortSignal.timeout(5000) });
    return r.ok === true;
  } catch { return false; }
}

// Ask the server to remove the plain server's login item, since the desktop has its own. Quiet on any failure, including a 404 from a server without the route.
export async function dropPlainLogin(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    await fetchFn(`${u.origin}/api/park/login-plain`, { method: 'POST', headers: { authorization: `Bearer ${tokenOf(u)}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: false }), signal: globalThis.AbortSignal.timeout(5000) });
  } catch { /* ignored */ }
}

// The live background items and holds from /api/background/count. Any failure reads as nothing running.
export async function readBackground(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const token = new globalThis.URLSearchParams(u.hash.replace(/^#/, '')).get('token') ?? '';
    const r = await fetchFn(`${u.origin}/api/background/count`, { headers: { authorization: `Bearer ${token}` }, signal: globalThis.AbortSignal.timeout(5000) });
    if (!r.ok) return { count: 0, holds: [] };
    const j = await r.json();
    return { count: Number.isFinite(j.bg) ? j.bg : 0, holds: Array.isArray(j.holds) ? j.holds.map((h) => String(h.name)) : [] };
  } catch { return { count: 0, holds: [] }; }
}

// Stop the hold `name` (the tray's backup when Esc cannot reach the helper). A failure is quiet: the next poll shows the truth.
export async function stopHold(url, name, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const token = new globalThis.URLSearchParams(u.hash.replace(/^#/, '')).get('token') ?? '';
    await fetchFn(`${u.origin}/api/holds/${name}/stop`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: globalThis.AbortSignal.timeout(5000) });
  } catch { /* ignored */ }
}

// Ask the server to park: auto true when the OS is shutting down, logging off or going to sleep, false for the tray's Park item.
// Fire and forget: it returns at once, so a shutdown is never held up, and every failure (a bad address, a fetch that throws or rejects) is swallowed.
export function parkNow(url, auto, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const body = JSON.stringify(auto ? { auto: true } : {});
    void Promise.resolve(fetchFn(`${u.origin}/api/park`, { method: 'POST', headers: { authorization: `Bearer ${tokenOf(u)}`, 'content-type': 'application/json' }, body, signal: globalThis.AbortSignal.timeout(5000) })).catch(() => { /* ignored */ });
  } catch { /* ignored */ }
}

// The auto park of an OS event (shutdown, log off, sleep). `hook()` is the server's in-process park (main's io.onPark):
// it writes park.json and parks before it returns, so it lands even when the OS ends the process right after the handler.
// No hook (this window opened a server that was already running): the request is the only way.
export function autoPark(hook, url, fetchFn) {
  const park = hook();
  if (park) { try { park(); } catch { /* the server is closing */ } return; }
  parkNow(url, true, fetchFn);
}

// The tray's Park click: true when the server took it, so main can say when it did not.
export async function parkByHand(url, fetchFn) {
  try {
    const u = new globalThis.URL(url);
    const r = await fetchFn(`${u.origin}/api/park`, { method: 'POST', headers: { authorization: `Bearer ${tokenOf(u)}`, 'content-type': 'application/json' }, body: '{}', signal: globalThis.AbortSignal.timeout(5000) });
    return r.ok === true;
  } catch { return false; }
}

// The tray menu template: Open, how many run in the background, a stop for computer control, Park, Quit.
export function trayMenu(count, holds, on) {
  const item = [{ label: 'Open', click: on.open }];
  if (count > 0) item.push({ label: `${count} in background`, enabled: false });
  if (holds.includes('computer')) item.push({ label: 'Stop computer control', click: on.stopComputer });
  item.push({ label: 'Park', click: on.park });
  item.push({ label: 'Quit', click: on.quit });
  return item;
}

export function trayTip(count, holds) {
  if (holds.includes('computer')) return 'Reins is controlling your computer';
  return count > 0 ? `Reins · ${count} in background` : 'Reins';
}

// The words of the box shown on Quit while jobs run; empty when none.
export function quitWords(count) {
  return count > 0 ? `${count} background ${count === 1 ? 'job is' : 'jobs are'} running. Quit stops them.` : '';
}

// The argument for app.setLoginItemSettings; Electron has no login item on Linux, so nothing there.
export function loginItem(atLogin, platform) {
  return platform === 'win32' || platform === 'darwin' ? { openAtLogin: atLogin, args: ['--hidden'] } : undefined;
}

// Whether the window is shown once its page is ready: never for the smoke run, nor when started hidden at login.
export const showAtStart = (argv) => !argv.includes('--smoke') && !argv.includes('--hidden');

// What a click on the window's close button does: hide it to the tray, or really close it (which stops the server).
export function onClose(tray, quitting) {
  return tray && !quitting ? 'hide' : 'close';
}

// Whether `url` is on the server at `address`. Such an address can hold the token, so it never goes to the outside browser.
export function sameOrigin(url, address) {
  try { return new globalThis.URL(url).origin === new globalThis.URL(address).origin; } catch { return false; }
}

// A page asks for a new window: ours is made only for our own address that says w=1 (a chat in its own window).
export function opensWindow(url, address) {
  return sameOrigin(url, address) && new globalThis.URLSearchParams(new globalThis.URL(url).hash.slice(1)).get('w') === '1';
}

// What main does once the server's main returns: a failure exits with its code; 0 means the window was opened on a server that was already running, so wait for Quit or the window, then quit the app.
export function afterMain(code) {
  return code !== 0 ? 'exit' : 'wait-then-quit';
}

// Cmd+Q and the dock menu's Quit go through efore-quit, not the tray's Quit, so they must also let the close button's hide step aside.
export function onBeforeQuit(app, setQuitting) {
  app.on('before-quit', () => setQuitting());
}

// The links the system opens: web pages and mail addresses.
export const opensOutside = (url) => /^(https?|mailto):/i.test(url);