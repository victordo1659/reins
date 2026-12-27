import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWorkflow, type Workflow } from '@reins/core';
import { stackEnd } from '../src/blocks.js';
import { flatSteps } from '../src/canvas.js';
import { KINDS, viewOf } from '../src/canvasKinds.js';
import { checkFamily, familyOf, forkFamily, members, menuEntries } from '../src/families.js';
import { COL_GAP, ROW_GAP, graphOf, wrapped, type GWire, type Graph } from '../src/graph.js';
import { fitBounds } from '../src/surface.js';
import { anchor, boxOf, router } from '../src/Wires.js';

const read = (rel: string): Workflow => {
  const p = parseWorkflow(fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow, rel).toBeDefined();
  return p.workflow!;
};
const EXAMPLES = ['upload-retry', 'bug-fix', 'tdd-loop', 'safe-refactor'];
const files: Array<[string, string]> = [
  ...EXAMPLES.map((n): [string, string] => [n, `../../../examples/${n}.reins.md`]),
  ['review-pass', '../../../examples/blocks/review-pass.reins.md'],
  ['flow', '../../server/test/fixtures/flow.reins.md'],
];
const load = (name: string) => read(files.find(([n]) => n === name)![1]);
const text = (body: string) => parseWorkflow(`---\nreins: 1\nname: t\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n${body}`).workflow!;

const from = (g: Graph, f: string, kind?: GWire['kind']) => g.wires.filter((x) => x.from === f && (kind === undefined || x.kind === kind));
const one = (g: Graph, f: string, to: string, kind?: GWire['kind']): GWire => {
  const hit = g.wires.filter((x) => x.from === f && x.to === to && (kind === undefined || x.kind === kind));
  expect(hit, `${f} -> ${to} ${kind ?? ''}`).toHaveLength(1);
  return hit[0]!;
};
const node = (g: Graph, key: string) => g.nodes.find((n) => n.key === key)!;

describe('coverage', () => {
  it.each(files)('%s: every step is one node, except the end that only splits the stack from the free blocks', (name, rel) => {
    const w = read(rel);
    const g = graphOf(w);
    const split = w.steps[stackEnd(w)];
    const want = flatSteps(w.steps).map((s) => s.id).filter((id) => id !== split?.id).sort();
    const got = g.nodes.map((n) => n.key).filter((k) => k !== '').sort();
    expect(got, name).toEqual(want);
    expect(new Set(g.nodes.map((n) => n.key)).size).toBe(g.nodes.length);
    expect(new Set(g.wires.map((x) => x.key)).size).toBe(g.wires.length);
    expect(g.wires.every((x) => g.nodes.some((n) => n.key === x.from) && g.nodes.some((n) => n.key === x.to))).toBe(true);
    expect(g.nodes[0]!.key).toBe('');
  });

  it('the places are on the grid and no two nodes share one', () => {
    for (const [, rel] of files) {
      const g = graphOf(read(rel));
      for (const n of g.nodes) expect([n.x, n.y]).toEqual([n.col * COL_GAP, n.row * ROW_GAP]);
      expect(new Set(g.nodes.map((n) => `${n.col}/${n.row}`)).size).toBe(g.nodes.length);
    }
  });
});

describe('a long playbook folds to its pane', () => {
  const long = () => graphOf(text(`## repeat\nid: rounds\nuntil: agent says done\nmax: 9\n\n${Array.from({ length: 11 }, (_, i) => `### phase S${i}\nid: s${i}\n> do ${i}\n`).join('\n')}`));
  const pane = { w: 680, h: 778 };

  it('is readable in a narrow pane, and one line stays where it fits', () => {
    const g = long(), f = wrapped(g, pane);
    expect(f.folds!.lines.length).toBeGreaterThan(1);
    expect(fitBounds(f.folds!.frame, pane, 8).zoom).toBeGreaterThan(0.5);
    expect(new Set(f.nodes.map((n) => `${n.x}/${n.y}`)).size).toBe(g.nodes.length);
    expect(wrapped(g, { w: 6000, h: 900 })).toBe(g);
    expect(wrapped(g, { w: 0, h: 0 })).toBe(g);
  });

  const chips = () => graphOf(text('## repeat\nuntil: `npm test` passes\nmax: 5\n\n### phase fix\n> Fix it.\n\n## phase plan\nnext: end-1\n> Write a plan.\n\n## run `npm test`\n\n## end\n\n## verify\nagainst: plan\non-fail: plan (max 2)\n\n## end\n'));
  const all: Array<[string, () => Graph]> = [['long', long], ['chips', chips], ...files.map(([n]): [string, () => Graph] => [n, () => graphOf(load(n))])];
  const sizes = [500, 680, 900, 1200].flatMap((w) => [350, 500, 700].map((h) => [w, h] as const));
  it.each(all.flatMap(([n, g]) => sizes.map(([w, h]): [string, number, number, () => Graph] => [n, w, h, g])))('no wire crosses a node: %s at %i x %i', (_name, w, h, make) => {
    const f = wrapped(make(), { w, h });
    if (!f.folds) return;
    const route = router(f.folds), box = new Map(f.nodes.map((n) => [n.key, boxOf(n)]));
    for (const x of f.wires.filter((y) => y.kind !== 'disc')) {
      const from = box.get(x.from)!, to = box.get(x.to)!;
      const p = (route(anchor(from, x.port), anchor(to, 'in'), [...box.values()].filter((r) => r !== from && r !== to), x.port === 'fail').d.match(/-?[\d.]+/g) ?? []).map(Number);
      const pts = p.flatMap((v, i) => (i % 2 ? [] : [{ x: v, y: p[i + 1]! }]));
      for (const [i, b] of pts.slice(1).entries()) for (let t = 0.02; t < 1; t += 0.02) {
        const a = pts[i]!, q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        for (const [k, r] of box) expect(q.x > r.x && q.x < r.x + r.w && q.y > r.y && q.y < r.y + r.h, `${x.key} over ${k}`).toBe(false);
      }
    }
  });
});

describe('the examples as tables', () => {
  it('upload-retry: the loop Check sits right after the run, exits to verify-1, goes back from fix', () => {
    const g = graphOf(load('upload-retry'));
    expect(node(g, 'repeat-1').role).toBe('check');
    expect(one(g, 'run-1', 'repeat-1', 'next').port).toBe('out');
    expect(one(g, 'repeat-1', 'verify-1', 'exit').port).toBe('yes');
    expect(one(g, 'repeat-1', 'fix', 'no').port).toBe('no');
    expect(one(g, 'fix', 'run-1', 'back')).toMatchObject({ port: 'out', max: 5 });
    expect(from(g, 'repeat-1')).toHaveLength(2);
    // the entry of the loop is its first kid, not the Check
    expect(one(g, 'implement', 'run-1', 'next').port).toBe('out');
    expect(g.wires.some((x) => x.to === 'repeat-1' && x.from === 'implement')).toBe(false);
    expect(node(g, 'repeat-1').tries).toBe(5);
    const fail = one(g, 'verify-1', 'implement', 'fail');
    expect(fail).toMatchObject({ port: 'fail', max: 2, link: { kind: 'on-fail', index: 0 } });
    expect(one(g, 'verify-1', 'plan', 'against').link).toEqual({ kind: 'against', index: -1 });
    expect(node(g, 'verify-1').ports).toContain('fail');
    expect(node(g, 'run-1').ports).toContain('fail');
    // the approve gate: a fixed loop that cannot be rewired
    expect(one(g, 'gate-1', 'gate-1', 'back').fixed).toBe(true);
    expect(one(g, 'gate-1', 'implement', 'yes').port).toBe('yes');
    expect(g.nodes.filter((n) => n.never)).toEqual([]);
  });

  it('safe-refactor: the same loop shape', () => {
    const g = graphOf(load('safe-refactor'));
    expect(one(g, 'run-2', 'repeat-1', 'next').port).toBe('out');
    expect(one(g, 'repeat-1', 'verify-1', 'exit').port).toBe('yes');
    expect(one(g, 'repeat-1', 'fix', 'no').port).toBe('no');
    expect(one(g, 'fix', 'run-2', 'back').max).toBe(3);
    expect(one(g, 'refactor', 'run-2', 'next').port).toBe('out');
  });

  it('bug-fix: the loop Check after the last kid goes back from the Check; the if Check has yes and no', () => {
    const g = graphOf(load('bug-fix'));
    expect(one(g, 'run-1', 'repeat-1', 'next').port).toBe('out');
    expect(one(g, 'repeat-1', 'if-1', 'exit').port).toBe('yes');
    expect(one(g, 'repeat-1', 'fix', 'back')).toMatchObject({ port: 'no', max: 4 });
    expect(one(g, 'gate-1', 'fix', 'yes').port).toBe('yes');   // the gate's yes enters the loop by its first kid
    expect(node(g, 'if-1').role).toBe('check');
    expect(node(g, 'if-1').ports).toEqual(['in', 'yes', 'no']);
    expect(one(g, 'if-1', 'gate-2', 'yes').port).toBe('yes');
    expect(one(g, 'if-1', 'say-1', 'no').port).toBe('no');
    expect(node(g, 'gate-1').ports).toEqual(['in', 'yes']);
  });

  it('tdd-loop: the Check after the first run, an extra exit from the second', () => {
    const g = graphOf(load('tdd-loop'));
    expect(one(g, 'run-1', 'repeat-1', 'next').port).toBe('out');
    expect(one(g, 'repeat-1', 'playbook-1', 'exit').port).toBe('yes');
    expect(one(g, 'repeat-1', 'green', 'no').port).toBe('no');
    expect(one(g, 'run-2', 'playbook-1', 'exit').port).toBe('out');
    expect(one(g, 'run-2', 'red', 'back').max).toBe(8);
    expect(g.wires.filter((x) => x.kind === 'exit').map((x) => x.from).sort()).toEqual(['repeat-1', 'run-2']);
    expect(from(g, 'run-1', 'exit')).toEqual([]);
  });

  it('flow: a split, two joins, a free block by next, an if with else, a nested repeat', () => {
    const g = graphOf(load('flow'));
    expect(node(g, 'fork-1').role).toBe('split');
    const branches = from(g, 'fork-1', 'next');
    expect(branches.map((x) => x.to)).toEqual(['a', 'b']);
    expect(branches.map((x) => x.link)).toEqual([{ kind: 'next', index: 0 }, { kind: 'next', index: 1 }]);
    expect(one(g, 'a', 'end-2', 'next').port).toBe('out');
    expect(node(g, 'end-2').role).toBe('cap');
    const joins = g.wires.filter((x) => x.kind === 'join');
    expect(joins.map((x) => `${x.from}>${x.to}`)).toEqual(['end-2>merge', 'end-3>merge']);
    expect(joins.every((x) => x.link === undefined)).toBe(true);
    // the nested repeat: the run leaves the INNER loop, and the outer loop's Check comes after it
    expect(one(g, 'merge', 'run-1', 'next').port).toBe('out');
    expect(one(g, 'run-1', 'repeat-2', 'next').port).toBe('out');
    expect(one(g, 'repeat-2', 'repeat-1', 'exit').port).toBe('yes');
    expect(one(g, 'repeat-2', 'patch', 'no').port).toBe('no');
    expect(one(g, 'patch', 'run-1', 'back')).toMatchObject({ max: 2, port: 'out' });
    expect(one(g, 'repeat-1', 'if-1', 'yes').port).toBe('yes');
    expect(one(g, 'repeat-1', 'run-1', 'back')).toMatchObject({ max: 3, port: 'no' });
    expect(g.wires.filter((x) => x.kind === 'back')).toHaveLength(2);
    expect(g.nodes.filter((n) => n.role === 'check').map((n) => n.key).sort()).toEqual(['if-1', 'repeat-1', 'repeat-2']);
    // the if: yes to its first kid, no to its first else step; both lists run on into wrap
    expect(one(g, 'if-1', 'ship', 'yes').port).toBe('yes');
    expect(one(g, 'if-1', 'say-1', 'no').port).toBe('no');
    expect(one(g, 'ship', 'wrap', 'next').port).toBe('out');
    expect(one(g, 'say-1', 'wrap', 'next').port).toBe('out');
    // the free block reached by next:
    expect(one(g, 'wrap', 'shared', 'next').link).toEqual({ kind: 'next', index: 0 });
    expect(from(g, 'wrap')).toHaveLength(1);
    expect(one(g, 'shared', 'end-4', 'next').port).toBe('out');
    expect(g.nodes.filter((n) => n.never)).toEqual([]);
    // the splitting end has no node
    expect(g.nodes.some((n) => n.key === 'end-1')).toBe(false);
  });

  it('review-pass (a block file) draws as a chain', () => {
    const g = graphOf(load('review-pass'));
    expect(one(g, 'review', 'fix', 'next').port).toBe('out');
    expect(one(g, 'fix', 'gate-1', 'next').port).toBe('out');
    expect(from(g, 'gate-1')).toEqual([]);   // the last step, and not an approve gate: no fixed loop
  });
});

describe('loops in a loop', () => {
  it('a passing check leaves its own loop and goes on to the next step, and every step is reached in order', () => {
    const loop = (n: number) => `### repeat\nid: loop-${n}\nuntil: \`gate ${n}\` passes\nmax: 3\n\n#### phase W${n}\nid: work-${n}\n> do it\n\n#### run \`gate ${n}\`\nid: check-${n}\n`;
    const g = graphOf(text(`## repeat\nid: rounds\nuntil: agent says done\nmax: 9\n\n### phase Pick\nid: pick\n> pick\n\n${loop(1)}\n${loop(2)}\n### phase Last\nid: last\n> stop?\n`));
    expect(one(g, '', 'pick', 'next').port).toBe('out');
    expect(one(g, 'check-1', 'loop-1', 'next').port).toBe('out');
    expect(one(g, 'loop-1', 'work-2', 'exit').port).toBe('yes');
    expect(one(g, 'loop-1', 'work-1', 'back')).toMatchObject({ port: 'no', max: 3 });
    expect(one(g, 'loop-2', 'last', 'exit').port).toBe('yes');
    expect(one(g, 'last', 'rounds', 'next').port).toBe('out');
    expect(from(g, 'rounds').map((x) => [x.to, x.kind])).toEqual([['pick', 'back']]);
    expect(g.nodes.filter((n) => n.never)).toEqual([]);
    const order = ['', 'pick', 'work-1', 'check-1', 'loop-1', 'work-2', 'check-2', 'loop-2', 'last', 'rounds'];
    expect(order.map((k) => node(g, k).col)).toEqual(order.map((_, i) => i));
  });
});

describe('special nodes', () => {
  it('Start is the empty key, first, with no in port, and wires to the first stack step', () => {
    const g = graphOf(load('bug-fix'));
    expect(g.nodes[0]).toMatchObject({ key: '', role: 'start', family: expect.any(String), col: 0 });
    expect(g.nodes[0]!.ports).toEqual(['out']);
    expect(one(g, '', 'reproduce', 'next').key).toBe('/out/reproduce');
  });

  it('loose subtrees get l:<key> and role loose and no wire', () => {
    const w = load('bug-fix');
    const loose = [{ key: 'l1', at: { x: 5, y: 5 }, step: structuredClone(w.steps[0]!) }];
    const g = graphOf(w, loose);
    const n = node(g, 'l:l1');
    expect(n).toMatchObject({ role: 'loose', kind: w.steps[0]!.kind });
    expect(g.wires.some((x) => x.from === 'l:l1' || x.to === 'l:l1')).toBe(false);
    expect(n.row).toBeGreaterThan(Math.max(...g.nodes.filter((m) => m.role !== 'loose').map((m) => m.row)));
  });

  it('a step skipped by a forward next is never reached', () => {
    const w = text('## phase a\nnext: c\n\n## phase b\n\n## phase c\n');
    const g = graphOf(w);
    expect(g.nodes.filter((n) => n.never).map((n) => n.key)).toEqual(['b']);
    expect(one(g, 'a', 'c', 'next').link).toEqual({ kind: 'next', index: 0 });
    expect(one(g, 'b', 'c', 'next').port).toBe('out');
  });

  it('disc wires go to the nodes whose view has a disc, and stop at a step that opens a slice', () => {
    const opens = Object.values(KINDS).find((v) => v.slice === 'opens')!;
    const w = text(`## phase p1\n\n## say\n\n## ${opens.kind} sw\nmodel: m1\n\n## phase p2\n`);
    const g = graphOf(w);
    const disc = g.wires.filter((x) => x.kind === 'disc');
    expect(disc.map((x) => x.to)).toEqual(['p1', 'say-1']);
    expect(disc.every((x) => x.from === '')).toBe(true);
    expect(new Set(g.wires.map((x) => x.key)).size).toBe(g.wires.length);
    expect(node(g, 'p1').family).toBe(familyOf(w.steps[0]!.kind));
    expect(node(g, 'p1').family).toBe(viewOf(w.steps[0]!.kind).node!.family);
  });

  it('a kind nobody serves is a plain step, and an empty workflow is Start alone', () => {
    const w = text('## phase a\n');
    w.steps.push({ id: 'z', kind: 'nothing-like-it' as never, attrs: {}, cards: [], links: [] });
    const g = graphOf(w);
    expect(node(g, 'z')).toMatchObject({ role: 'step', family: 'nothing-like-it' });
    expect(graphOf({ ...w, steps: [] }).nodes.map((n) => n.key)).toEqual(['']);
  });
});

describe('families', () => {
  it('familyOf follows the served node data, never a literal', () => {
    const say = Object.values(KINDS).find((v) => v.node && v.node.family !== v.kind)!;
    expect(familyOf(say.kind)).toBe(say.node!.family);
    expect(familyOf('nothing-like-it')).toBe('nothing-like-it');
    expect(members(say.node!.family).map((v) => v.kind)).toContain(say.kind);
    expect(members(say.node!.family)[0]!.kind).toBe(say.node!.family);   // by order: the default first
  });

  it('menuEntries are the five families with a menu, in order', () => {
    const want = Object.values(KINDS).filter((v) => v.node?.menu && v.node.family === v.kind);
    expect(menuEntries().map((e) => e.family)).toEqual(want.map((v) => v.kind));
    expect(menuEntries().map((e) => e.label)).toEqual(want.map((v) => v.node!.menu!.label));
    expect(menuEntries()).toHaveLength(5);
  });

  it('checkFamily and forkFamily follow the group and manyNext flags', () => {
    expect(checkFamily()).toBe(familyOf(Object.values(KINDS).find((v) => v.group === 'kids')!.kind));
    expect(forkFamily()).toBe(Object.values(KINDS).find((v) => v.manyNext)!.kind);
    expect(members(checkFamily()!).some((v) => v.group === 'kids+else')).toBe(true);
  });
});
