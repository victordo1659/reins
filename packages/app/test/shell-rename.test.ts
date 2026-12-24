import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Rail } from '../src/Rail.js';
import type { ParallelView } from '../src/parallel.js';
import type { Sess, State } from '../src/state.js';

const sess = (id: string, o: Partial<Sess> = {}) => ({ id, cwd: '/w/shop', title: id, status: 'idle', lastTs: 1, rows: [], open: [], detached: [], cost: 0, ...o }) as unknown as Sess;
const run = { id: 'r1', title: 'Run', createdAt: 1, tasks: [{ name: 'A', sessionId: 'task' }] } as ParallelView;
const html = (renaming: string | null, task: Partial<Sess> = {}) => renderToStaticMarkup(createElement(Rail, {
  state: { sessions: { plain: sess('plain'), task: sess('task', task) } } as unknown as State, selected: 'task', renaming, parallel: [run], pathBox: null,
  onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {},
}));
const boxes = (s: string) => s.match(/aria-label="Chat title"/g)?.length ?? 0;

describe('Rename of a chat of a parallel run', () => {
  it('the list, which leaves the chat to its run, shows it while its title box is open', () => {
    expect(boxes(html(null))).toBe(0);
    expect(html(null)).not.toContain('>task<');
    expect(boxes(html('task'))).toBe(1);
    expect(boxes(html('plain'))).toBe(1);
    expect(boxes(html('task', { archived: true }))).toBe(1);
  });
});
