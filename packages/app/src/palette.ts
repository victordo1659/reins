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

/** `/` or `#` at a word start opens the popup; the name is matched by prefix only. Commands and playbooks need the trigger first in the box. */
export function paletteFor(text: string, caret: number, items: Item[]): Picker | null {
  const before = text.slice(0, caret);
  const m = /(?:^|\s)[/#]([a-z0-9-]*)$/i.exec(before);
  if (!m) return null;
  const first = before.slice(0, before.length - m[1]!.length - 1).trim() === '';
  const q = m[1]!.toLowerCase();
  const matches = grouped(items.filter((i) => i.name.startsWith(q) && (first || i.chip !== undefined)));
  return matches.length ? { start: caret - m[1]!.length - 1, end: caret, matches } : null;
}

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
