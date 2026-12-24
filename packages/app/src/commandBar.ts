import type { StepKind } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { title as sessionTitle, type Sess } from './state.js';
import type { Side } from './Sidebar.js';
import { say } from './appEvents.js';
import { hintOf } from './shortcuts.js';

/** One line of the command bar. `run` does it; the bar closes first. `chat`: the chat the line opens, so the line can be dragged into a pane. */
export interface Cmd { id: string; group: string; label: string; hint?: string; run: () => void; chat?: string }

/** The open Playbook's "add a step", set by the code view while it is mounted; the bar offers steps only while it is set. */
export const stepHook: { add?: (kind: StepKind) => void } = {};

/** What `appCommands` reads: the state and the handlers, plain values. */
export interface AppCtx {
  sessions: Sess[]; sess: Sess | undefined; playbooks: Array<{ path: string; name: string }>;
  theme: 'dark' | 'light'; settings: boolean; side: Side;
  desktop: boolean; panelOpen: boolean; tabs: string[];
  /** The words why Compress cannot run now (the title bar's), or undefined. */
  compressWords: string | undefined; sections: Array<{ id: string; label: string }>;
  /** `newChat` asks for a folder (Ctrl+O); `newHere` uses the open chat's folder (Ctrl+T); `newPlain` needs no project. */
  newChat: () => void; newHere: () => void; newPlain: () => void; open: (id: string) => void; runPlaybook: (path: string) => void; flip: () => void; goSide: (s: Side) => void; openMods: () => void; openSettings: (id: string) => void;
  stop: () => void; rename: () => void; archive: () => void; exportChat: () => void; compress: () => void;
  /** Pins or unpins the open chat. */
  pin: () => void;
  togglePanel: () => void; closeTab: () => void; stepTab: (by: 1 | -1) => void; openShortcuts: () => void;
  /** How many panes; how many tabs the focused pane has; the numbers (from 1) of the other panes. */
  panes: number; paneTabs: number; others: number[];
  /** `split` and `moveTo` act on the open chat; `join` puts every chat in one pane. */
  split: (side: 'right' | 'bottom') => void; moveTo: (n: number) => void; nextPane: () => void; join: () => void;
}

/** What the command bar offers. What does not apply is left out: a playbook needs an idle session, a step needs the Playbook open, Stop needs a busy chat. */
export function appCommands(c: AppCtx): Cmd[] {
  const key = (id: string) => hintOf(id, c.desktop) || undefined;
  const cur = c.sess;
  const cmds: Cmd[] = [];
  // The one place a line is made. ponytail: the no-kind-branch guard lists the older lines below by their exact text, so those stay as they were.
  const add = (id: string, group: string, label: string, hint: string | undefined, go: () => void) => cmds.push({ id, group, label, hint, run: go });
  add('new', 'Actions', 'New chat', key('new'), c.newHere);
  add('new-other', 'Actions', 'New chat in another folder', key('new-other'), c.newChat);
  add('new-plain', 'Actions', 'New chat without a project', undefined, c.newPlain);
  if (cur && (cur.status === 'running' || cur.status === 'waiting')) add('stop', 'Actions', 'Stop', 'Esc', c.stop);
  if (cur) {
    add('rename', 'Actions', 'Rename', undefined, c.rename);
    if (!cur.archived) add('archive', 'Actions', 'Archive', undefined, c.archive);
    if (!cur.archived) add('pin', 'Actions', cur.pinned ? 'Unpin' : 'Pin', undefined, c.pin);
    add('export', 'Actions', 'Export', undefined, c.exportChat);
    add('compress', 'Actions', 'Compress context', c.compressWords, c.compressWords ? () => say(c.compressWords!, { calm: true }) : c.compress);
  }
  for (const s of c.sessions) cmds.push({ id: `s:${s.id}`, group: 'Chats', label: sessionTitle(s), hint: s.cwd.split(/[\\/]/).filter(Boolean).pop(), run: () => c.open(s.id) });
  if (c.sess?.status === 'idle') for (const w of c.playbooks) cmds.push({ id: `p:${w.path}`, group: 'Playbooks', label: `Run ${w.name}`, run: () => c.runPlaybook(w.path) });
  if (stepHook.add) for (const k of Object.keys(KINDS) as StepKind[]) { const label = KINDS[k]?.card?.label; if (label) cmds.push({ id: `k:${k}`, group: 'Steps', label: `Add ${label}`, run: () => stepHook.add?.(k) }); }
  cmds.push({ id: 'theme', group: 'Actions', label: c.theme === 'dark' ? 'Use the light theme' : 'Use the dark theme', run: c.flip });
  for (const [s, label] of [['sessions', 'Chats'], ['playbooks', 'Playbooks'], ['agents', 'Agents']] as const) if (c.settings || c.side !== s) cmds.push({ id: `v:${s}`, group: 'Views', label, run: () => c.goSide(s) });
  for (const [v, label] of [['inbox', 'Inbox'], ['memory', 'Memory'], ['schedule', 'Schedule'], ['running', 'Running'], ['usage', 'Usage']] as const) if (c.settings || c.side !== v) add(`v:${v}`, 'Views', label, undefined, () => c.goSide(v));
  if (c.settings || c.side !== 'files') add('v:files', 'Views', 'Files', undefined, () => c.goSide('files'));
  add('v:mods', 'Views', 'Mods', undefined, c.openMods);
  for (const x of c.sections) add(`set:${x.id}`, 'Settings', `Settings: ${x.label}`, undefined, () => c.openSettings(x.id));
  add('panel', 'Panels', c.panelOpen ? 'Hide side panel' : 'Show side panel', key('side'), c.togglePanel);
  if (cur && c.tabs.includes(cur.id)) add('tab-close', 'Tabs', 'Close tab', undefined, c.closeTab);
  if (c.tabs.length > 1) {
    add('tab-next', 'Tabs', 'Next tab', key('tab-next'), () => c.stepTab(1));
    add('tab-prev', 'Tabs', 'Previous tab', key('tab-prev'), () => c.stepTab(-1));
  }
  if (cur && c.paneTabs > 1 && c.panes < 4) { add('split-right', 'Panes', 'Split right', undefined, () => c.split('right')); add('split-down', 'Panes', 'Split down', undefined, () => c.split('bottom')); }
  if (cur) for (const n of c.others) add(`move:${n}`, 'Panes', c.others.length === 1 ? 'Move to other pane' : `Move to pane ${n}`, undefined, () => c.moveTo(n));
  if (c.panes > 1) { add('pane-next', 'Panes', 'Next pane', key('pane-next'), c.nextPane); add('join', 'Panes', 'Put all chats in one pane', undefined, c.join); }
  add('help', 'Help', 'Keyboard shortcuts', key('help'), c.openShortcuts);
  return cmds;
}
const subseq = (q: string, s: string) => { let i = 0; for (const c of s) if (c === q[i]) i++; return i === q.length; };

// 0 the start of a word, 1 inside a word, 2 scattered letters, -1 no match
const rank = (q: string, label: string) => {
  const s = label.toLowerCase();
  if (s.startsWith(q) || s.includes(` ${q}`) || s.includes(`-${q}`)) return 0;
  return s.includes(q) ? 1 : subseq(q, s) ? 2 : -1;
};

/** The commands whose label holds the letters of the search in order, any case. Better matches first; equal ones keep their order. A blank search offers all. */
export function matchCommands(q: string, items: Cmd[]): Cmd[] {
  const n = q.trim().toLowerCase();
  if (!n) return items;
  return items.map((c, i) => ({ c, i, r: rank(n, c.label) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}
