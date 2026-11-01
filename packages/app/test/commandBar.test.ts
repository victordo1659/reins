import { describe, it, expect } from 'vitest';
import { matchCommands, type Cmd } from '../src/commandBar.js';

const cmd = (label: string, group = 'Actions'): Cmd => ({ id: label, group, label, run: () => {} });
const labels = (q: string, items: Cmd[]) => matchCommands(q, items).map((c) => c.label);

describe('matchCommands', () => {
  const items = [cmd('New session'), cmd('Refactor the rail', 'Sessions'), cmd('bug-fix', 'Playbooks'), cmd('Use the light theme'), cmd('Agents', 'Views')];

  it('a blank search offers everything, in order', () => {
    expect(labels('', items)).toEqual(items.map((c) => c.label));
    expect(labels('   ', items)).toEqual(items.map((c) => c.label));
  });

  it('matches a subsequence in any case', () => {
    expect(labels('RFR', items)).toEqual(['Refactor the rail']);
    expect(labels('nws', items)).toEqual(['New session']);
    expect(labels('zzz', items)).toEqual([]);
  });

  it('the start of a word comes before the middle of one, before a scattered match', () => {
    expect(labels('ai', [cmd('a x i'), cmd('Rail'), cmd('Aim')])).toEqual(['Aim', 'Rail', 'a x i']);
  });

  it('keeps the given order among equal matches', () => {
    expect(labels('s', [cmd('b s'), cmd('a s')])).toEqual(['b s', 'a s']);
  });
});
