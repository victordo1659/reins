// W3 B1: the core memory settings. Numbers are read through readMemory, which clamps; memoryRefusal says why a PUT is refused.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { folderKey } from '../src/growth-types.js';
import { MEMORY_RANGES, SETTINGS, draftsRefusal, memoryRefusal, readDrafts, readMemory, readRestore } from '../src/settings.js';
import type { Store } from '../src/store.js';

const fake = (stored: Record<string, unknown> = {}) => ({ getSetting: (k: string) => stored[k] }) as unknown as Store;
const keys = Object.keys(MEMORY_RANGES) as Array<keyof typeof MEMORY_RANGES>;
const field = (k: string) => k.slice('memory.'.length) as keyof ReturnType<typeof readMemory>;

describe('readMemory', () => {
  it('an empty store reads as the defaults', () => {
    expect(readMemory(fake())).toEqual({ on: true, scope: 'project', alwaysTokens: 500, turnTokens: 1200, recallItems: 3, timeoutMs: 1500, idleMinutes: 30, maxProjects: 4, storeRuns: true, prefTokens: 300, userTokens: 500, projectTokens: 1000, hardCap: false, draftRuns: true, curator: true, staleDays: 14, hideDays: 30, notUseful: 2, tidyHours: 24, auto: true, storeChats: true, askFolder: false, autoCentsDay: 0, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6, autoWaitMs: 2000, autoTimeoutMs: 90000 });
  });

  it('readMemory reads the eight W6 keys with their defaults', () => {
    const c = readMemory(fake());
    expect({ auto: c.auto, storeChats: c.storeChats, autoCentsDay: c.autoCentsDay, autoGapMin: c.autoGapMin, autoMaxChars: c.autoMaxChars, autoPauseHours: c.autoPauseHours, autoWaitMs: c.autoWaitMs, autoTimeoutMs: c.autoTimeoutMs })
      .toEqual({ auto: true, storeChats: true, autoCentsDay: 0, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6, autoWaitMs: 2000, autoTimeoutMs: 90000 });
  });

  it('each W6 number is clamped into its range', () => {
    expect(readMemory(fake({ 'memory.autoCentsDay': 501 })).autoCentsDay).toBe(500);
    expect(readMemory(fake({ 'memory.autoCentsDay': -1 })).autoCentsDay).toBe(0);
    expect(readMemory(fake({ 'memory.autoGapMin': 0 })).autoGapMin).toBe(1);
    expect(readMemory(fake({ 'memory.autoMaxChars': 50 })).autoMaxChars).toBe(100);
    expect(readMemory(fake({ 'memory.autoPauseHours': 49 })).autoPauseHours).toBe(48);
    expect(readMemory(fake({ 'memory.autoWaitMs': 70000 })).autoWaitMs).toBe(60000);
    expect(readMemory(fake({ 'memory.autoTimeoutMs': 5000 })).autoTimeoutMs).toBe(10000);
    expect(readMemory(fake({ 'memory.autoTimeoutMs': 200000 })).autoTimeoutMs).toBe(180000);
    expect(readMemory(fake({ 'memory.autoCentsDay': 100 })).autoCentsDay).toBe(100);
  });

  it('memory.auto and memory.storeChats take true or false', () => {
    for (const k of ['memory.auto', 'memory.storeChats', 'memory.askFolder']) {
      expect(memoryRefusal(k, 'yes'), k).toBe(`${k} takes true or false.`);
      expect(memoryRefusal(k, true), k).toBeUndefined();
      expect(memoryRefusal(k, false), k).toBeUndefined();
    }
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

describe('folderKey', () => {
  const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  it('is the real path of a folder, and a missing path as written', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fk-'));
    try {
      expect(folderKey(d)).toBe(fold(fs.realpathSync.native(d)));
      const gone = path.join(d, 'Gone');
      expect(folderKey(gone)).toBe(fold(gone));
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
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

  it('the W4 numbers are in MEMORY_RANGES with their edges', () => {
    expect(MEMORY_RANGES['memory.prefTokens']).toEqual([0, 1000]);
    expect(MEMORY_RANGES['memory.userTokens']).toEqual([0, Number.MAX_SAFE_INTEGER]);
    expect(MEMORY_RANGES['memory.projectTokens']).toEqual([0, Number.MAX_SAFE_INTEGER]);
    expect(MEMORY_RANGES['memory.staleDays']).toEqual([1, 365]);
    expect(MEMORY_RANGES['memory.hideDays']).toEqual([2, 730]);
    expect(MEMORY_RANGES['memory.notUseful']).toEqual([0, 10]);
    expect(MEMORY_RANGES['memory.tidyHours']).toEqual([1, 720]);
  });

  it('memory.hardCap takes true or false only', () => {
    expect(memoryRefusal('memory.hardCap', true)).toBeUndefined();
    expect(memoryRefusal('memory.hardCap', 1)).toBe('memory.hardCap takes true or false.');
  });

  it('the W4 booleans take true or false only', () => {
    for (const k of ['memory.draftRuns', 'memory.curator']) {
      expect(memoryRefusal(k, true), k).toBeUndefined();
      expect(memoryRefusal(k, false), k).toBeUndefined();
    }
    expect(memoryRefusal('memory.draftRuns', 1)).toBe('memory.draftRuns takes true or false.');
    expect(memoryRefusal('memory.curator', 'yes')).toBe('memory.curator takes true or false.');
  });

  it('a stored W4 boolean is read, a wrong type reads as the default', () => {
    expect(readMemory(fake({ 'memory.draftRuns': false, 'memory.curator': false }))).toMatchObject({ draftRuns: false, curator: false });
    expect(readMemory(fake({ 'memory.draftRuns': 'no' }))).toMatchObject({ draftRuns: true });
  });

  it('a key that is not a core memory setting', () => {
    expect(memoryRefusal('jobs.ceiling', 1)).toBe('key must be a memory setting.');
  });
});

describe('readRestore and the W5 settings', () => {
  it('an empty store reads as the defaults', () => {
    expect(readRestore(fake())).toEqual({ keepDays: 14, maxFiles: 20000, waitMs: 30000, skip: ['node_modules/'] });
  });

  it('a stored number outside its range is clamped to the edge', () => {
    expect(readRestore(fake({ 'restore.keepDays': 0 })).keepDays).toBe(1);
    expect(readRestore(fake({ 'restore.keepDays': 400 })).keepDays).toBe(365);
    expect(readRestore(fake({ 'restore.keepDays': 30 })).keepDays).toBe(30);
    expect(readRestore(fake({ 'restore.maxFiles': 50 })).maxFiles).toBe(100);
    expect(readRestore(fake({ 'restore.maxFiles': 300000 })).maxFiles).toBe(200000);
    expect(readRestore(fake({ 'restore.waitMs': 1 })).waitMs).toBe(2000);
    expect(readRestore(fake({ 'restore.waitMs': 999999 })).waitMs).toBe(300000);
  });

  it('a stored value of the wrong type reads as the default', () => {
    expect(readRestore(fake({ 'restore.skip': 'x' })).skip).toEqual(['node_modules/']);
    expect(readRestore(fake({ 'restore.skip': ['dist/'] })).skip).toEqual(['dist/']);
    expect(readRestore(fake({ 'restore.keepDays': '5' })).keepDays).toBe(14);
  });

  it('restore.skip takes 0..200 one-line strings of 1..400 chars', () => {
    const ok = SETTINGS['restore.skip'].valid;
    expect(ok(['a\nb'])).toBe(false);
    expect(ok(['a'])).toBe(true);
    expect(ok([])).toBe(true);
    expect(ok(['x'.repeat(400)])).toBe(true);
    expect(ok(['x'.repeat(401)])).toBe(false);
    expect(ok([''])).toBe(false);
    expect(ok(Array.from({ length: 200 }, () => 'a'))).toBe(true);
    expect(ok(Array.from({ length: 201 }, () => 'a'))).toBe(false);
  });

  it('the booleans and check.timeoutMs', () => {
    expect(SETTINGS['restore.on'].default).toBe(true);
    expect(SETTINGS['restore.on'].valid('yes')).toBe(false);
    expect(SETTINGS['check.afterJob'].default).toBe(true);
    expect(SETTINGS['check.afterJob'].valid(false)).toBe(true);
    expect(SETTINGS['check.timeoutMs'].default).toBe(600000);
    expect(SETTINGS['check.timeoutMs'].valid(9999)).toBe(false);
    expect(SETTINGS['check.timeoutMs'].valid(10000)).toBe(true);
    expect(SETTINGS['check.timeoutMs'].valid(3600001)).toBe(false);
  });
});

describe('readDrafts and draftsRefusal', () => {
  it('readDrafts clamps and falls back', () => {
    expect(readDrafts(fake())).toEqual({ autoSave: false, chatPerDay: 3 });
    expect(readDrafts(fake({ 'drafts.chatPerDay': 999 })).chatPerDay).toBe(20);
    expect(readDrafts(fake({ 'drafts.chatPerDay': -1 })).chatPerDay).toBe(0);
    expect(readDrafts(fake({ 'drafts.chatPerDay': 'x' })).chatPerDay).toBe(3);
    expect(readDrafts(fake({ 'drafts.autoSave': true })).autoSave).toBe(true);
  });

  it('draftsRefusal words', () => {
    expect(draftsRefusal('drafts.autoSave', true)).toBeUndefined();
    expect(draftsRefusal('drafts.autoSave', 'yes')).toBe('drafts.autoSave takes true or false.');
    expect(draftsRefusal('memory.on', false)).toBe('key must be a drafts setting.');
    expect(draftsRefusal(7, 1)).toBe('key must be a drafts setting.');
    expect(draftsRefusal('drafts.chatPerDay', 0)).toBeUndefined();
    expect(draftsRefusal('drafts.chatPerDay', 20)).toBeUndefined();
    for (const v of [21, -1, 2.5, '3']) expect(draftsRefusal('drafts.chatPerDay', v)).toBe('drafts.chatPerDay takes a whole number from 0 to 20.');
  });
});
