import { close, open, readTabs } from './tabs.js';

/** The chat panes: a tree of row and column splits, at most four panes. Pure; kept in storage under `reins-layout` (see `windowStore`). */
export const LAYOUT_KEY = 'reins-layout';
export const MAX_PANES = 4;
export const MIN_AT = 15;
export const MAX_AT = 85;

export type Node = { pane: string } | { dir: 'row' | 'col'; at: number; a: Node; b: Node };
export type Pane = { tabs: string[]; active: string | null };
export type Layout = { v: 1; root: Node; panes: Record<string, Pane>; focus: string };
export type Side = 'left' | 'right' | 'top' | 'bottom' | 'center';
export type Rect = { x: number; y: number; w: number; h: number };
export type Bar = { path: string; dir: 'row' | 'col'; at: number; x: number; y: number; w: number; h: number };

const isPane = (n: Node): n is { pane: string } => 'pane' in n;
const clamp = (at: number): number => Math.min(MAX_AT, Math.max(MIN_AT, at));

/** One pane holding `tabs`. */
export const one = (tabs: string[], active: string | null): Layout => ({ v: 1, root: { pane: 'p1' }, panes: { p1: { tabs, active } }, focus: 'p1' });

const leaves = (n: Node): string[] => (isPane(n) ? [n.pane] : [...leaves(n.a), ...leaves(n.b)]);

/** Pane ids in reading order: depth first, a before b. */
export const order = (l: Layout): string[] => leaves(l.root);

export const paneOf = (l: Layout, id: string): string | null => order(l).find((p) => l.panes[p]!.tabs.includes(id)) ?? null;

export const focusPane = (l: Layout, p: string): Layout => (l.focus === p || !l.panes[p] ? l : { ...l, focus: p });

const withPane = (l: Layout, p: string, pane: Pane): Layout => ({ ...l, panes: { ...l.panes, [p]: pane } });

/** Opens `id` in the focused pane after `after`. A chat already in a pane focuses that pane instead (never two copies). */
export const openIn = (l: Layout, id: string, after?: string | null): Layout => {
  const at = paneOf(l, id);
  if (at) {
    const p = l.panes[at]!;
    return at === l.focus && p.active === id ? l : { ...withPane(l, at, { ...p, active: id }), focus: at };
  }
  const p = l.panes[l.focus]!;
  return withPane(l, l.focus, { tabs: open(p.tabs, id, after), active: id });
};

/** The tree without pane `p`; its sibling takes the parent's place. */
const drop = (n: Node, p: string, out: { sibling?: Node }): Node => {
  if (isPane(n)) return n;
  if (isPane(n.a) && n.a.pane === p) { out.sibling = n.b; return n.b; }
  if (isPane(n.b) && n.b.pane === p) { out.sibling = n.a; return n.a; }
  return { ...n, a: drop(n.a, p, out), b: drop(n.b, p, out) };
};

/** Removes pane `p` (never the last one). The focus moves to the first leaf of its sibling when `p` had it. */
const removePane = (l: Layout, p: string): Layout => {
  if (order(l).length < 2) return l;
  const out: { sibling?: Node } = {};
  const root = drop(l.root, p, out);
  const { [p]: _gone, ...panes } = l.panes;
  return { ...l, root, panes, focus: l.focus === p ? leaves(out.sibling!)[0]! : l.focus };
};

const shown = (l: Layout): string | null => l.panes[l.focus]!.active;

/** Takes `id` out of pane `p`; the pane's next tab is chosen with tabs.close. */
const takeOut = (l: Layout, p: string, id: string): Layout => {
  const pane = l.panes[p]!;
  const c = close(pane.tabs, id);
  return withPane(l, p, { tabs: c.list, active: pane.active === id ? c.show : pane.active });
};

/** Closes `id` in pane `p`. An emptied pane goes away (unless it is the only one). `show` is the focused pane's active tab after. */
export const closeIn = (l: Layout, p: string, id: string): { layout: Layout; show: string | null } => {
  if (!l.panes[p]?.tabs.includes(id)) return { layout: l, show: shown(l) };
  let n = takeOut(l, p, id);
  if (!n.panes[p]!.tabs.length) n = removePane(n, p);
  return { layout: n, show: shown(n) };
};

const grow = (n: Node, target: string, make: (leaf: Node) => Node): Node =>
  isPane(n) ? (n.pane === target ? make(n) : n) : { ...n, a: grow(n.a, target, make), b: grow(n.b, target, make) };

const newPaneId = (l: Layout): string => { let i = 1; while (l.panes[`p${i}`]) i++; return `p${i}`; };

/** Puts `id` in a new pane on `side` of `target`. Refused at four panes, for the centre, and for a pane's only tab. A chat in no pane (from the side list) just opens there. */
export const split = (l: Layout, target: string, side: Side, id: string): Layout => {
  const from = paneOf(l, id);
  if (!l.panes[target] || side === 'center' || order(l).length >= MAX_PANES) return l;
  if (from === target && l.panes[target]!.tabs.length < 2) return l;
  let n = l;
  if (from) {
    n = takeOut(l, from, id);
    if (!n.panes[from]!.tabs.length) n = removePane(n, from);
  }
  const p = newPaneId(n);
  const dir = side === 'left' || side === 'right' ? 'row' : 'col';
  const fresh: Node = { pane: p };
  const root = grow(n.root, target, (leaf) => (side === 'left' || side === 'top' ? { dir, at: 50, a: fresh, b: leaf } : { dir, at: 50, a: leaf, b: fresh }));
  return { ...n, root, panes: { ...n.panes, [p]: { tabs: [id], active: id } }, focus: p };
};

/** Moves `id` to the end of pane `to`, active and focused. A chat in no pane is added. */
export const move = (l: Layout, id: string, to: string): Layout => {
  const from = paneOf(l, id);
  if (!l.panes[to]) return l;
  let n = l;
  if (from) {
    n = takeOut(l, from, id);
    if (!n.panes[from]!.tabs.length && from !== to) n = removePane(n, from);
  }
  const t = n.panes[to]!;
  return { ...withPane(n, to, { tabs: [...t.tabs, id], active: id }), focus: to };
};

/** Sets the split at `path` (a string of a/b steps, '' for the root) to `at` percent, kept within 15..85. */
export const resize = (l: Layout, path: string, at: number): Layout => {
  const go = (n: Node, i: number): Node | null => {
    if (isPane(n)) return null;
    if (i === path.length) return clamp(at) === n.at ? null : { ...n, at: clamp(at) };
    const c = path[i];
    if (c !== 'a' && c !== 'b') return null;
    const r = go(n[c], i + 1);
    return r ? { ...n, [c]: r } : null;
  };
  const root = go(l.root, 0);
  return root ? { ...l, root } : l;
};

/** Drops chats that are gone, then emptied panes (keeping one), and fixes the actives and the focus. */
export const prune = (l: Layout, live: string[]): Layout => {
  let n = l;
  for (const p of order(l)) {
    const pane = n.panes[p]!;
    const tabs = pane.tabs.filter((x) => live.includes(x));
    if (tabs.length !== pane.tabs.length) n = withPane(n, p, { tabs, active: pane.active && tabs.includes(pane.active) ? pane.active : (tabs[0] ?? null) });
  }
  for (const p of order(l)) if (!n.panes[p]!.tabs.length) n = removePane(n, p);
  return n;
};

/** All chats in one pane, in reading order. The focused pane stays. */
export const join = (l: Layout): Layout => {
  if (order(l).length < 2) return l;
  const f = l.panes[l.focus]!;
  return { v: 1, root: { pane: l.focus }, focus: l.focus, panes: { [l.focus]: { tabs: order(l).flatMap((p) => l.panes[p]!.tabs), active: f.active } } };
};

/** Where in `rect` a drop at `pt` lands. The nearest edge within 30 % wins; `center` when that axis has no room or the panes are at the maximum. */
export const dropSide = (rect: Rect, pt: { x: number; y: number }, room: { x: boolean; y: boolean }, max: boolean): Side => {
  if (max) return 'center';
  const fx = (pt.x - rect.x) / rect.w;
  const fy = (pt.y - rect.y) / rect.h;
  const c: [Side, number][] = [];
  if (room.x) c.push(['left', fx], ['right', 1 - fx]);
  if (room.y) c.push(['top', fy], ['bottom', 1 - fy]);
  const best = c.filter(([, d]) => d < 0.3).sort((a, b) => a[1] - b[1])[0];
  return best ? best[0] : 'center';
};

/** Each pane's and each bar's place in percent of the whole area. */
export const rects = (l: Layout): { panes: Record<string, Rect>; bars: Bar[] } => {
  const panes: Record<string, Rect> = {};
  const bars: Bar[] = [];
  const go = (n: Node, r: Rect, path: string): void => {
    if (isPane(n)) { panes[n.pane] = r; return; }
    if (n.dir === 'row') {
      const w = (r.w * n.at) / 100;
      bars.push({ path, dir: 'row', at: n.at, x: r.x + w, y: r.y, w: 0, h: r.h });
      go(n.a, { ...r, w }, path + 'a');
      go(n.b, { ...r, x: r.x + w, w: r.w - w }, path + 'b');
    } else {
      const h = (r.h * n.at) / 100;
      bars.push({ path, dir: 'col', at: n.at, x: r.x, y: r.y + h, w: r.w, h: 0 });
      go(n.a, { ...r, h }, path + 'a');
      go(n.b, { ...r, y: r.y + h, h: r.h - h }, path + 'b');
    }
  };
  go(l.root, { x: 0, y: 0, w: 100, h: 100 }, '');
  return { panes, bars };
};

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * W59: each window keeps its own copy in `tab` (sessionStorage); `shared` (localStorage) is what a new window starts from.
 * `own` is the chat of a window opened for one chat (`w=1`): it starts with that chat alone and never writes `shared`.
 */
export const windowStore = (tab: Store, shared: Store, own: string | null): Store => ({
  getItem: (k) => tab.getItem(k) ?? (own === null ? shared.getItem(k) : k === LAYOUT_KEY ? JSON.stringify(one([own], own)) : null),
  setItem: (k, v) => { tab.setItem(k, v); if (own === null) shared.setItem(k, v); },
});

const str = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const readNode = (v: unknown, seen: string[]): Node | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.pane === 'string') { if (seen.includes(o.pane) || seen.length >= MAX_PANES) return null; seen.push(o.pane); return { pane: o.pane }; }
  if ((o.dir !== 'row' && o.dir !== 'col') || typeof o.at !== 'number' || !Number.isFinite(o.at)) return null;
  const a = readNode(o.a, seen);
  const b = a && readNode(o.b, seen);
  return a && b ? { dir: o.dir, at: clamp(o.at), a, b } : null;
};

/** The saved layout. Missing or unusable: one pane with the W42 tabs from `reins-tabs`. */
export const readLayout = (s: Store): Layout => {
  const old = (): Layout => one(readTabs(s), null);
  try {
    const raw = s.getItem(LAYOUT_KEY);
    if (raw == null) return old();
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || v.v !== 1 || !v.panes || typeof v.panes !== 'object' || typeof v.focus !== 'string') return old();
    const seen: string[] = [];
    const root = readNode(v.root, seen);
    const src = v.panes as Record<string, unknown>;
    if (!root || Object.keys(src).length !== seen.length || !seen.every((p) => p in src) || !seen.includes(v.focus)) return old();
    const taken = new Set<string>();
    const panes: Record<string, Pane> = {};
    for (const p of seen) {
      const raw = src[p] as { tabs?: unknown; active?: unknown } | null;
      const tabs = str(raw?.tabs).filter((x) => !taken.has(x) && taken.add(x));
      panes[p] = { tabs, active: typeof raw?.active === 'string' && tabs.includes(raw.active) ? raw.active : (tabs[0] ?? null) };
    }
    return { v: 1, root, panes, focus: v.focus };
  } catch { return old(); }
};

/** Saves the layout. Returns the error when the write fails, so the caller can show it. */
export const writeLayout = (s: Store, l: Layout): Error | undefined => {
  try { s.setItem(LAYOUT_KEY, JSON.stringify(l)); return undefined; } catch (e) { return e instanceof Error ? e : new Error(String(e)); }
};
