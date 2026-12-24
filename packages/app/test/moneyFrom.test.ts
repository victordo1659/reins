import { describe, expect, it } from 'vitest';
import { moneyFrom } from '../src/money.js';

describe('moneyFrom', () => {
  it('reads a point, a comma and a dollar sign', () => {
    for (const [text, n] of [['0.5', 0.5], ['0,50', 0.5], ['$5', 5], ['5 $', 5], [' 12 ', 12], ['.75', 0.75], ['0,125', 0.125], ['0', 0]] as const) expect(moneyFrom(text), text).toBe(n);
  });

  it('does not guess: unclear or not an amount is undefined, never 0 and never NaN', () => {
    for (const text of ['', ' ', '1,000', '1,000.50', '1e', '1e3', '-1', 'five', '$', '.', 'Infinity']) expect(moneyFrom(text), text).toBeUndefined();
  });
});
