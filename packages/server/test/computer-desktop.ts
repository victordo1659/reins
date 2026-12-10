// W34 C6: the real-desktop kit for the computer tests. Win11 Notepad keeps its tabs between runs, and a launch with a file argument adds a tab to a window
// that is already open (no new window), so a test window is a bare launch plus a new empty tab (Ctrl+N) of its own. Only that tab gets the typing and is
// closed ("Don't save"); the restored tabs are never typed into or discarded. Notepad is one process for all its windows, so the process is never killed
// while another window shares it.
import { spawn, spawnSync } from 'node:child_process';
import { alive } from './helpers.js';
import type { Helper } from '../src/mods/computer/helper.js';

export type Win = { hwnd: number; title: string; pid: number; process: string };
export type Pad = Win & { tab: boolean };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const list = async (probe: Helper) => (await probe.call('windows')).windows as Win[];
type El = { index: number; name: string; type: string; invoke: boolean };
const elementsOf = async (probe: Helper, hwnd: number) => (await probe.call('elements', { hwnd })).elements as El[];
const tabsOf = async (probe: Helper, hwnd: number) => (await elementsOf(probe, hwnd)).filter((e) => e.type === 'TabItem').length;

/** A new Notepad window with a new empty tab in front. `tab` false: the tab did not come (do not type into it). */
export async function openNotepad(probe: Helper): Promise<Pad> {
  const before = new Set((await list(probe)).map((w) => w.hwnd));
  spawn('notepad.exe', [], { stdio: 'ignore', detached: true }).unref();
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    const np = (await list(probe)).find((w) => !before.has(w.hwnd) && /notepad/i.test(w.process) && / - Notepad$/.test(w.title));
    if (!np) continue;
    // Notepad drops keys until its session has loaded: the editor must be there, and then a moment more.
    for (let j = 0; j < 50 && !(await elementsOf(probe, np.hwnd)).some((e) => e.type === 'Document'); j++) await sleep(200);
    await sleep(1500);
    for (let k = 0; k < 3; k++) { // a restored tab whose file is gone opens an "OK" popup on top
      const ok = (await elementsOf(probe, np.hwnd)).find((e) => e.name === 'OK' && e.type === 'Button' && e.invoke);
      if (!ok) break;
      await probe.call('invoke', { hwnd: np.hwnd, index: ok.index });
      await sleep(500);
    }
    const n = await tabsOf(probe, np.hwnd);
    await probe.call('focus', { hwnd: np.hwnd });
    await probe.call('keys', { keys: 'ctrl+n' });
    await sleep(800);
    const tab = (await tabsOf(probe, np.hwnd)) === n + 1;
    if (!tab) { await closeNotepad(probe, { ...np, tab }); throw new Error('Notepad gave no new tab'); }
    return { ...np, tab };
  }
  throw new Error('no notepad window');
}

/** Closes the test's tab without saving, then the window (its restored tabs stay for the next start), and brings `back` (the user's front window) to the front again. */
export async function closeNotepad(probe: Helper, w: Pad, back?: number) {
  const mine = async () => (await list(probe)).filter((x) => x.pid === w.pid);
  const gone = async () => !(await mine()).some((x) => x.hwnd === w.hwnd);
  try {
    await probe.call('focus', { hwnd: w.hwnd });
    if (w.tab) { // "Don't save" is pressed only for the test's own tab
      await probe.call('keys', { keys: 'ctrl+w' });
      await sleep(700);
      for (const x of await mine()) {
        const dont = (await elementsOf(probe, x.hwnd)).find((e) => /don.?t save/i.test(e.name) && e.invoke);
        if (dont) await probe.call('invoke', { hwnd: x.hwnd, index: dont.index });
      }
      await sleep(500);
    }
    if (!(await gone())) { await probe.call('focus', { hwnd: w.hwnd }); await probe.call('keys', { keys: 'alt+f4' }); await sleep(1000); }
  } catch { /* the check below is the last word */ }
  if (!(await gone()) && alive(w.pid) && (await mine()).length <= 1) spawnSync('taskkill', ['/PID', String(w.pid), '/F'], { stdio: 'ignore' });
  if (back) await probe.call('focus', { hwnd: back }).catch(() => {});
}
