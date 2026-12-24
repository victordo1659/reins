import type { Tag } from '@reins/server/tags.js';
import type { Item } from '@reins/server/palette.js';

/** The window event /new raises; the app opens its folder chooser, as Ctrl+O does. */
export const NEW_CHAT = 'reins-new-chat';

export interface Chip { name: string; kind: 'tags' | 'skills'; arg?: string }
export interface Picker { start: number; end: number; matches: Item[] }

/** The items in groups: each category once, in the order the list first shows it. */
export const grouped = (items: Item[]): Item[] => {
  const cats = [...new Set(items.map((i) => i.category))];
  return cats.flatMap((c) => items.filter((i) => i.category === c));
};

export const RECENT_MAX = 20;
export const GROUP_MAX = 5;
const RECENT_KEY = 'reins.recent';

/** What the popup remembers an item by. */
export const recentKey = (i: Item) => `${i.category}:${i.name}`;

/** The picked keys, newest first, each once, at most RECENT_MAX. */
export const pushRecent = (list: string[], key: string): string[] => [key, ...list.filter((k) => k !== key)].slice(0, RECENT_MAX);

export const readRecent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(0, RECENT_MAX) : []; } catch { return []; }
};
export const writeRecent = (list: string[]) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage is off: no memory of picks */ } };

/** 0 name prefix, 1 name contains, 2 description contains, else no match. A `.` or `_` at the end is looked for in names only: "see #12." is the end of a sentence. */
const rank = (i: Item, q: string) => { const name = i.name.toLowerCase(); return name.startsWith(q) ? 0 : name.includes(q) ? 1 : !/[._]$/.test(q) && i.line.toLowerCase().includes(q) ? 2 : 3; };

/** A `/` or `#` word at the end of the text: what the popup opens on. A playbook is named by its file, so capitals, `.`, `_` and letters of any language count. */
export const TRIGGER = /(?:^|\s)[/#]([\p{L}\p{M}\p{N}._-]*)$/u;

/**
 * `/` or `#` at a word start opens the popup. The name and the description are matched anywhere, case-insensitive; the order is name prefix, name contains,
 * description contains, a recent pick first among equals. A bare trigger shows the recent picks first under "Recent". Commands and playbooks need the trigger first in the box.
 */
export function paletteFor(text: string, caret: number, items: Item[], recent: string[] = []): Picker | null {
  const before = text.slice(0, caret);
  const m = TRIGGER.exec(before);
  if (!m) return null;
  const first = before.slice(0, before.length - m[1]!.length - 1).trim() === '';
  const q = m[1]!.toLowerCase();
  const seen = (i: Item) => { const n = recent.indexOf(recentKey(i)); return n < 0 ? Infinity : n; };
  const pool = items.filter((i) => first || i.chip !== undefined);
  let list: Item[];
  if (q === '') {
    const mine = pool.filter((i) => seen(i) < Infinity).sort((a, b) => seen(a) - seen(b));
    list = [...mine.map((i) => ({ ...i, category: 'Recent' })), ...pool.filter((i) => seen(i) === Infinity)];
  } else {
    list = pool.map((i, n) => ({ i, n, r: rank(i, q) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r || seen(a.i) - seen(b.i) || a.n - b.n).map((x) => x.i);
  }
  const matches = grouped(list);
  return matches.length ? { start: caret - m[1]!.length - 1, end: caret, matches } : null;
}

/** One line of the popup: a group head, an item, or the "N more" of a group cut at GROUP_MAX. */
export type Row = { head: string; n: number; folded: boolean } | { item: Item } | { more: string; n: number };

/** The popup's lines: each group shows at most `max` items and a "more" line; a folded group shows its head only. */
export function rowsOf(matches: Item[], open: ReadonlySet<string>, folded: ReadonlySet<string>, max = GROUP_MAX): Row[] {
  const rows: Row[] = [];
  for (const cat of new Set(matches.map((i) => i.category))) {
    const all = matches.filter((i) => i.category === cat);
    rows.push({ head: cat, n: all.length, folded: folded.has(cat) });
    if (folded.has(cat)) continue;
    const shown = open.has(cat) ? all : all.slice(0, max);
    rows.push(...shown.map((item) => ({ item })));
    if (shown.length < all.length) rows.push({ more: cat, n: all.length - shown.length });
  }
  return rows;
}

/** The lines the arrow keys walk: items and "more" lines, not heads. */
export const walkable = (rows: Row[]) => rows.filter((r): r is Exclude<Row, { head: string }> => !('head' in r));

export function takeTag(text: string, at: { start: number; end: number }): { text: string; caret: number } {
  const from = text[at.start - 1] === ' ' ? at.start - 1 : at.start;
  return { text: text.slice(0, from) + text.slice(at.end), caret: from };
}

/** What a pick does to the box: a chip item is taken out of the text (it becomes a chip); a call or open item becomes `/name ` at the start. */
export function pickText(text: string, at: { start: number; end: number }, item: Item): { text: string; caret: number; chip: boolean } {
  if (item.chip) return { ...takeTag(text, at), chip: true };
  const head = `/${item.name} `;
  return { text: head + text.slice(at.end).trimStart(), caret: head.length, chip: false };
}

/** The `tags` and `skills` a message posts: an empty list is left out. */
export function chipsToSend(chips: Chip[]): { tags?: Tag[]; skills?: string[] } {
  const tags = chips.filter((c) => c.kind === 'tags').map((c): Tag => { const arg = c.arg?.trim(); return arg ? { tag: c.name, arg } : { tag: c.name }; });
  const skills = chips.filter((c) => c.kind === 'skills').map((c) => c.name);
  return { ...(tags.length ? { tags } : {}), ...(skills.length ? { skills } : {}) };
}

export const missingArg = (chips: Chip[], items: Item[]) =>
  chips.find((c) => c.kind === 'tags' && items.find((t) => t.name === c.name && t.chip === 'tags')?.argRequired && !c.arg?.trim())?.name ?? null;

/** The view a box that starts with /name opens (an item with open), if any: the app opens it and posts nothing; every other / message is posted as typed. */
export const openOf = (text: string, items: Item[]): string | undefined => {
  const word = /^\/([^\s/]+)(?:\s|$)/.exec(text.trim())?.[1];
  return word === undefined ? undefined : items.find((i) => i.name === word && i.open !== undefined)?.open;
};
