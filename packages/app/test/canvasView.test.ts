import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseWorkflow, type Workflow } from '@reins/core';
import { ACTS, Canvas, keyAct } from '../src/CanvasView.js';
import { graphOf } from '../src/graph.js';
import { KEYS } from '../src/keys.js';

const load = (name: string): Workflow => {
  const p = parseWorkflow(fs.readFileSync(new URL(`../../../examples/${name}.reins.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow).toBeDefined();
  return p.workflow!;
};
const no = () => false;
const render = (w: Workflow) => renderToStaticMarkup(createElement(Canvas, {
  w, lay: {}, sel: new Set<string>(), onEdit: no, onSel: () => {}, onDelete: () => {}, onCam: () => {}, onLayout: no, onUndo: no, onRedo: no, onNote: () => {}, onEditInText: () => {},
} as never));
const tags = (html: string, re: RegExp) => html.match(re) ?? [];

describe('the canvas', () => {
  const w = load('upload-retry'), g = graphOf(w), html = render(w);

  it('draws one node per graph node', () => {
    const blks = tags(html, /<[^>]*class="[^"]*\bblk\b[^"]*"[^>]*>/g).filter((t) => t.includes('data-id='));
    const steps = g.nodes.filter((n) => n.key !== '');
    expect(blks).toHaveLength(steps.length);
    for (const n of steps) expect(blks.some((t) => t.includes(`data-id="${n.key}"`)), n.key).toBe(true);
    expect(tags(html, /<[^>]*class="[^"]*\bcv-start\b/g)).toHaveLength(1);   // Start is the one node with no id
  });

  it('draws one path.cv-wire per wire; a link wire sits in g[data-link][data-lk] named like the old arrow', () => {
    expect(tags(html, /<path[^>]*class="[^"]*\bcv-wire\b/g)).toHaveLength(g.wires.length);
    const links = g.wires.filter((x) => x.link);
    expect(links.length).toBeGreaterThan(0);
    expect(tags(html, /<g [^>]*data-link="/g)).toHaveLength(links.length);
    for (const x of links) {
      const grp = `data-link="${x.from}/${x.link!.index}" data-lk="${x.link!.kind}" role="button" tabindex="0" aria-label="${x.link!.kind} link from ${x.from} to ${x.to}"`;
      expect(html, x.key).toContain(grp);
    }
    for (const x of g.wires) expect(html, x.key).toContain(`data-wire="${x.key}" data-wk="${x.kind}"`);
  });

  it('says 100% in the zoom bar and keeps its one status', () => {
    expect(html).toContain('<div class="sx-zoom" role="group" aria-label="Zoom">');
    expect(html).toContain('<output aria-live="polite">100%</output>');
    expect(tags(html, /aria-live=/g)).toHaveLength(1);
  });
});

describe('the key map', () => {
  const press = (key: string, o: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => keyAct({ key, ctrl: !!o.ctrl, shift: !!o.shift, alt: !!o.alt }, 'block');

  it('gives the kept acts on a node', () => {
    expect(press('Delete')).toBe('delete');
    expect(press('Enter')).toBe('select');
    expect(press('ArrowUp')).toBe('focusPrev');
    expect(press('ArrowDown')).toBe('focusNext');
    expect(press('ArrowUp', { alt: true })).toBe('moveUp');
    expect(press('ArrowDown', { alt: true })).toBe('moveDown');
    expect(press('z', { ctrl: true })).toBe('undo');
    expect(press('Escape')).toBe('escape');
    expect(press('d', { ctrl: true })).toBe('duplicate');
    expect(press('F10', { shift: true })).toBe('menu');
  });

  it('gives nothing for the removed acts', () => {
    for (const [key, o] of [['c', { ctrl: true }], ['x', { ctrl: true }], ['v', { ctrl: true }], ['a', { ctrl: true }], ['ArrowRight', { alt: true }], ['ArrowLeft', { alt: true }], ['ArrowUp', { shift: true }]] as const) {
      expect(press(key, o), key).toBeUndefined();
    }
  });

  it('only ever returns an act of ACTS', () => {
    for (const r of KEYS) {
      const a = keyAct({ key: r.key, ctrl: !!r.ctrl, shift: !!r.shift, alt: !!r.alt }, r.on);
      if (a !== undefined) expect(ACTS).toContain(a);
    }
  });
});
