import { describe, expect, it } from 'vitest';
import { checkFamily, menuEntries } from '../src/families.js';
import { itemsFor, MENUS, type Item, type MenuCtx } from '../src/menus.js';

const ctx = (c: Partial<MenuCtx> = {}): MenuCtx => ({ count: 1, topLevel: true, free: false, isEnd: false, clip: false, ran: false, ...c });
const acts = (items: Item[]) => items.map((i) => (i === '-' ? '-' : i.act));
const GONE = ['copy', 'cut', 'paste', 'selectAll', 'detach', 'attach', 'putEnd'];

describe('menus', () => {
  it('a block gets duplicate, delete, park, add Check and Edit in Code', () => {
    expect(acts(itemsFor('block', ctx()))).toEqual(['duplicate', 'delete', '-', 'park', 'addCheck', '-', 'editInText']);
  });
  it('Add Check names the Check family by its served menu label', () => {
    const item = itemsFor('block', ctx()).find((i) => i !== '-' && i.act === 'addCheck');
    const label = menuEntries().find((e) => e.family === checkFamily())!.label;
    expect(item).toMatchObject({ label: `Add ${label} after`, hint: 'Alt+C' });
  });
  it('Edit in Text is single only; several blocks keep the rest and the separators stay tidy', () => {
    expect(acts(itemsFor('block', ctx({ count: 3 })))).toEqual(['duplicate', 'delete', '-', 'park']);
  });
  it('a free block cannot be parked', () => {
    expect(acts(itemsFor('block', ctx({ free: true })))).not.toContain('park');
  });
  it('the items D27 removes are in no menu', () => {
    for (const t of Object.keys(MENUS) as Array<keyof typeof MENUS>) for (const c of [ctx(), ctx({ free: true }), ctx({ clip: true })]) {
      for (const a of acts(itemsFor(t, c))) expect(GONE).not.toContain(a);
    }
  });
  it('a loose block can only be deleted (Duplicate did nothing for it)', () => {
    expect(acts(itemsFor('loose', ctx()))).toEqual(['delete']);
  });
  it('a link can be deleted or opened in Text', () => {
    expect(acts(itemsFor('link', ctx()))).toEqual(['deleteLink', 'editInText']);
  });
  it('the surface offers Fit and Reset zoom', () => {
    expect(acts(itemsFor('surface', ctx()))).toEqual(['fit', 'zoomReset']);
  });
  it('Show in Chat is offered for one block that ran, before Edit in Text, and is an ActName'  , () => {
    expect(acts(itemsFor('block', ctx({ ran: true })))).toEqual(['duplicate', 'delete', '-', 'park', 'addCheck', '-', 'showInChat', 'editInText']);
    expect(acts(itemsFor('block', ctx()))).not.toContain('showInChat');
    expect(acts(itemsFor('block', ctx({ ran: true, count: 2 })))).not.toContain('showInChat');
    const item = itemsFor('block', ctx({ ran: true })).find((i) => i !== '-' && i.act === 'showInChat');
    expect(item).toMatchObject({ label: 'Show in Chat' });
  });
  it('no menu starts or ends with a separator, or has two in a row', () => {
    for (const t of Object.keys(MENUS) as Array<keyof typeof MENUS>) for (const c of [ctx(), ctx({ count: 2 }), ctx({ clip: true })]) {
      const a = acts(itemsFor(t, c));
      expect(a[0]).not.toBe('-');
      expect(a.at(-1)).not.toBe('-');
      expect(a.join(',')).not.toContain('-,-');
    }
  });
it('the words say Code, never Text', () => {
    const labels = Object.values(MENUS).flat().flatMap((i) => (i === '-' ? [] : [i.label]));
    expect(labels).toContain('Edit in Code');
    expect(labels.filter((l) => /\bText\b/.test(l))).toEqual([]);
  });
  it('a hint comes with the shortcut', () => {
    const del = itemsFor('block', ctx()).find((i) => i !== '-' && i.act === 'delete');
    expect(del).toMatchObject({ label: 'Delete', hint: 'Del' });
  });
});
