import { checkFamily, menuEntries } from './families.js';
import type { ActName } from './keys.js';

export type MenuTarget = 'block' | 'loose' | 'link' | 'surface';
export type MenuCtx = { count: number; topLevel: boolean; free: boolean; isEnd: boolean; clip: boolean; ran: boolean };
export type Item = { label: string; act: ActName; hint?: string; when?: (c: MenuCtx) => boolean } | '-';

const edit: Item[] = [
  { label: 'Duplicate', act: 'duplicate', hint: 'Ctrl+D' },
  { label: 'Delete', act: 'delete', hint: 'Del' },
  '-',
];

export const MENUS: Record<MenuTarget, Item[]> = {
  block: [
    ...edit,
    { label: 'Park (leaves the playbook)', act: 'park', when: (c) => !c.free },
    { label: '', act: 'addCheck', hint: 'Alt+C', when: (c) => c.count === 1 && checkFamily() !== undefined },   // the label is the served one (itemsFor)
    '-',
    { label: 'Show in Chat', act: 'showInChat', when: (c) => c.count === 1 && c.ran },
    { label: 'Edit in Code', act: 'editInText', when: (c) => c.count === 1 },
  ],
  loose: [{ label: 'Delete', act: 'delete', hint: 'Del' }],   // Duplicate and the rest of `edit` work on a step of the file only
  link: [{ label: 'Delete link', act: 'deleteLink', hint: 'Del' }, { label: 'Edit in Code', act: 'editInText' }],
  surface: [
    { label: 'Fit view', act: 'fit', hint: 'Shift+1' },
    { label: 'Reset zoom', act: 'zoomReset', hint: 'Ctrl+0' },
  ],
};

export function itemsFor(t: MenuTarget, c: MenuCtx): Item[] {
  const out: Item[] = [];
  const family = checkFamily(), named = (i: Item): Item => (i !== '-' && i.act === 'addCheck' ? { ...i, label: `Add ${menuEntries().find((e) => e.family === family)?.label} after` } : i);
  for (const i of MENUS[t]) if (i === '-' ? out.length && out.at(-1) !== '-' : !i.when || i.when(c)) out.push(named(i));
  if (out.at(-1) === '-') out.pop();
  return out;
}
