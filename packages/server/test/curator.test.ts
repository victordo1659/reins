// W4 A5: the tidy rule (curator.ts) as a pure function. `at` is a parameter, so no timers.
import { describe, expect, it } from 'vitest';
import { tidyPass } from '../src/curator.js';
import type { UsageRow } from '../src/growth-types.js';

const DAY = 86_400_000;
const AT = Date.UTC(2026, 10, 6);
const S = { staleDays: 14, hideDays: 30, notUseful: 2 };
const row = (id: string, over: Partial<UsageRow> = {}): UsageRow => ({
  store: 'k1', id, title: `note ${id}`, firstSeen: AT - 60 * DAY, recalls: 0, useful: 0, notUseful: 0, ...over,
});

describe('tidyPass', () => {
  it('ages a row by the most recent of firstSeen, lastUsed and keptAt', () => {
    const old = AT - 60 * DAY;
    const r = tidyPass([
      row('a', { firstSeen: old, lastUsed: AT - DAY }),
      row('b', { firstSeen: old, keptAt: AT - 2 * DAY }),
      row('c', { firstSeen: AT - DAY }),
    ], AT, S);
    expect(r).toEqual({ stale: [], propose: [] });
    // present case: without the recent field the same row is stale
    expect(tidyPass([row('d', { firstSeen: old })], AT, S).stale.map((x) => x.id)).toEqual(['d']);
  });

  it('marks stale at staleDays and proposes at hideDays', () => {
    const fifteen = row('s', { firstSeen: AT - 15 * DAY });
    const thirtyOne = row('p', { firstSeen: AT - 31 * DAY });
    const r = tidyPass([fifteen, thirtyOne], AT, S);
    expect(r.stale.map((x) => x.id).sort()).toEqual(['p', 's']);
    expect(r.propose).toEqual([{ row: thirtyOne, why: 'Not used for 31 days' }]);
  });

  it('uses the larger of hideDays and staleDays as the proposal age', () => {
    const ten = row('t', { firstSeen: AT - 10 * DAY });
    const short = { staleDays: 14, hideDays: 5, notUseful: 2 };
    expect(tidyPass([ten], AT, short).propose).toEqual([]);
    // present case: past the larger age, it is proposed
    const twenty = row('u', { firstSeen: AT - 20 * DAY });
    expect(tidyPass([twenty], AT, short).propose).toEqual([{ row: twenty, why: 'Not used for 20 days' }]);
  });

  it('proposes a row marked not useful, and never with a useful vote or with the rule off', () => {
    const nu = row('n', { firstSeen: AT - 2 * DAY, notUseful: 2 });
    expect(tidyPass([nu], AT, S).propose).toEqual([{ row: nu, why: 'Marked not useful 2 times' }]);
    expect(tidyPass([row('v', { firstSeen: AT - 2 * DAY, notUseful: 2, useful: 1 })], AT, S).propose).toEqual([]);
    expect(tidyPass([nu], AT, { ...S, notUseful: 0 }).propose).toEqual([]);
    expect(tidyPass([row('w', { firstSeen: AT - 2 * DAY, notUseful: 1 })], AT, S).propose).toEqual([]);
    // present case: a row with no votes is never proposed by this rule
    expect(tidyPass([row('z', { firstSeen: AT - 2 * DAY })], AT, { ...S, notUseful: 0 }).propose).toEqual([]);
  });

  it('proposes at most 25 rows, oldest first', () => {
    const many = Array.from({ length: 30 }, (_, i) => row(`m${i}`, { firstSeen: AT - (40 + i) * DAY }));
    const p = tidyPass(many, AT, S).propose;
    expect(p).toHaveLength(25);
    expect(p[0].row.id).toBe('m29');
    expect(p[24].row.id).toBe('m5');
  });

  it('does not propose a row that was just kept', () => {
    const kept = row('k', { firstSeen: AT - 60 * DAY, keptAt: AT, notUseful: 0 });
    expect(tidyPass([kept], AT, S)).toEqual({ stale: [], propose: [] });
    // present case: the same row without keptAt is proposed
    expect(tidyPass([{ ...kept, keptAt: undefined }], AT, S).propose).toHaveLength(1);
  });

  it('does not propose an undone hide on the next pass, and proposes it again after 31 days', () => {
    const undone = row('x', { firstSeen: AT - 60 * DAY, keptAt: AT });
    expect(tidyPass([undone], AT + DAY, S).propose).toEqual([]);
    // present case: after 31 days from the undo, it is proposed again
    expect(tidyPass([undone], AT + 31 * DAY, S).propose).toEqual([{ row: undone, why: 'Not used for 31 days' }]);
  });
});
