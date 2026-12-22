import { describe, expect, it } from 'vitest';
import { coatOf, COATS } from '../src/Face.js';

describe('coatOf', () => {
  it('gives one id one coat, and spreads ids over all coats', () => {
    expect(coatOf('7f98a1974d5f')).toBe(coatOf('7f98a1974d5f'));
    const seen = new Set(Array.from({ length: 200 }, (_, i) => coatOf(`chat-${i}`)));
    expect([...seen].sort()).toEqual(Array.from({ length: COATS }, (_, i) => i));
  });
});
