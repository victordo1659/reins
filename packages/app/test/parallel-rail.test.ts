import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { ParallelGroup } from '../src/ParallelGroup.js';
import { Rail } from '../src/Rail.js';
import type { ParallelView } from '../src/parallel.js';
import type { Sess, State } from '../src/state.js';

const sess = (id: string, o: Partial<Sess> = {}): Sess => ({
  id, cwd: '/w', status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0,
  open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: `title-${id}`, ...o,
});
const state: State = { sessions: {
  a: sess('a', { status: 'running', cost: 2.4 }), b: sess('b', { status: 'running', cost: 1.5 }),
  c: sess('c', { status: 'waiting', cost: 1.1 }), z: sess('z', { cwd: '/other' }),
} };
const parallel: ParallelView[] = [{ id: 'p1', title: 'Big run', capUsd: 5, createdAt: 1, tasks: ['a', 'b', 'c'].map((n) => ({ name: n, sessionId: n })) }];
const group = { state, item: (s: Sess) => createElement('li', { key: s.id }, s.explicitTitle), onStopAll: () => {}, onResumeAll: () => {}, onCap: () => {}, onMerge: () => {}, onClean: () => {} };
const props = { state, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, onSettings: () => {}, pathBox: null };

describe('ParallelGroup', () => {
  const html = renderToStaticMarkup(createElement(ParallelGroup, { ...group, parallel }));
  const rail = renderToStaticMarkup(createElement(Rail, { ...props, parallel }));

  it('shows counts, cost against the cap, and the over class', () => {
    expect(html).toContain('2 running · 1 waiting');
    expect(html).toContain('$5.00 of $5.00');
    expect(html).toMatch(/class="[^"]*\bover\b[^"]*"[^>]*>[^<]*\$5\.00 of \$5\.00/);
    expect(html).toContain('Big run');
  });

  it('keeps a grouped session out of its folder group', () => {
    expect(html.split('title-a').length - 1).toBe(1);   // in the parallel group
    expect(rail).not.toContain('title-a');              // and not in the Sessions list
    expect(rail).toContain('title="/w"');                // W53: /w has a group while its task c waits
    expect(rail).toContain('title-c');
    expect(rail).toContain('Needs you');
    expect(rail).toContain('title="/other"');            // W63: a folder is closed at first, its head shows
    expect(rail).not.toContain('title-z');
  });

  it('has Stop all, Resume all and a labelled cap input', () => {
    expect(html).toContain('Stop all');
    expect(html).toContain('Resume all');
    expect(html).toMatch(/<input[^>]*aria-label="Cap in USD"|aria-label="Cap in USD"[^>]*<input/);
  });

  it('still renders with today\'s props only', () => {
    const plain = renderToStaticMarkup(createElement(Rail, props));
    expect(plain).toContain('title="/other"');
    expect(plain).not.toContain('Stop all');
  });
});
