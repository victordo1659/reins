import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { graceOf, nextAfter, parseSchedule, periodOf, wallText, type Good } from '../src/mods/scheduler/schedule.js';

const at = (y: number, m: number, d: number, h = 0, mi = 0): number => new Date(y, m - 1, d, h, mi).getTime();
const NOW = at(2026, 12, 7, 12, 0);
const ok = (text: string, now = NOW): Good => {
  const s = parseSchedule(text, now);
  if ('error' in s) throw new Error(s.error);
  return s;
};
const mins = (ms: number): number => ms / 60_000;

describe('parseSchedule', () => {
  it('reads the four forms', () => {
    expect(ok('30m')).toEqual({ once: NOW + 30 * 60_000 });
    expect(ok('2h')).toEqual({ once: NOW + 2 * 3_600_000 });
    expect(ok('every 2h')).toEqual({ every: 2 * 3_600_000 });
    expect(ok('every 1d')).toEqual({ every: 86_400_000 });
    expect(ok('2026-12-08T09:00')).toEqual({ once: at(2026, 12, 8, 9) });
    expect('cron' in ok('0 9 * * 1-5')).toBe(true);
  });
  it('says the four forms for bad text', () => {
    for (const bad of ['soon', 'every banana', '1 2 3', '61 * * * *', '* * * * 9', 'every 0m']) {
      const s = parseSchedule(bad, NOW);
      expect('error' in s && s.error.includes('"every 2h"') && s.error.includes('2026-12-08T09:00')).toBe(true);
    }
  });
  it('refuses a repeat under a minute', () => {
    expect(parseSchedule('every 0m', NOW)).toMatchObject({ error: expect.stringContaining('shortest repeat') });
  });
  it('refuses a one-shot in the past', () => {
    expect(parseSchedule('2026-12-07T11:00', NOW)).toEqual({ error: 'That time has passed.' });
  });
});

describe('nextAfter', () => {
  it('steps */15', () => {
    const s = ok('*/15 * * * *');
    expect(nextAfter(s, at(2026, 12, 7, 12, 0))).toBe(at(2026, 12, 7, 12, 15));
    expect(nextAfter(s, at(2026, 12, 7, 12, 59))).toBe(at(2026, 12, 7, 13, 0));
  });
  it('finds weekdays at 9', () => {
    // 2026-12-07 is a Monday; 2026-12-11 is a Friday
    expect(nextAfter(ok('0 9 * * 1-5'), at(2026, 12, 11, 9, 0))).toBe(at(2026, 12, 14, 9));
  });
  it('ORs day of month and day of week when both are set', () => {
    const s = ok('0 0 1 * 0');
    expect(nextAfter(s, at(2026, 12, 7, 12))).toBe(at(2026, 12, 13)); // a Sunday, before the 1st
    expect(nextAfter(s, at(2026, 12, 27, 12))).toBe(at(2027, 1, 1)); // the 1st, a Friday
  });
  it('takes 7 as Sunday', () => {
    expect(nextAfter(ok('0 0 * * 7'), at(2026, 12, 7))).toBe(at(2026, 12, 13));
  });
  it('finds the next leap day', () => {
    expect(nextAfter(ok('0 0 29 2 *', at(2025, 3, 1)), at(2025, 3, 1))).toBeUndefined(); // 2028 is past the one-year search
    expect(nextAfter(ok('0 0 29 2 *', at(2027, 12, 1)), at(2027, 12, 1))).toBe(at(2028, 2, 29));
  });
  it('steps a repeat and ends a one-shot', () => {
    expect(nextAfter({ every: 600_000 }, NOW)).toBe(NOW + 600_000);
    expect(nextAfter({ once: NOW + 5 }, NOW)).toBe(NOW + 5);
    expect(nextAfter({ once: NOW - 5 }, NOW)).toBeUndefined();
  });
  it('skips a match whose wall-clock text was the last fire', () => {
    const s = ok('0 9 * * *');
    const t = at(2026, 12, 7, 8, 59);
    expect(nextAfter(s, t)).toBe(at(2026, 12, 7, 9));
    expect(nextAfter(s, t, wallText(at(2026, 12, 7, 9)))).toBe(at(2026, 12, 8, 9));
  });
});

describe('grace', () => {
  const g = (schedule: string, graceMinutes?: number): number => mins(graceOf({ schedule, graceMinutes }, NOW));
  it('is half the period, 2 to 120 minutes', () => {
    expect(g('every 10m')).toBe(5);
    expect(g('every 1d')).toBe(120);
    expect(g('every 2m')).toBe(2);
    expect(g('*/30 * * * *')).toBe(15);
  });
  it('floors a set value at 2', () => {
    expect(g('every 1d', 0)).toBe(2);
    expect(g('every 1d', 45)).toBe(45);
  });
  it('is 2 for a one-shot, even one long past', () => {
    expect(g('30m')).toBe(2);
    expect(g('2020-01-01T09:00', 60)).toBe(2);
  });
  it('knows the period of a cron line', () => {
    expect(mins(periodOf(ok('0 9 * * 1-5'), at(2026, 12, 7, 12)))).toBe(24 * 60); // Tue to Wed
  });
});

// The fall-back hour shows 01:xx twice. Run in a child with its own zone; the file has no imports.
describe('daylight saving', () => {
  const run = (tz: string, body: string): string =>
    execFileSync(process.execPath, ['--input-type=module', '-e', `import * as s from ${JSON.stringify(new URL('../src/mods/scheduler/schedule.ts', import.meta.url).href)};${body}`], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  const zoneMoves = run('America/New_York', 'console.log(new Date(2026, 10, 1, 1, 0).getTimezoneOffset())').trim() === '240';
  it.skipIf(!zoneMoves)('fires 0 1 * * * once on the fall-back day', () => {
    const out = run('America/New_York', `
      const sc = s.parseSchedule('0 1 * * *', 0);
      let t = new Date(2026, 9, 31, 12, 0).getTime(), last, n = 0;
      const end = new Date(2026, 10, 2, 12, 0).getTime();
      for (;;) { const f = s.nextAfter(sc, t, last); if (f === undefined || f > end) break; if (s.wallText(f).startsWith('2026-11-01')) n++; last = s.wallText(f); t = f; }
      console.log(n);`);
    expect(out.trim()).toBe('1');
  });

  /** Every fire from noon to noon, as UTC times, each one told the slot before it. */
  const fires = (cron: string, from: string, to: string): string[] => JSON.parse(run('America/New_York', `
      const sc = s.parseSchedule(${JSON.stringify(cron)}, 0), out = [];
      let t = new Date(${JSON.stringify(from)}).getTime(), last;
      const end = new Date(${JSON.stringify(to)}).getTime();
      for (;;) { const f = s.nextAfter(sc, t, last); if (f === undefined || f > end) break; out.push(new Date(f).toISOString().slice(0, 16)); last = s.wallText(f); t = f; }
      console.log(JSON.stringify(out));`)) as string[];
  it.skipIf(!zoneMoves)('a time inside the hour that is jumped over fires right after the jump', () => {
    expect(fires('30 2 * * 0', '2026-03-07T12:00', '2026-03-15T12:00')).toEqual(['2026-03-08T07:00', '2026-03-15T06:30']);
    expect(fires('0 9 * * *', '2026-03-07T12:00', '2026-03-09T12:00')).toEqual(['2026-03-08T13:00', '2026-03-09T13:00']);
  });
  it.skipIf(!zoneMoves)('two times inside the hour shown twice fire once each', () => {
    expect(fires('0,30 1 * * *', '2026-10-31T12:00', '2026-11-01T12:00')).toEqual(['2026-11-01T05:00', '2026-11-01T05:30']);
  });
  it.skipIf(!zoneMoves)('an hourly line goes on once each real hour', () => {
    expect(fires('0 * * * *', '2026-11-01T00:30', '2026-11-01T03:30')).toEqual(['2026-11-01T05:00', '2026-11-01T06:00', '2026-11-01T07:00', '2026-11-01T08:00']);
    expect(fires('0 * * * *', '2026-03-08T00:30', '2026-03-08T04:30')).toEqual(['2026-03-08T06:00', '2026-03-08T07:00', '2026-03-08T08:00']);
  });
});
