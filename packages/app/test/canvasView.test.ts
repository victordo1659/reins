import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseWorkflow, type Workflow } from '@reins/core';
import { ACTS, Canvas, connectTargets, deleteKeys, keyAct, sideLabel, stepPlace, stopAfter, structural } from '../src/CanvasView.js';
import { forkFamily, menuEntries } from '../src/families.js';
import { moveStep } from '../src/blocks.js';
import { wireTo } from '../src/canvasEdit.js';
import { flatSteps } from '../src/canvas.js';
import { graphOf } from '../src/graph.js';
import { KEYS } from '../src/keys.js';
import { portActs } from '../src/NodeFace.js';

const parse = (path: URL): Workflow => {
  const p = parseWorkflow(fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow).toBeDefined();
  return p.workflow!;
};
const load = (name: string): Workflow => parse(new URL(`../../../examples/${name}.reins.md`, import.meta.url));
const no = () => false;
const render = (w: Workflow) => renderToStaticMarkup(createElement(Canvas, {
  w, lay: {}, sel: new Set<string>(), onEdit: no, onSel: () => {}, onDelete: () => {}, onCam: () => {}, onUndo: no, onRedo: no, onNote: () => {}, onEditInText: () => {},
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

describe('ports and gestures', () => {
  const ev = { key: 'Enter', stopPropagation: () => {}, preventDefault: () => {} };

  it('the + of a port calls onPort(port, "plus"); a press on the port is a drag, Enter or Space a key route', () => {
    const calls: string[] = [];
    const a = portActs((port, how) => calls.push(`${port}:${how}`), 'out');
    a.plus(ev);
    a.drag(ev);
    a.key(ev);
    a.key({ ...ev, key: ' ' });
    a.key({ ...ev, key: 'a' });
    expect(calls).toEqual(['out:plus', 'out:drag', 'out:key', 'out:key']);
    expect(() => portActs(undefined, 'yes').plus(ev)).not.toThrow();
  });

  it('"Connect to..." lists exactly the targets wireTo accepts', () => {
    let listed = 0, refused = 0;
    for (const w of [load('upload-retry'), parse(new URL('../../server/test/fixtures/flow.reins.md', import.meta.url))]) {
      const ids = flatSteps(w.steps).map((s) => s.id);
      for (const n of graphOf(w).nodes) for (const port of n.ports) {
        if (n.key === '' || port === 'in') continue;
        const got = connectTargets(w, { key: n.key, port }).map((t) => t.id);
        for (const id of ids) {
          const r = wireTo(w, { key: n.key, port }, id);
          const ok = !('refused' in r) && r.w !== w;
          expect(got.includes(id), `${n.key}/${port} -> ${id}`).toBe(ok);
          if (ok) listed++; else if ('refused' in r) refused++;
        }
      }
    }
    expect(listed).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('the offer to run two steps side by side is named by the fork family\'s menu label', () => {
    expect(sideLabel()).toBe(menuEntries().find((e) => e.family === forkFamily())!.label);
    expect(fs.readFileSync(new URL('../src/CanvasView.tsx', import.meta.url), 'utf8')).not.toContain('Run both side by side');
  });

  it('Tab walks a node and its stops: the node, then its ports and + buttons; it leaves at either end', () => {
    expect([0, 1, 2].map((i) => stopAfter(4, i, false))).toEqual([1, 2, 3]);
    expect(stopAfter(4, 3, false)).toBeUndefined();
    expect([3, 2, 1].map((i) => stopAfter(4, i, true))).toEqual([2, 1, 0]);
    expect(stopAfter(4, 0, true)).toBeUndefined();
  });

  it('Alt+Up and Alt+Down ask moveStep for the place above and below', () => {
    const w = load('upload-retry'), ids = w.steps.map((s) => s.id), mid = ids[1]!, none = new Set<string>();
    const up = moveStep(w, mid, stepPlace(w, mid, -1, none)!).steps.map((s) => s.id);
    expect(up.slice(0, 2)).toEqual([mid, ids[0]]);
    const down = moveStep(w, mid, stepPlace(w, mid, 1, none)!).steps.map((s) => s.id);
    expect(down.slice(1, 3)).toEqual([ids[2], mid]);
    expect(stepPlace(w, ids[0]!, -1, none)).toBeUndefined();
    expect(stepPlace(w, 'l:x', 1, none)).toBeUndefined();
  });

  it('Delete on Start takes nothing; on the viewport it takes the selection; on a node its own selection or itself', () => {
    const sel = new Set(['s:plan', 's:gate-1']);
    expect(deleteKeys('', sel, 'block')).toEqual([]);   // Start has focus: the selection stays
    expect(deleteKeys('', sel, 'view')).toEqual(['s:plan', 's:gate-1']);
    expect(deleteKeys('plan', sel, 'block')).toEqual(['s:plan', 's:gate-1']);
    expect(deleteKeys('implement', sel, 'block')).toEqual(['s:implement']);
    expect(deleteKeys('l:l1', new Set(), 'block')).toEqual(['l:l1']);
    expect(deleteKeys('', new Set(['k:plan/0']), 'view')).toEqual([]);   // a selected wire is no node
  });

  it('every gesture passes { structural: true }', () => {
    const then = () => {};
    expect(structural()).toEqual({ structural: true });
    expect(structural({ then })).toEqual({ then, structural: true });
    const src = fs.readFileSync(new URL('../src/CanvasView.tsx', import.meta.url), 'utf8');
    expect(src.match(/\bonEdit\(/g), 'only the wrapper calls onEdit').toHaveLength(1);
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
