import { describe, expect, it } from 'vitest';
import type { Sums, UsageReport } from '@reins/server/usage-types.js';
import { axisTop, axisWords, byModel, columns, costText, dayList, noteLines, sumOf, tokenText, tokensOf } from '../src/usageReport.js';

const sums = (o: Partial<Sums> = {}): Sums => ({ calls: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, noTokens: 0, noCost: 0, ...o });
const report = (o: Partial<UsageReport> = {}): UsageReport => ({ from: '2026-12-16', to: '2026-12-22', days: [], who: [], chats: [], chatCount: 0, unsure: 0, unread: 0, ...o });
const day = (d: string, model: string, o: Partial<Sums> = {}) => ({ ...sums(o), day: d, model, label: model.toUpperCase() });

describe('the axis', () => {
  it.each([[0, 1], [1, 1], [7, 10], [1_200_000, 2_000_000], [0.004, 0.005]])('the top for %s is %s', (max, top) => {
    expect(axisTop(max)).toBe(top);
  });
  it('the labels never round a half step away', () => {
    expect([axisWords(0), axisWords(2500), axisWords(5000), axisWords(1_000_000), axisWords(2_500_000), axisWords(0.5)]).toEqual(['0', '2.5k', '5k', '1M', '2.5M', '0.5']);
  });
});

describe('sums', () => {
  it('tokens are input, output, cache read and cache write', () => {
    expect(tokensOf(sums({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }))).toBe(10);
    expect(sumOf([sums({ input: 1, cost: 2 }), sums({ input: 3, noCost: 1 })])).toEqual(sums({ calls: 2, input: 4, cost: 2, noCost: 1 }));
  });
  it('says At least and Not known for unknown costs, never $0', () => {
    expect(costText(sums({ calls: 3, cost: 12.4, noCost: 1 }))).toBe('At least $12.40');
    expect(costText(sums({ calls: 2, noCost: 2 }))).toBe('Not known');
    expect(costText(sums({ calls: 2, noCost: 1 }))).toBe('Not known');
    expect(costText(sums({ cost: 1.5 }))).toBe('$1.50');
    // two decimals from a cent up, "$0.00" only for nothing, more digits under a cent
    expect([0.909, 5.5912, 0.01, 0.009999999999999998, 0.0042, 0.00001, 0].map((cost) => costText(sums({ cost })))).toEqual(['$0.91', '$5.59', '$0.01', '$0.01', '$0.0042', '<$0.0001', '$0.00']);
    expect(tokenText(sums({ calls: 2, input: 5000, noTokens: 1 }))).toBe('At least 5k');
    expect(tokenText(sums({ calls: 2, noTokens: 2 }))).toBe('Not known');
  });
});

describe('the days and the columns', () => {
  it('has every day of the range, also with no calls, across a month end', () => {
    expect(dayList('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    const c = columns(report({ days: [day('2026-12-20', 'a', { input: 7 })] }));
    expect(c.days.map((d) => d.day)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
    expect(c.days.map((d) => tokensOf(d.total))).toEqual([0, 0, 0, 0, 7, 0, 0]);
    expect(c.top).toBe(10);
  });
  it('seven models give six colours and Other models with the right sum; eight add up in it', () => {
    const rows = 'abcdefgh'.split('').map((m, i) => day('2026-12-20', m, { input: 100 - i }));
    const seven = columns(report({ days: rows.slice(0, 7) }));
    expect(seven.series.map((s) => s.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'Other models']);
    expect(seven.series.map((s) => s.colour)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(tokensOf(seven.days[4]!.parts[6]!)).toBe(94);
    expect(tokensOf(columns(report({ days: rows })).days[4]!.parts[6]!)).toBe(94 + 93);
    expect(columns(report({ days: rows.slice(0, 6) })).series.map((s) => s.label)).not.toContain('Other models');
  });
  it('by model adds the days of a model together', () => {
    expect(byModel(report({ days: [day('2026-12-20', 'a', { input: 1 }), day('2026-12-21', 'a', { input: 2 }), day('2026-12-21', 'b', { input: 9 })] })).map((m) => [m.label, m.calls, m.input])).toEqual([['B', 1, 9], ['A', 2, 3]]);
  });
});

describe('the lines under the numbers', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  it('says each thing that is left out or not sure', () => {
    const r = report({ days: [day('2026-12-20', 'a', { calls: 9, noCost: 3, noTokens: 2 })], unsure: 13, unread: 1, catalogAt: now - 3 * 3_600_000 });
    expect(noteLines(r, now)).toEqual([
      '3 calls have no known price, so they are not in the cost.',
      '2 calls did not report their tokens.',
      '13 older calls have no saved time. Their day is a guess.',
      '1 chat file could not be read, so its calls are missing.',
      'Prices checked 3 hours ago.',
      'Replies you stopped are not in these numbers.',
      'Pictures, voice and other paid tools are not in these numbers.',
    ]);
  });
  it('uses the singular, and says nothing that does not apply', () => {
    const r = report({ days: [day('2026-12-20', 'a', { noCost: 1, noTokens: 1 })], unsure: 1, unread: 2, catalogAt: now - 60_000 });
    expect(noteLines(r, now).slice(0, 5)).toEqual([
      '1 call has no known price, so it is not in the cost.',
      '1 call did not report its tokens.',
      '1 older call has no saved time. Its day is a guess.',
      '2 chat files could not be read, so their calls are missing.',
      'Prices checked 1 minute ago.',
    ]);
    expect(noteLines(report(), now)).toEqual(['Replies you stopped are not in these numbers.', 'Pictures, voice and other paid tools are not in these numbers.']);
  });
});
