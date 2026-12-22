import { describe, expect, it } from 'vitest';
import { SECTIONS } from '../src/settings/index.js';

describe('the Settings sections', () => {
  it('have unique ids', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('each have a group, a plain sentence and words to search', () => {
    for (const s of SECTIONS) {
      expect(['AI', 'Safety', 'Memory', 'Voice and alerts'], s.id).toContain(s.group);
      expect(s.line, s.id).toMatch(/^[A-Z][^—]*\.$/);
      expect((s.words ?? '').split(/\s+/).filter(Boolean).length, s.id).toBeGreaterThan(1);
    }
  });
  it('are in the order a person needs them', () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(['providers', 'roles', 'safety', 'rules', 'memory', 'voice', 'apps']);
    expect(SECTIONS.map((s) => s.label)).toEqual(['Providers', 'Roles', 'Safety', 'Rules', 'Memory', 'Voice', 'Chat apps']);
  });
});
