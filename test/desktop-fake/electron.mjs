// A stand-in for `electron` with no window: it keeps what main.mjs asked for and follows Electron's documented event order
// (app.quit: before-quit, close every window, will-quit, exit; close and will-quit can be held).
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

export const seen = { outside: [], boxes: [], login: [], trays: [], exits: [], loads: [], windows: [], relaunches: [] };
const open = [];

class App extends EventEmitter {
  requestSingleInstanceLock() { return true; }
  setPath() {}
  getPath(name) { const d = path.join(process.env.REINS_HOME, `electron-${name}`); fs.mkdirSync(d, { recursive: true }); return d; }
  getVersion() { return '0.0.0'; }
  setAppUserModelId() {}
  setLoginItemSettings(s) { seen.login.push(s.openAtLogin); }
  whenReady() { return Promise.resolve(); }
  relaunch(o) { seen.relaunches.push(o?.args ?? []); }
  exit(code = 0) { seen.exits.push(code); }
  quit() {
    this.emit('before-quit', { preventDefault() {} });
    for (const w of [...open]) w.close();
    if (open.length) return;
    let held = false;
    this.emit('will-quit', { preventDefault() { held = true; } });
    if (!held) this.exit(0);
  }
}
export const app = new App();

class WebContents extends EventEmitter {
  setWindowOpenHandler(f) { this.openHandler = f; }
  getURL() { return this.url ?? ''; }
  setIgnoreMenuShortcuts() {}
}
export class BrowserWindow extends EventEmitter {
  static getAllWindows() { return [...open]; }
  constructor(o) { super(); this.webContents = new WebContents(); this.visible = o.show !== false; this.gone = false; open.push(this); seen.windows.push(this); }
  async loadURL(url) { seen.loads.push(url); this.webContents.url = url; globalThis.setTimeout(() => this.emit('ready-to-show'), 0); }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() {}
  restore() {}
  isMinimized() { return false; }
  isVisible() { return this.visible; }
  isDestroyed() { return this.gone; }
  close() { if (this.gone) return; let held = false; this.emit('close', { preventDefault() { held = true; } }); if (!held) this.destroy(); }
  destroy() { if (this.gone) return; this.gone = true; open.splice(open.indexOf(this), 1); this.emit('closed'); if (!open.length) app.emit('window-all-closed'); }
}
export const dialog = { async showMessageBox(o) { seen.boxes.push(o.message); return { response: 0 }; }, showErrorBox(title, text) { seen.boxes.push(`${title}: ${text}`); } };
export const Menu = { buildFromTemplate: (t) => t };
const image = { resize: () => image, isEmpty: () => false };
export const nativeImage = { createFromPath: () => image };
export const net = { fetch: async () => { throw new Error('offline'); } };
export class Notification extends EventEmitter { show() {} }
export const powerMonitor = new EventEmitter();
export const shell = { openExternal: (u) => { seen.outside.push(u); } };
export class Tray extends EventEmitter {
  constructor() { super(); seen.trays.push(this); }
  setToolTip() {}
  setContextMenu(m) { this.menu = m; }
  destroy() { this.gone = true; }
  isDestroyed() { return !!this.gone; }
}
