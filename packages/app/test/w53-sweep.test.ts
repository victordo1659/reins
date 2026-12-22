// W53 T12: the sweep. Dates and repeats in plain words, one short money figure, the Mods order, the "Suggested" line.
import { describe, it, expect } from 'vitest';
import { whenWords } from '../src/elapsed.js';
import { noteWords } from '../src/rows/note.js';
import { scheduleWords } from '../src/SchedulePage.js';
import { cardsOf, installedSections } from '../src/store.js';
import type { ModRow } from '../src/providersStatus.js';
import { spentWords } from '../src/unknown.js';

const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day, 18, 49).getTime();
const NOW = new Date(2026, 11, 22, 18, 0).getTime();   // a Tuesday

describe('whenWords', () => {
  it('says today, tomorrow and yesterday, a weekday within a week, else day and month', () => {
    expect([at(12, 22), at(12, 23), at(12, 21)].map((t) => whenWords(t, NOW))).toEqual(['today 18:49', 'tomorrow 18:49', 'yesterday 18:49']);
    expect(whenWords(at(12, 29), NOW)).toBe('Tue 18:49');
    expect(whenWords(at(12, 30), NOW)).toBe('30 Dec 18:49');
    expect(whenWords(at(12, 19), NOW)).toBe('Sat 18:49');
    expect(whenWords(at(12, 15), NOW)).toBe('15 Dec 18:49');   // a week back is not "Tue": that reads as today
    expect(whenWords(at(12, 1, 2027), NOW)).toBe('1 Dec 2027 18:49');
  });
});

describe('scheduleWords', () => {
  it('turns whole days and weeks into words; only other numbers of hours stay hours', () => {
    expect(['every 168h', 'every 336h', 'every 24h', 'every 48h', 'every 1h', 'every 5h', 'every 30m', 'every 7d'].map(scheduleWords))
      .toEqual(['Every week', 'Every 2 weeks', 'Every day', 'Every 2 days', 'Every hour', 'Every 5 hours', 'Every 30 minutes', 'Every week']);
    expect(scheduleWords('0 9 * * 1-5')).toBe('At 09:00 on weekdays');
    expect(scheduleWords('30m')).toBe('Once, in 30 minutes');
  });
});

describe('spentWords', () => {
  it('is nothing for nothing spent, and never rounds a real cost to nothing', () => {
    expect([spentWords(0), spentWords(0.0001), spentWords(0.042), spentWords(0, true)]).toEqual(['', '<$0.001', '$0.042', 'cost not reported']);
  });
});

describe('the Suggested line', () => {
  it('names the kind and the name, not the inside id', () => {
    expect(noteWords('Suggested: playbook:upload-retry.')).toBe('Suggested playbook: upload-retry.');
    expect(noteWords('Suggested: skill:pdf, mcp:mcp__zmcp__echo.')).toBe('Suggested: skill pdf, tool mcp__zmcp__echo.');
    expect(noteWords('A hook said no.')).toBe('A hook said no.');
  });
});

describe('the Installed list of Mods', () => {
  const row = (id: string, over: Partial<ModRow> = {}): ModRow => ({ id, kind: 'provider', label: id, enabled: true, bundled: true, source: 'bundled', problems: [], requires: [], manifest: { models: [] }, ...over });
  const kinds = [{ id: 'provider', label: 'Providers' }, { id: 'tool', label: 'Agent tools' }, { id: 'mcp', label: 'MCP servers' }];
  const cards = cardsOf([
    row('wire', { manifest: {} }),
    row('local'),
    row('signin', { manifest: { models: [], auth: { login: [{ authorize: 'x' }] } } }),
    row('web', { kind: 'tool' }),
    row('need', { kind: 'tool', required: true }),
    row('mine', { kind: 'mcp', bundled: false, source: 'custom' }),
  ], []);

  it('puts what a person logs in to or added first, and what Reins cannot run without last under its own title', () => {
    expect(installedSections(cards, kinds).map((s) => [s.label, s.cards.map((c) => c.id)])).toEqual([
      ['Providers', ['signin', 'local']], ['MCP servers', ['mine']], ['Agent tools', ['web']], ['Needed by Reins', ['wire', 'need']],
    ]);
  });
});
