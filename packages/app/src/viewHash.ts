import type { Side } from './Sidebar.js';

const SIDES: readonly string[] = ['sessions', 'playbooks', 'agents', 'memory', 'schedule', 'running', 'files', 'inbox', 'mods', 'usage'];
/** The editor tabs of the playbook side, as the app's own `Tab` ids; the address `t` holds one of them (never the word the pack uses for a kind). */
const TABS = ['blocks', 'text'] as const;
type EditorTab = (typeof TABS)[number];

type View = { s: string | null; v: Side | null; c: string | null; t: EditorTab | null; start: boolean; set: string | null; f: string | null; d?: string };

/** The session (`s`), the side (`v`), the Changes view (`c`: a point id, 'folder' or a board row key), the open file (`f`: a path in the chat's folder), the editor tab of a playbook (`t`: blocks or text), the front door (`v=start`), the open Settings section (`set`, `all` for the list, empty counts as none) and a page's open detail (`d`) the address names; a side the app does not have counts as none. `set=mods` is an old address of the Mods page. */
export function readView(hash: string): View {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const old = h.get('set') === 'mods';
  const v = old ? 'mods' : h.get('v');
  const d = h.get('d');
  return { s: h.get('s'), v: v !== null && SIDES.includes(v) ? (v as Side) : null, c: h.get('c'), t: TABS.find((x) => x === h.get('t')) ?? null, start: v === 'start', set: old ? null : h.get('set') || null, f: h.get('f') || null, ...(d ? { d } : {}) };
}

/** The address with this side and session: session first, side second, then `c` and `t` when given, then `set`; every other part (the token) as it was. With no session given the address's own stays. With `more.start` the address holds `v=start` in place of the side. An old `c`, `t` and `set` are dropped unless `more` gives them. */
export function writeView(hash: string, s: string | null, v: Side, more: { c?: string; t?: EditorTab; start?: true; set?: string; f?: string; d?: string } = {}): string {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const keep = s ?? h.get('s');
  for (const k of ['s', 'v', 'c', 't', 'f', 'd', 'set']) h.delete(k);
  return new URLSearchParams([...(keep === null ? [] : [['s', keep]]), ['v', more.start ? 'start' : v], ...(more.c === undefined ? [] : [['c', more.c]]), ...(more.t === undefined ? [] : [['t', more.t]]), ...(more.f === undefined ? [] : [['f', more.f]]), ...(more.d === undefined ? [] : [['d', more.d]]),...(more.set === undefined ? [] : [['set', more.set]]), ...h]).toString();
}

/** The address without `set`, everything else as it was. */
export function withoutSet(hash: string): string {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  h.delete('set');
  return h.toString();
}

/** Whether a move from `at` to `to` is a new history entry. Only the side, the front door, the Changes view, the file, the open detail and the tab make one; the chat and `set` alone only replace, so Settings never makes an entry of its own. */
export const newEntry = (at: View, to: View): boolean => !(at.v === to.v && at.start === to.start && at.c === to.c && at.t === to.t && at.f === to.f && at.d === to.d);
