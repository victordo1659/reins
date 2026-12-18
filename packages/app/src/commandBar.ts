import type { StepKind } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { title as sessionTitle, type Sess } from './state.js';
import type { Side } from './Activity.js';

/** One line of the command bar. `run` does it; the bar closes first. */
export interface Cmd { id: string; group: string; label: string; hint?: string; run: () => void }

/** The open Playbook's "add a step", set by the code view while it is mounted; the bar offers steps only while it is set. */
export const stepHook: { add?: (kind: StepKind) => void } = {};

/** What `appCommands` reads: the state and the handlers, plain values. */
export interface AppCtx {
  sessions: Sess[]; sess: Sess | undefined; playbooks: Array<{ path: string; name: string }>;
  theme: 'dark' | 'light'; settings: boolean; side: Side;
  newChat: () => void; open: (id: string) => void; runPlaybook: (path: string) => void; flip: () => void; goSide: (s: Side) => void;
}

/** What the command bar offers. What does not apply is left out: a playbook needs an idle session, a step needs the Playbook open. */
export function appCommands(c: AppCtx): Cmd[] {
  const cmds: Cmd[] = [{ id: 'new', group: 'Actions', label: 'New chat', hint: 'Ctrl O', run: c.newChat }];
  for (const s of c.sessions) cmds.push({ id: `s:${s.id}`, group: 'Chats', label: sessionTitle(s), hint: s.cwd.split(/[\\/]/).filter(Boolean).pop(), run: () => c.open(s.id) });
  if (c.sess?.status === 'idle') for (const w of c.playbooks) cmds.push({ id: `p:${w.path}`, group: 'Playbooks', label: `Run ${w.name}`, run: () => c.runPlaybook(w.path) });
  if (stepHook.add) for (const k of Object.keys(KINDS) as StepKind[]) { const label = KINDS[k]?.card?.label; if (label) cmds.push({ id: `k:${k}`, group: 'Steps', label: `Add ${label}`, run: () => stepHook.add?.(k) }); }
  cmds.push({ id: 'theme', group: 'Actions', label: c.theme === 'dark' ? 'Use the light theme' : 'Use the dark theme', run: c.flip });
  for (const [s, label] of [['sessions', 'Chats'], ['playbooks', 'Playbooks'], ['agents', 'Agents']] as const) if (c.settings || c.side !== s) cmds.push({ id: `v:${s}`, group: 'Views', label, run: () => c.goSide(s) });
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
