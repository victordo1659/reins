// M3 Task 9 (group F), the app side of the fork block: its view comes from the pack mod's manifest, its face reads `fork` and the chip `runs N at once`, it is the only block
// with the gray `next` handle, its feed rows read from the manifest, and the canvas marks it active while its branches run.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Step, Workflow } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import { flatSteps } from '../src/canvas.js';
import { KINDS, wiresOf } from '../src/canvasKinds.js';
import { graphOf } from '../src/graph.js';
import { NodeFace } from '../src/NodeFace.js';
import { stepStatus } from '../src/stepStatus.js';
import { fill } from '../src/template.js';

const step = (kind: string, over: Partial<Step> = {}) => ({ id: `${kind}-1`, kind, attrs: {}, cards: [], links: [], ...over }) as Step;
const next = (...to: string[]) => to.map((t) => ({ kind: 'next', to: t })) as Step['links'];
const wf = (...steps: Step[]) => ({ name: 't', budget: { turns: 10, minutes: 30 }, always: [], steps }) as unknown as Workflow;
const face = (...steps: Step[]) => {
  const w = wf(...steps), flat = flatSteps(w.steps);
  return graphOf(w).nodes.map((n) => renderToStaticMarkup(createElement(NodeFace, { n, step: flat.find((s) => s.id === n.key), sel: false }))).join('');
};
describe('the fork in the served list', () => {
  it('sits after the end, takes several wires, and is coloured as a loop', () => {
    const kinds = Object.keys(KINDS);
    expect(kinds.indexOf('fork')).toBeGreaterThan(kinds.indexOf('end'));
    expect(KINDS.fork).toMatchObject({ order: 135, colour: 'loop', manyNext: true, sub: 'runs {links.length} at once', fields: [], line: ['fork', 'sub'], card: { label: 'fork', section: 'Flow' }, fresh: {} });
    expect(KINDS.fork.stops).toBeUndefined();
    expect(KINDS.fork.fails).toBeUndefined();
    expect(KINDS.fork.cards).toBeUndefined();   // a fork sends no turn: no cards, no prompt
  });

  it('is the only block with the gray next handle', () => {
    const withNext = Object.keys(KINDS).filter((k) => wiresOf(k as never).includes('next'));
    expect(withNext).toEqual(['fork']);
  });
});

describe('the face', () => {
  it('says how many it runs at once through the view sub, and the node names the family', () => {
    expect(fill(KINDS.fork.sub!, { links: next('a', 'b') })).toBe('runs 2 at once');
    expect(fill(KINDS.fork.sub!, { links: next('a', 'b', 'c') })).toBe('runs 3 at once');
    expect(fill(KINDS.fork.sub!, { links: next('a') })).toBe('runs 1 at once');
    expect(face(step('fork', { links: next('a', 'b') }))).toContain('data-family="fork"');
  });
  it('a fork with no wire yet says 0, and its next wire is the one handle it has', () => {
    expect(fill(KINDS.fork.sub!, { links: [] })).toBe('runs 0 at once');
    const g = graphOf(wf(step('fork')));
    expect(g.nodes.find((n) => n.key === 'fork-1')!.ports).toEqual(['in', 'out']);
  });
  it('a fork is not dressed up: no prompt, no card chips, no pills', () => {
    const html = face(step('fork', { links: next('a', 'b') }));
    expect(html).toContain('data-id="fork-1"');
    expect(html).not.toContain('sx-pill');
    expect(html).not.toContain('no prompt yet');
  });
  it('a hostile link target cannot change the chip: it counts wires, it does not print them', () => {
    expect(fill(KINDS.fork.sub!, { links: next('<script>', '`x`') })).toBe('runs 2 at once');
    expect(face(step('fork', { links: next('<script>') }))).not.toContain('<script>');
  });
});
describe('the feed rows', () => {
  it('read from the manifest: the fork starting its branches, and every branch done', () => {
    const rows = KINDS.fork.rows!;
    expect(fill(rows.fork_started!.text, { step: 'fork-1', words: '2 branches' })).toBe('Fork fork-1: 2 branches started.');
    expect(fill(rows.fork_started!.text, { step: 'fork-1', words: '1 branch' })).toBe('Fork fork-1: 1 branch started.');
    expect(fill(rows.fork_done!.text, { step: 'fork-1' })).toBe('Fork fork-1: every branch finished.');
    expect(rows.fork_started!.className).toBe('sx-sub');
  });
});

describe('while the branches run', () => {
  let seq = 0;
  const row = (type: string, data?: unknown): LogRow => ({ sessionId: 's1', seq: ++seq, ts: 1000 + seq, type, data, runId: 'r1' });
  it('the fork stays active until the last branch ended, and both branch blocks are active together', () => {
    const rows = [
      row('run_started', { workflow: 'w' }), row('step_started', { step: 'fork-1' }),
      row('track_started', { track: 'a', parent: '', group: 'fork-1', title: 'Branch A' }), row('track_started', { track: 'b', parent: '', group: 'fork-1', title: 'Branch B' }),
      row('fork_started', { step: 'fork-1', branches: 2, words: '2 branches' }),
      row('step_started', { step: 'a', track: 'a' }), row('step_started', { step: 'b', track: 'b' }),
    ];
    const live = stepStatus(rows);
    expect([live['fork-1']?.state, live.a?.state, live.b?.state]).toEqual(['active', 'active', 'active']);
    const oneEnded = stepStatus([...rows, row('turn_ended', { step: 'a', track: 'a', cost: 0.01 }), row('track_ended', { track: 'a', group: 'fork-1', title: 'Branch A' })]);
    expect(oneEnded['fork-1']?.state).toBe('active');
    expect(oneEnded.b?.state).toBe('active');
    const allEnded = stepStatus([...rows, row('track_ended', { track: 'a', group: 'fork-1', title: 'Branch A' }), row('track_ended', { track: 'b', group: 'fork-1', title: 'Branch B' }), row('fork_done', { step: 'fork-1' }), row('step_started', { step: 'build' })]);
    expect(allEnded['fork-1']?.state).not.toBe('active');
  });
});
