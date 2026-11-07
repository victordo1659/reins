import { describe, it, expect } from 'vitest';
import { costWords, money, UNKNOWN_COST } from '../src/unknown.js';

describe('money', () => {
  it('writes 4 decimals under $10 and 2 from $10', () => {
    expect(money(0.0123)).toBe('$0.0123');
    expect(money(9.99994)).toBe('$9.9999');
    expect(money(10)).toBe('$10.00');
    expect(money(0)).toBe('$0.0000');
  });
  it('marks a figure that leaves something out, and says so when nothing was reported', () => {
    expect(money(12.346, true)).toBe('$12.35 + ?');
    expect(money(0.5, true)).toBe('$0.5000 + ?');
    expect(money(0, true)).toBe('cost not reported');
    expect(UNKNOWN_COST).toBe('cost not reported');
  });
});

describe('costWords', () => {
  it('follows the same rule', () => {
    expect(costWords(0, true)).toBe('cost not reported');
    expect(costWords(1, true)).toBe('about $1.0000 so far, final cost unknown');
    expect(costWords(0.31)).toBe('$0.3100');
    expect(costWords(12.346)).toBe('$12.35');
  });
});
