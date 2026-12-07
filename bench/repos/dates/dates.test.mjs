import assert from 'node:assert/strict';
import test from 'node:test';
import { daysBetween, parseDate } from './dates.mjs';

test('parseDate reads the month right', () => assert.equal(parseDate('2026-12-03').toISOString(), '2026-12-03T00:00:00.000Z'));
test('daysBetween inside one month', () => assert.equal(daysBetween('2026-05-01', '2026-05-11'), 10));
test('daysBetween across a month end', () => assert.equal(daysBetween('2026-01-31', '2026-03-01'), 29));
