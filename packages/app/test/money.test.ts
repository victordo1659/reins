import { describe, it, expect } from 'vitest';
import { brief, briefWords, costWords, money, UNKNOWN_COST } from '../src/unknown.js';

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

describe('brief, the glance figure of the status bar', () => {
  it('writes 3 decimals under $1 and 2 from $1, and never rounds a real cost to nothing', () => {
    expect(brief(0)).toBe('$0.000');
    expect(brief(0.0004)).toBe('<$0.001');
    expect(brief(0.042)).toBe('$0.042');
    expect(brief(1.857)).toBe('$1.86');
    expect(brief(0.5, true)).toBe('$0.500 + ?');
    expect(brief(0, true)).toBe('cost not reported');
    expect(briefWords(1, true)).toBe('about $1.00 so far, final cost unknown');
    expect(money(0.0123)).toBe('$0.0123');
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
