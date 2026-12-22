import { describe, expect, it } from 'vitest';
import { findSections, SECTIONS } from '../src/settings/index.js';

describe('the Settings sections', () => {
  it('have unique ids', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('each have a group, a plain sentence and words to search', () => {
    for (const s of SECTIONS) {
      expect(['Look', 'AI', 'Safety', 'Memory', 'Voice and alerts'], s.id).toContain(s.group);
      expect(s.line, s.id).toMatch(/^[A-Z][^—]*\.$/);
      expect((s.words ?? '').split(/\s+/).filter(Boolean).length, s.id).toBeGreaterThan(1);
    }
  });
  it('are found by name, line or other words', () => {
    const ids = (text: string) => findSections(text).map((s) => s.id);
    expect(ids('key')).toEqual(['providers']);
    expect(ids('Speech')).toEqual(['voice']);
    expect(ids('dark')).toEqual(['look']);
    for (const w of ['learning', 'lessons', 'corrections']) expect(ids(w), w).toEqual(['memory']);
    expect(ids('tokens cost spent money')).toEqual(['usage']);
    expect(ids('spent')).toEqual(['usage']);
    expect(ids('zzz')).toEqual([]);
    expect(ids('  ')).toEqual([...SECTIONS.map((s) => s.id), 'usage']);
  });
  it('are in the order a person needs them', () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(['look', 'providers', 'roles', 'safety', 'limits', 'rules', 'memory', 'voice', 'apps']);
    expect(SECTIONS.map((s) => s.label)).toEqual(['Appearance', 'Providers','Roles', 'Safety', 'Limits', 'Rules', 'Memory', 'Voice', 'Chat apps']);
  });
});
