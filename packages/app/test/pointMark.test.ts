import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Actions, Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { autoMark, cardView } from '../src/rows/point.js';

const act: Actions = { answer: () => Promise.resolve(), resume: () => undefined };
let seq = 0;
const row = (type: string, data: unknown): LogRow => ({ sessionId: 's', seq: ++seq, ts: 1, type, data });
const point = row('point', { id: 'p1', at: 1000, ended: 2000, files: [], truncated: true, before: 'b' });   // a job that changed nothing has no card
const job = (extra: object = {}) => row('auto_job', { at: 3000, point: 'p1', seq: 4, ...extra });
const card = (rows: LogRow[]) => renderToStaticMarkup(cardView(point, { sess: { id: 's', cwd: '/w', rows } as unknown as Sess, act } as Ctx) as never);

describe('the job card mark of an automatic note', () => {
  it('no auto_job row: no line', () => {
    expect(autoMark([point], 'p1')).toBeUndefined();
    expect(card([point])).not.toContain('Noted in memory');
    expect(card([point])).not.toContain('Note hidden');
  });
  it('an auto_job row says Noted in memory', () => {
    expect(autoMark([point, job()], 'p1')).toBe('noted');
    expect(card([point, job()])).toContain('Noted in memory');
  });
  it('a later hid row says the note is hidden because the job was restored', () => {
    const rows = [point, job(), job({ hid: true })];
    expect(autoMark(rows, 'p1')).toBe('hidden');
    expect(card(rows)).toContain('Note hidden: the job was restored');
    expect(card(rows)).not.toContain('Noted in memory');
  });
  it('a row of another point is ignored', () => {
    expect(autoMark([point, row('auto_job', { at: 3000, point: 'p2' })], 'p1')).toBeUndefined();
  });
});
