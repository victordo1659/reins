import type { Side } from './Activity.js';

const SIDES: readonly string[] = ['sessions', 'playbooks', 'agents', 'memory'];
/** The editor tabs of the playbook side, as the app's own `Tab` ids; the address `t` holds one of them (never the word the pack uses for a kind). */
const TABS = ['blocks', 'text'] as const;
type EditorTab = (typeof TABS)[number];

/** The session (`s`), the side (`v`), the Changes view (`c`: a point id, 'folder' or a board row key), the editor tab of a playbook (`t`: blocks or text) and the front door (`v=start`) the address names; a side the app does not have counts as none. */
export function readView(hash: string): { s: string | null; v: Side | null; c: string | null; t: EditorTab | null; start: boolean } {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const v = h.get('v');
  return { s: h.get('s'), v: v !== null && SIDES.includes(v) ? (v as Side) : null, c: h.get('c'), t: TABS.find((x) => x === h.get('t')) ?? null, start: v === 'start' };
}

/** The address with this side and session: session first, side second, then `c` and `t` when given; every other part (the token) as it was. With no session given the address's own stays. With `more.start` the address holds `v=start` in place of the side. An old `c` and `t` are dropped unless `more` gives them. */
export function writeView(hash: string, s: string | null, v: Side, more: { c?: string; t?: EditorTab; start?: true } = {}): string {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const keep = s ?? h.get('s');
  for (const k of ['s', 'v', 'c', 't']) h.delete(k);
  return new URLSearchParams([...(keep === null ? [] : [['s', keep]]), ['v', more.start ? 'start' : v], ...(more.c === undefined ? [] : [['c', more.c]]), ...(more.t === undefined ? [] : [['t', more.t]]), ...h]).toString();
}