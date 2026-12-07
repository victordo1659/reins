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

// The argument for app.setLoginItemSettings; Electron has no login item on Linux, so nothing there.
export function loginItem(tray, platform) {
  return platform === 'win32' || platform === 'darwin' ? { openAtLogin: tray, args: ['--hidden'] } : undefined;
}

// What a click on the window's close button does: hide it to the tray, or really close it (which stops the server).
export function onClose(tray, quitting) {
  return tray && !quitting ? 'hide' : 'close';
}

// What main does once the server's main returns: a failure exits with its code; 0 means the window was opened on a server that was already running, so wait for Quit or the window, then quit the app.
export function afterMain(code) {
  return code !== 0 ? 'exit' : 'wait-then-quit';
}

// Cmd+Q and the dock menu's Quit go through efore-quit, not the tray's Quit, so they must also let the close button's hide step aside.
export function onBeforeQuit(app, setQuitting) {
  app.on('before-quit', () => setQuitting());
}