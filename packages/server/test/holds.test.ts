import { describe, expect, it } from 'vitest';
import { createHolds } from '../src/holds.js';

describe('holds', () => {
  it('a hold carries since, and list shows it', () => {
    const holds = createHolds();
    const t = Date.now();
    holds.hold('s1', 'Chat', 'computer', 'controlling the computer', () => {});
    const [h] = holds.list();
    expect(h).toMatchObject({ name: 'computer', words: 'controlling the computer' });
    expect(h!.since).toBeGreaterThanOrEqual(t);
  });
});
