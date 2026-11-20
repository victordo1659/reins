import { describe, it, expect } from 'vitest';
import { FakeEngine } from '../src/fake-engine.js';

const base = { policy: () => ({}) as any };

describe('fake engine memory option', () => {
  it('an open with memory exposes it on the session and in opens', async () => {
    const engine = new FakeEngine();
    const s = await engine.open({ ...base, memory: '## Memory\nUses tabs.' });
    expect((s as any).memory).toBe('## Memory\nUses tabs.');
    expect(engine.opens[0].memory).toBe('## Memory\nUses tabs.');
  });

  it('an open without memory has none', async () => {
    const engine = new FakeEngine();
    const s = await engine.open(base);
    expect((s as any).memory).toBeUndefined();
    expect(engine.opens[0].memory).toBeUndefined();
  });
});
