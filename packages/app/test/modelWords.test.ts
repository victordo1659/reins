import { describe, it, expect } from 'vitest';
import { modelGroups, modelWords } from '../src/usage.js';

const p = (input?: number) => (input === undefined ? {} : { price: { input } });

describe('modelWords', () => {
  it('two priced options show the price and no rank', () => {
    const all = [p(0.1), p(4)];
    expect(modelWords({ label: 'Haiku 5.5', ...p(0.1) }, all)).toBe('Haiku 5.5 . $0.10 / M input');
    expect(modelWords({ label: 'Opus 5.5', ...p(4) }, all)).toBe('Opus 5.5 . $4.00 / M input');
  });
  it('with four priced options the cheapest and the dearest carry a rank', () => {
    const all = [p(0.1), p(2), p(4), p(10)];
    expect(modelWords({ label: 'A', ...p(0.1) }, all)).toBe('A . $0.10 / M input . lowest price');
    expect(modelWords({ label: 'B', ...p(2) }, all)).toBe('B . $2.00 / M input');
    expect(modelWords({ label: 'C', ...p(4) }, all)).toBe('C . $4.00 / M input');
    expect(modelWords({ label: 'D', ...p(10) }, all)).toBe('D . $10.00 / M input . highest price');
  });
  it('no price is the label alone', () => {
    expect(modelWords({ label: 'Local' }, [p(0.1), p(2), p(4), {}])).toBe('Local');
  });
});

describe('modelGroups labels', () => {
  it('sets each option label by modelWords', () => {
    const providers = [{ id: 'a', label: 'A', models: [{ id: 'x', label: 'X', ...p(0.1) }, { id: 'y', label: 'Y' }] }];
    expect(modelGroups(providers, 'a', () => true).map((o) => o.label)).toEqual(['X . $0.10 / M input', 'Y']);
  });
});
