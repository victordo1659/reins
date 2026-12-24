import { describe, it, expect } from 'vitest';
import type { Item } from '@reins/server/palette.js';
import { chipsToSend, grouped, missingArg, openOf, paletteFor, pickText, pushRecent, rowsOf, takeTag, walkable, type Chip, type Row } from '../src/palette.js';

const items: Item[] = [
  { name: 'stop', line: 'Stop the agent now', category: 'Chat', call: { action: 'card' } },
  { name: 'compress', line: 'Shorten this tmp history', category: 'Chat', call: { action: 'compress' } },
  { name: 'mods', line: 'Open Mods', category: 'App', open: 'marketplace' },
  { name: 'fix-cart', line: 'Run this saved playbook', category: 'Playbooks', call: { action: 'run' } },
  { name: 'release-notes', line: 'Write release notes', category: 'Skills', chip: 'skills' },
  { name: 'gate', line: 'Tag, after', category: 'Tags', chip: 'tags', tag: { place: 'after', enforced: true } },
  { name: 'until', line: 'Tag, wrap', category: 'Tags', chip: 'tags', arg: 'until', argRequired: true, tag: { place: 'wrap', enforced: true } },
  { name: 'read-only', line: 'Tag, attr', category: 'Tags', chip: 'tags', tag: { place: 'attr', enforced: true } },
];
const names = (m: { matches: Item[] } | null) => m?.matches.map((i) => i.name);

describe('paletteFor', () => {
  it('opens for / and # at a word start and lists every group for a bare trigger', () => {
    expect(paletteFor('/', 1, items)?.matches).toHaveLength(8);
    expect(paletteFor('#', 1, items)?.matches).toHaveLength(8);
    expect(paletteFor('fix #ga', 7, items)).toMatchObject({ start: 4, end: 7 });
    expect(names(paletteFor('fix #ga', 7, items))).toEqual(['gate']);
  });

  it('matches any part of the name or the description, any case: name prefix, then name contains, then description contains', () => {
    expect(names(paletteFor('/re', 3, items))).toEqual(['release-notes', 'read-only', 'compress']);   // two prefixes, then "compress" has re inside
    expect(names(paletteFor('/tmp', 4, items))).toEqual(['compress']);   // only the description has it
    expect(paletteFor('fix /tmp', 8, items)).toBeNull();               // a command needs the trigger first
    expect(names(paletteFor('/MODS', 12, items))).toEqual(['mods']);
    // name contains ("notes") ranks over description contains ("release notes" in the line of another item)
    const rk: Item[] = [
      { name: 'zeta', line: 'About the cart', category: 'Skills', chip: 'skills' },
      { name: 'my-cart', line: 'x', category: 'Skills', chip: 'skills' },
      { name: 'cart-fix', line: 'x', category: 'Skills', chip: 'skills' },
    ];
    expect(names(paletteFor('/cart', 5, rk))).toEqual(['cart-fix', 'my-cart', 'zeta']);
  });

  it('finds a name with capitals, a dot, a _ or letters of any language', () => {
    const own: Item[] = ['Release', 'v1.2_notes', 'triển-khai', '部署网站'].map((name) => ({ name, line: 'Run this saved playbook', category: 'Playbooks', call: { action: 'run' } }));
    expect(names(paletteFor('/rel', 4, own))).toEqual(['Release']);
    expect(names(paletteFor('/Release', 8, own))).toEqual(['Release']);
    expect(names(paletteFor('/v1.2_n', 7, own))).toEqual(['v1.2_notes']);
    expect(names(paletteFor('/triển', 6, own))).toEqual(['triển-khai']);
    expect(names(paletteFor('/部署', 3, own))).toEqual(['部署网站']);
    expect(pickText('/rel', paletteFor('/rel', 4, own)!, own[0]!).text).toBe('/Release ');
    expect(paletteFor('/usr/rel', 8, own)).toBeNull();   // a path stays plain text
    const tag: Item = { name: 'mode', line: 'Tag. See rule 12.', category: 'Tags', chip: 'tags' };
    expect(paletteFor('see #12.', 8, [tag])).toBeNull();   // the end of a sentence does not match a description
  });

  it('shows commands and playbooks only when the trigger is first in the box', () => {
    expect(names(paletteFor('/', 1, items))).toContain('stop');
    expect(names(paletteFor('do it /', 7, items))).toEqual(['release-notes', 'gate', 'until', 'read-only']);
    expect(paletteFor('do it /st', 9, items)).toBeNull();
  });

  it('stays closed mid-word, away from a trigger, and after a finished word', () => {
    expect(paletteFor('C#', 2, items)).toBeNull();
    expect(paletteFor('a/b', 3, items)).toBeNull();
    expect(paletteFor('fix #12', 7, items)).toBeNull();
    expect(paletteFor('plain text', 5, items)).toBeNull();
    expect(paletteFor('#gate done', 10, items)).toBeNull();
  });

  it('lists the matches grouped by category, in the order the list first shows each', () => {
    const mixed: Item[] = [items[0]!, items[2]!, items[1]!];
    expect(grouped(mixed).map((i) => i.name)).toEqual(['stop', 'compress', 'mods']);
  });
});

describe('recent picks', () => {
  it('keeps the newest 20, each once, newest first', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    const many = Array.from({ length: 25 }, (_, n) => `k${n}`).reduce<string[]>((l, k) => pushRecent(l, k), []);
    expect(many).toHaveLength(20);
    expect(many[0]).toBe('k24');
  });

  it('a bare trigger lists them first under Recent, newest first, and not again in their own group', () => {
    const m = paletteFor('/', 1, items, ['Tags:gate', 'Chat:stop'])!.matches;
    expect(m.slice(0, 2).map((i) => [i.category, i.name])).toEqual([['Recent', 'gate'], ['Recent', 'stop']]);
    expect(m.filter((i) => i.name === 'gate')).toHaveLength(1);
    expect(m).toHaveLength(8);
  });

  it('a recent item that the trigger position hides stays hidden', () => {
    expect(names(paletteFor('do it /', 7, items, ['Chat:stop']))).not.toContain('stop');
  });

  it('with a query a recent item ranks first among equals, never over a better match', () => {
    expect(names(paletteFor('/re', 3, items, ['Tags:read-only']))).toEqual(['read-only', 'release-notes', 'compress']);
    expect(names(paletteFor('/re', 3, items, ['Chat:compress']))).toEqual(['release-notes', 'read-only', 'compress']);
  });
});

describe('collapse', () => {
  const many: Item[] = Array.from({ length: 8 }, (_, n) => ({ name: `s${n}`, line: 'x', category: 'Skills', chip: 'skills' as const }));
  const all = [...many, ...items.filter((i) => i.category === 'Chat')];
  const kinds = (rows: Row[]) => rows.map((r) => ('head' in r ? `# ${r.head}${r.folded ? ' folded' : ''}` : 'more' in r ? `+${r.n}` : r.item.name));

  it('shows 5 rows of a group and "N more"', () => {
    expect(kinds(rowsOf(grouped(all), new Set(), new Set()))).toEqual(['# Skills', 's0', 's1', 's2', 's3', 's4', '+3', '# Chat', 'stop', 'compress']);
  });

  it('opening a group shows all of it; folding shows its head only', () => {
    expect(kinds(rowsOf(grouped(all), new Set(['Skills']), new Set()))).toContain('s7');
    expect(kinds(rowsOf(grouped(all), new Set(), new Set(['Skills'])))).toEqual(['# Skills folded', '# Chat', 'stop', 'compress']);
  });

  it('the arrow keys walk items and "more" lines, not heads', () => {
    expect(walkable(rowsOf(grouped(all), new Set(), new Set()))).toHaveLength(5 + 1 + 2);
    expect(walkable(rowsOf(grouped(all), new Set(), new Set(['Skills', 'Chat'])))).toHaveLength(0);
  });
});

describe('pick', () => {
  it('a call or open item puts /name and a space at the start of the box', () => {
    const at = paletteFor('/fi', 3, items)!;
    expect(pickText('/fi', at, items.find((i) => i.name === 'fix-cart')!)).toEqual({ text: '/fix-cart ', caret: 10, chip: false });
    const mid = paletteFor('/mo more', 3, items)!;
    expect(pickText('/mo more', { ...mid, end: 3 }, items.find((i) => i.name === 'mods')!)).toEqual({ text: '/mods more', caret: 6, chip: false });
  });

  it('a skill or a tag item becomes a chip and leaves the rest of the text', () => {
    const at = paletteFor('fix #ga now', 7, items)!;
    expect(pickText('fix #ga now', at, items.find((i) => i.name === 'gate')!)).toEqual({ text: 'fix now', caret: 3, chip: true });
    const sk = paletteFor('/rel', 4, items)!;
    expect(pickText('/rel', sk, items.find((i) => i.name === 'release-notes')!)).toEqual({ text: '', caret: 0, chip: true });
  });
});

describe('takeTag', () => {
  it('removes the trigger word and the space before it, and returns the caret', () => {
    expect(takeTag('fix #ga now', { start: 4, end: 7 })).toEqual({ text: 'fix now', caret: 3 });
    expect(takeTag('#ga', { start: 0, end: 3 })).toEqual({ text: '', caret: 0 });
    expect(takeTag('fix #ga', { start: 4, end: 7 })).toEqual({ text: 'fix', caret: 3 });
  });
});

describe('chips', () => {
  it('splits chips into tags (arg trimmed, empty left out) and skill names', () => {
    const chips: Chip[] = [{ name: 'gate', kind: 'tags' }, { name: 'until', kind: 'tags', arg: ' tests pass ' }, { name: 'x', kind: 'tags', arg: '  ' }, { name: 'release-notes', kind: 'skills' }];
    expect(chipsToSend(chips)).toEqual({
      tags: [{ tag: 'gate' }, { tag: 'until', arg: 'tests pass' }, { tag: 'x' }],
      skills: ['release-notes'],
    });
    expect(chipsToSend([])).toEqual({});
  });

  it('names the first tag chip whose required argument is empty', () => {
    expect(missingArg([{ name: 'gate', kind: 'tags' }, { name: 'until', kind: 'tags', arg: ' ' }], items)).toBe('until');
    expect(missingArg([{ name: 'until', kind: 'tags', arg: 'x' }, { name: 'read-only', kind: 'tags' }], items)).toBeNull();
    expect(missingArg([{ name: 'unknown', kind: 'tags' }], items)).toBeNull();
  });
});

describe('openOf', () => {
  it('finds the view of an open item, and nothing for a call item, a skill, a path or plain text', () => {
    expect(openOf('/mods', items)).toBe('marketplace');
    expect(openOf('  /mods  ', items)).toBe('marketplace');
    expect(openOf('/compress', items)).toBeUndefined();
    expect(openOf('/release-notes go', items)).toBeUndefined();
    expect(openOf('/mods/x', items)).toBeUndefined();
    expect(openOf('mods', items)).toBeUndefined();
  });
});
