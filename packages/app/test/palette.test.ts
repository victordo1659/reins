import { describe, it, expect } from 'vitest';
import type { Item } from '@reins/server/palette.js';
import { chipsToSend, grouped, missingArg, openOf, paletteFor, pickText, takeTag, type Chip } from '../src/palette.js';

const items: Item[] = [
  { name: 'stop', line: 'Stop the agent now', category: 'Chat', call: { action: 'card' } },
  { name: 'compress', line: 'Shorten this tmp history', category: 'Chat', call: { action: 'compress' } },
  { name: 'mods', line: 'Open the Marketplace', category: 'App', open: 'marketplace' },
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

  it('matches the name prefix only: a word of the line does not match', () => {
    expect(names(paletteFor('/re', 3, items))).toEqual(['release-notes', 'read-only']);
    expect(paletteFor('/tmp', 4, items)).toBeNull();
    expect(paletteFor('fix /tmp', 8, items)).toBeNull();
    expect(paletteFor('/Marketplace', 12, items)).toBeNull();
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
