import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { changesPick } from '../src/JobChanges.js';

const point = (seq: number, id: string, files: number): LogRow => ({ sessionId: 's1', seq, ts: seq, type: 'point', data: { id, at: 1, ms: 1, ended: 2, files: Array.from({ length: files }, (_, i) => ({ path: `f${i}`, add: 1, del: 0, was: 'changed' })), before: 'b', after: 'a' } });

describe('which Changes view a chat opens from the board', () => {
  it('the latest job that changed files', () => {
    expect(changesPick([point(1, 'r_one', 1), point(2, 'r_two', 2)])).toBe('r_two');
  });
  it('a job that changed nothing is not picked; no job at all is the whole folder', () => {
    expect(changesPick([point(1, 'r_one', 1), point(2, 'r_two', 0)])).toBe('r_one');
    expect(changesPick([])).toBe('folder');
  });
});
