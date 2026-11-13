import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../src/settings/index.js';

describe('the Settings sections', () => {
  it('have unique ids', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('are in the order a person needs them', () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(['providers', 'safety', 'memory', 'addons']);
    expect(SECTIONS.map((s) => s.label)).toEqual(['Providers', 'Safety', 'Memory', 'Add-ons']);
  });
});
