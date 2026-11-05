// W3 B1: the core memory settings. Numbers are read through readMemory, which clamps; memoryRefusal says why a PUT is refused.
import { describe, expect, it } from 'vitest';
import { MEMORY_RANGES, memoryRefusal, readMemory } from '../src/settings.js';
import type { Store } from '../src/store.js';

const fake = (stored: Record<string, unknown> = {}) => ({ getSetting: (k: string) => stored[k] }) as unknown as Store;
const keys = Object.keys(MEMORY_RANGES) as Array<keyof typeof MEMORY_RANGES>;
const field = (k: string) => k.slice('memory.'.length) as keyof ReturnType<typeof readMemory>;

describe('readMemory', () => {
  it('an empty store reads as the defaults', () => {
    expect(readMemory(fake())).toEqual({ on: true, scope: 'project', alwaysTokens: 500, turnTokens: 1200, recallItems: 3, timeoutMs: 1500, idleMinutes: 30, maxProjects: 4, storeRuns: true });
  });

  it('a stored number outside its range is clamped to the edge', () => {
    for (const k of keys) {
      const [lo, hi] = MEMORY_RANGES[k];
      expect(readMemory(fake({ [k]: lo - 1 }))[field(k)], `${k} low`).toBe(lo);
      expect(readMemory(fake({ [k]: hi + 1 }))[field(k)], `${k} high`).toBe(hi);
      expect(readMemory(fake({ [k]: hi }))[field(k)], `${k} edge`).toBe(hi);
    }
  });

  it('a stored value of the wrong type reads as the default', () => {
    expect(readMemory(fake({ 'memory.on': 'yes', 'memory.turnTokens': '5' }))).toMatchObject({ on: true, turnTokens: 1200 });
  });
});

describe('memoryRefusal', () => {
  it('allows each edge of each range', () => {
    for (const k of keys) {
      const [lo, hi] = MEMORY_RANGES[k];
      expect(memoryRefusal(k, lo), k).toBeUndefined();
      expect(memoryRefusal(k, hi), k).toBeUndefined();
    }
  });

  it('refuses a number out of range, a fraction and a string with words', () => {
    for (const k of keys) {
      const [lo, hi] = MEMORY_RANGES[k];
      const words = `${k} takes a whole number from ${lo} to ${hi}.`;
      expect(memoryRefusal(k, hi + 1), k).toBe(words);
      expect(memoryRefusal(k, 1.5), k).toBe(words);
      expect(memoryRefusal(k, '3'), k).toBe(words);
    }
  });

  it('the boolean and scope keys', () => {
    expect(memoryRefusal('memory.on', true)).toBeUndefined();
    expect(memoryRefusal('memory.storeRuns', false)).toBeUndefined();
    expect(memoryRefusal('memory.on', 1)).toBe('memory.on takes true or false.');
    expect(memoryRefusal('memory.storeRuns', 'no')).toBe('memory.storeRuns takes true or false.');
    expect(memoryRefusal('memory.scope', 'project')).toBeUndefined();
    expect(memoryRefusal('memory.scope', 'global')).toBe('memory.scope takes only project.');
  });

  it('a key that is not a core memory setting', () => {
    expect(memoryRefusal('jobs.ceiling', 1)).toBe('key must be a memory setting.');
  });
});
