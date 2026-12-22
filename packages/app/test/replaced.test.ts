// W57: what an edit of an earlier message folds away, and what the bar over the box says.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { initial, reduceAll, type Sess } from '../src/state.js';
import { EditBar, editFacts, foldsOf } from '../src/replaced.js';
import { usageOf } from '../src/usage.js';
import { runView } from '../src/runState.js';
import { render as message } from '../src/rows/message.js';

let seq = 0;
const row = (type: string, data: Record<string, unknown> = {}, extra: Partial<LogRow> = {}): LogRow => ({ sessionId: 's', seq: ++seq, ts: seq * 1000, type, data, ...extra }) as LogRow;
const said = (text: string, more: Record<string, unknown> = {}) => row('message', { role: 'user', text, mark: true, ...more });
const reply = (text: string) => row('engine', { type: 'text', text });
const sessOf = (rows: LogRow[]): Sess => reduceAll(initial(), rows, Number.MAX_SAFE_INTEGER).sessions.s!;
const point = (id: string, files: string[], more: Record<string, unknown> = { before: 'abc' }) => row('point', { id, at: 0, ms: 0, ended: 0, files: files.map((path) => ({ path, was: 'changed', add: 1, del: 0 })), ...more });

describe('foldsOf', () => {
  it('one edit folds the old message and all after it, before the new one', () => {
    const a = said('one'), ra = reply('1'), b = said('two'), rb = reply('2');
    const c = said('two again', { replaces: b.seq });
    const f = foldsOf([a, ra, b, rb, c]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ from: b.seq, to: c.seq, messages: 2 });
    expect(f[0]!.rows).toEqual([b, rb]);
  });

  it('two ranges that touch make one fold', () => {
    const a = said('one'), b = said('two'), rb = reply('2');
    const c = said('again', { replaces: b.seq }), rc = reply('3');
    const d = said('once more', { replaces: c.seq });
    const f = foldsOf([a, b, rb, c, rc, d]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ from: b.seq, to: d.seq, messages: 4 });
  });

  it('an edit of the first message folds from the start; ranges apart stay two folds', () => {
    const a = said('one'), ra = reply('1');
    const b = said('one again', { replaces: a.seq });
    const c = said('two'), rc = reply('2');
    const d = said('two again', { replaces: c.seq });
    expect(foldsOf([a, ra, b, c, rc, d]).map((f) => [f.from, f.to])).toEqual([[a.seq, b.seq], [c.seq, d.seq]]);
  });

  it('the chat size and the run are read from the rows that are left', () => {
    const a = said('one');
    const b = said('two');
    const used = row('engine', { type: 'usage', model: 'm', used: 500 });
    const run = row('run_started', { workflow: 'w' }, { runId: 'r1' });
    const c = said('again', { replaces: b.seq });
    expect(usageOf([a, b, used, run, c])).toBeUndefined();
    expect(runView(sessOf([a, b, used, run, c])).phase).toBe('none');
  });
});

describe('the edit bar', () => {
  const bar = (rows: LogRow[], at: number) => renderToStaticMarkup(createElement(EditBar, { sess: sessOf(rows), runs: [], seq: at, onCancel: () => {}, onRestore: () => {} }));

  it('counts the files of the later jobs and restores to the first of them', () => {
    const a = said('one'), early = point('r_0', ['x']), b = said('two');
    const rows = [a, early, b, point('r_1', ['a', 'b']), said('three'), point('r_2', ['b', 'c'])];
    expect(editFacts(sessOf(rows), [], b.seq).files).toEqual({ count: 3, point: 'r_1' });
    const html = bar(rows, b.seq);
    expect(html).toContain('3 files changed since then. They stay as they are.');
    expect(html).toContain('Put files back...');
    expect(html).toContain('Editing an earlier message. The messages after it fold away and the AI no longer sees them.');
  });

  it('says no file line when nothing changed, or after the files were put back, and again after Undo restore', () => {
    const b = said('two'), p = point('r_1', ['a']);
    expect(bar([b, reply('2')], b.seq)).not.toContain('changed since');
    const back = () => row('point_choice', { id: 'r_1', to: 'restored', at: 1 });
    const once = back();
    expect(bar([b, p, once], b.seq)).not.toContain('changed since');
    expect(bar([b, p, once, back()], b.seq)).toContain('1 file changed since then. It stays as it is.');
  });

  it('gives no count when a point is missing, and no button when there is nothing to restore to', () => {
    const b = said('two');
    const none = bar([b, point('r_1', [], { why: 'too many files' })], b.seq);
    expect(none).toContain('Files changed since then. They stay as they are.');
    expect(none).toContain('Reins has no restore point for them.');
    expect(none).not.toContain('Put files back...');
    const later = bar([b, point('r_1', ['a']), point('r_2', [], { why: 'slow' })], b.seq);
    expect(later).toContain('Files changed since then.');
    expect(later).toContain('Put files back...');
    // the same reason twice leaves no second row: an earlier failure and tool work after the message
    const first = point('r_3', [], { why: 'slow' }), c = said('three');
    expect(bar([first, c, row('engine', { type: 'tool_call', tool: 'Write' })], c.seq)).toContain('Files changed since then.');
  });

  it('names the background work that stops and the parallel run that goes on, both only if started after the message', () => {
    const old = row('bg_started', { bg: 'b0', name: 'old watcher' });
    const b = said('two');
    const rows = [old, b, row('bg_started', { bg: 'b1', name: 'npm run dev' })];
    const run = (id: string, createdAt: number) => ({ id, title: `task ${id}`, createdAt, ended: false, phase: 'running' as const, job: { owner: 's' } });
    const facts = editFacts(sessOf(rows), [run('before', 0), run('after', b.ts + 1)] as never, b.seq);
    expect(facts.stops).toEqual(['npm run dev']);
    expect(facts.goes).toEqual(['task after']);
  });
});

describe('the Edit button', () => {
  it('gives the seq of its row', () => {
    const r = said('hi');
    const html = renderToStaticMarkup(message(r, { sess: sessOf([r]), act: { answer: async () => {}, resume: () => {}, edit: () => {} } }));
    expect(html).toContain('The messages after it fold away');
    const old = row('message', { role: 'user', text: 'old' });
    expect(renderToStaticMarkup(message(old, { sess: sessOf([old]), act: { answer: async () => {}, resume: () => {}, edit: () => {} } }))).toContain('sent as a new message');
  });
});
