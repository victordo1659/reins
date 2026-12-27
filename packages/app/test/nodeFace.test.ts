import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseWorkflow, type Workflow } from '@reins/core';
import { flatSteps } from '../src/canvas.js';
import { KINDS, setKinds, viewOf } from '../src/canvasKinds.js';
import { Icon, glyphOf } from '../src/icons.js';
import { graphOf, type GNode } from '../src/graph.js';
import { ENDED, StatusCtx } from '../src/StepChips.js';
import { DiscCtx, NodeFace, RoleModelCtx } from '../src/NodeFace.js';
import { served } from './app-pack.js';

const read = (name: string): Workflow => {
  const p = parseWorkflow(fs.readFileSync(new URL(`../../../examples/${name}.reins.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow, name).toBeDefined();
  return p.workflow!;
};
type Ctx = { status?: Record<string, { state?: string; refusals: number; cost: number }>; ended?: { id: string; phase: keyof typeof ENDED } };
const draw = (w: Workflow, n: GNode, sel = false, ctx: Ctx = {}) => {
  const step = flatSteps(w.steps).find((s) => s.id === n.key);
  const value = { status: (ctx.status ?? {}) as never, show: !!ctx.status || !!ctx.ended, ended: ctx.ended };
  return renderToStaticMarkup(createElement(StatusCtx.Provider, { value }, createElement(NodeFace, { n, step, sel })));
};
const ports = (html: string) => [...html.matchAll(/class="cv-port"[^>]*data-port="(\w+)"|data-port="(\w+)"[^>]*class="cv-port"/g)].map((m) => m[1] ?? m[2]);
const plusses = (html: string) => [...html.matchAll(/<button[^>]*class="cv-plus"[^>]*>/g)].map((m) => /data-port="(\w+)"/.exec(m[0])![1]);
const find = (g: ReturnType<typeof graphOf>, pick: (n: GNode) => boolean) => g.nodes.find(pick)!;

const upload = read('upload-retry');
const gUp = graphOf(upload);
const bug = read('bug-fix');
const gBug = graphOf(bug);

afterEach(() => setKinds(served().kinds));

describe('the ports follow the flags of the view', () => {
  it('a Check has yes and no; the one that takes a body and an else has them too; a pause has yes only', () => {
    const loop = find(gUp, (n) => n.role === 'check' && viewOf(n.kind!).group === 'kids');
    expect(ports(draw(upload, loop))).toEqual(['in', 'yes', 'no']);
    const path = find(gBug, (n) => n.role === 'check' && viewOf(n.kind!).group === 'kids+else');
    expect(ports(draw(bug, path))).toEqual(['in', 'yes', 'no']);
    const pause = find(gUp, (n) => n.role === 'check' && !viewOf(n.kind!).group);
    expect(ports(draw(upload, pause))).toEqual(['in', 'yes']);
  });
  it('a view that fails has a fail port, and a fail port has no plus (D28)', () => {
    const cmd = find(gUp, (n) => !!viewOf(n.kind ?? '').fails);
    const html = draw(upload, cmd);
    expect(ports(html)).toEqual(['in', 'out', 'fail']);
    expect(plusses(html)).toEqual(['out']);
    expect(html).not.toMatch(/cv-plus[^>]*data-port="fail"|data-port="fail"[^>]*cv-plus/);
  });
  it('Start has no in port and says Start; a plain step has in and out', () => {
    const start = gUp.nodes[0]!;
    const html = draw(upload, start);
    expect(ports(html)).toEqual(['out']);
    expect(html).toContain('cv-start');
    expect(html).toContain('Start');
    expect(html).not.toContain('data-id=');
    const plain = find(gUp, (n) => n.role === 'step' && !viewOf(n.kind!).fails);
    expect(ports(draw(upload, plain))).toEqual(['in', 'out']);
  });
  it('a cap has in (and out for a join), and a loose node has none', () => {
    const flow = parseWorkflow(fs.readFileSync(new URL('../../server/test/fixtures/flow.reins.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')).workflow!;
    const cap = find(graphOf(flow), (n) => n.role === 'cap');
    // a branch's cap gets an out port only to carry its join wire
    expect(ports(draw(upload, cap))).toEqual(cap.ports);
    expect(cap.ports).not.toContain('yes');
    expect(plusses(draw(upload, cap))).toEqual(cap.ports.includes('out') ? ['out'] : []);
    const loose: GNode = { ...gUp.nodes[1]!, key: 'l:1', role: 'loose', ports: [] };
    expect(ports(draw(upload, loose))).toEqual([]);
  });
  it('a loose node says "Not connected" and carries the mark the stylesheet dims; a step in the file does not', () => {
    const loose: GNode = { ...gUp.nodes[1]!, key: 'l:1', role: 'loose', ports: [] };
    const html = draw(upload, loose);
    expect(html).toContain('Not connected');
    expect(html).toContain('data-loose');
    expect(draw(upload, gUp.nodes[1]!)).not.toContain('data-loose');
    expect(draw(upload, gUp.nodes[1]!)).not.toContain('Not connected');
    expect(fs.readFileSync(new URL('../src/canvas.css', import.meta.url), 'utf8')).toMatch(/\.cv-face\[data-loose\]\s*\{[^}]*opacity/);
  });
  it('every port is a button out of the tab order, named by its words and the node', () => {
    const cmd = find(gUp, (n) => !!viewOf(n.kind ?? '').fails);
    const html = draw(upload, cmd);
    for (const b of html.match(/<button[^>]*>/g)!) expect(b).toContain('tabindex="-1"');
    expect(html).toMatch(/aria-label="[^"]+ of [^"]+"/);
  });
});

describe('the face', () => {
  const first = find(gUp, (n) => n.role === 'step' && n.key !== '');
  it('is a group named by the family label, the title and the state; it carries the colour token', () => {
    const view = viewOf(first.kind!);
    const label = viewOf(first.family).node?.menu?.label ?? viewOf(first.family).card?.label;
    const html = draw(upload, first, false, { status: { [first.key]: { state: 'active', refusals: 0, cost: 0 } } });
    expect(html).toContain('role="group"');
    expect(html).toContain(`data-id="${first.key}"`);
    expect(html).toContain(`data-colour="${view.colour}"`);
    expect(html).toContain(label!);
    expect(html).toMatch(new RegExp(`aria-label="${label}: [^"]*, running"`));
  });
  it('data-state and data-ended follow the status context; aria-current marks the running node', () => {
    const k = first.key;
    const run = draw(upload, first, false, { status: { [k]: { state: 'active', refusals: 0, cost: 0 } } });
    expect(run).toContain('data-state="active"');
    expect(run).toContain('aria-current="true"');
    expect(run).toContain('sx-livebadge');
    const wait = draw(upload, first, false, { status: { [k]: { state: 'waiting', refusals: 0, cost: 0 } } });
    expect(wait).toContain('data-state="waiting"');
    expect(wait).toContain('Needs you');
    const ended = draw(upload, first, false, { status: { [k]: { state: 'failed', refusals: 0, cost: 0 } }, ended: { id: k, phase: 'stopped' } });
    expect(ended).toContain('data-ended="stopped"');
    expect(ended).toContain(ENDED.stopped);
    expect(ended).not.toContain('aria-current');
    const rest = draw(upload, first);
    expect(rest).not.toContain('data-state');
    expect(rest).not.toContain('data-ended');
    expect(rest).not.toContain('aria-current');
  });
  it('a step is dim until the run reaches it, and with no run nothing is', () => {
    const k = first.key, other = { other: { state: 'active', refusals: 0, cost: 0 } };
    const dim = (state: string | undefined, more = {}) => draw(upload, first, false, { status: { ...other, ...(state ? { [k]: { state, refusals: 0, cost: 0, ...more } } : {}) } }).includes('data-ahead');
    expect(dim(undefined)).toBe(true);
    for (const s of ['active', 'waiting', 'done', 'failed']) expect(dim(s), s).toBe(false);
    expect(dim('done', { ahead: true })).toBe(true);   // the next round has not reached it yet
    expect(draw(upload, first)).not.toContain('data-ahead');
    expect(draw(upload, gUp.nodes[0]!, false, { status: other })).not.toContain('data-ahead');   // Start
    expect(draw(upload, first, false, { status: { [k]: { refusals: 0, cost: 0 } }, ended: { id: k, phase: 'stopped' } })).not.toContain('data-ahead');
  });
  it('is marked selected only when sel is set', () => {
    expect(draw(upload, first, true)).toContain('sx-sel');
    expect(draw(upload, first, false)).not.toContain('sx-sel');
  });
  it('a node skipped by a link says so, and a loop says how many tries', () => {
    expect(draw(upload, { ...first, never: true })).toContain('data-never');
    const loop = find(gUp, (n) => n.tries !== undefined);
    expect(draw(upload, loop)).toContain(`up to ${loop.tries} tries`);
  });
  it('only a node whose view has the disc wears the diamond', () => {
    const disc = find(gUp, (n) => !!viewOf(n.kind ?? '').node?.disc);
    expect(draw(upload, disc)).toContain('cv-diamond');
    const plain = find(gUp, (n) => n.role === 'step' && !viewOf(n.kind!).node?.disc);
    expect(draw(upload, plain)).not.toContain('cv-diamond');
    expect(draw(upload, gUp.nodes[0]!)).toContain('cv-disc');
  });
});

describe('the model of a step', () => {
  it('is its own, else its role\'s, else the chat\'s', () => {
    const w = parseWorkflow('---\nreins: 1\nname: t\nalways: []\n---\n\n## subagent Build\nid: a\nrole: build\n> x\n\n## subagent Judge\nid: b\nrole: review\n> x\n\n## subagent Own\nid: c\nmodel: m-9\nrole: build\n> x\n').workflow!;
    const sub = (id: string) => {
      const face = createElement(NodeFace, { n: find(graphOf(w), (n) => n.key === id), step: flatSteps(w.steps).find((s) => s.id === id), sel: false });
      return renderToStaticMarkup(createElement(DiscCtx.Provider, { value: 'Chat model' }, createElement(RoleModelCtx.Provider, { value: (r: string) => (r === 'build' ? 'Build model' : undefined) }, face)));
    };
    expect(sub('a')).toContain('Build model');
    expect(sub('b')).toContain('Chat model');
    expect(sub('c')).toContain('m-9');
  });
});

describe('unknown and empty', () => {
  it('a kind nobody serves gets the unknown face', () => {
    const n: GNode = { ...first(), key: 'z', kind: 'nothing-like-it', family: 'nothing-like-it' };
    const html = renderToStaticMarkup(createElement(NodeFace, { n, sel: false }));
    expect(html).toContain('unknown block');
    expect(html).toContain('data-id="z"');
  });
  it('nothing throws while KINDS is empty', () => {
    const n = first();
    setKinds([]);
    expect(Object.keys(KINDS)).toEqual([]);
    expect(() => draw(upload, n)).not.toThrow();
    expect(() => draw(upload, gUp.nodes[0]!)).not.toThrow();
  });
  function first(): GNode { return find(gUp, (x) => x.role === 'step' && x.key !== ''); }
});

describe('the editor mounts the canvas', () => {
  const src = fs.readFileSync(new URL('../src/TextTab.tsx', import.meta.url), 'utf8');
  it('TextTab imports neither Workspace nor Palette, and mounts Canvas with the session model disc', () => {
    expect(src).not.toMatch(/from '\.\/(Workspace|Palette)\.js'/);
    expect(src).toMatch(/from '\.\/CanvasView\.js'/);
    expect(src).toContain('DiscCtx.Provider');
  });
  it('the deleted files are gone', () => {
    for (const f of ['BlocksPane.tsx', 'LinkLayer.tsx', 'arrows.ts', 'Palette.tsx', 'useDrag.ts', 'gesture.ts', 'fold.ts', 'Workspace.tsx']) expect(fs.existsSync(new URL(`../src/${f}`, import.meta.url)), f).toBe(false);
  });
});

describe('ported from the old block face', () => {
  it('the glyph follows the colour and the shape, never the kind name', () => {
    const node = find(gUp, (n) => n.role === 'step' && n.key !== '');
    expect(draw(upload, node)).toContain(renderToStaticMarkup(createElement(Icon, { name: glyphOf(viewOf(node.kind!)) })));
    expect(glyphOf(viewOf('end'))).toBe('halt');
    expect(glyphOf(viewOf('if'))).toBe('split');
    expect(glyphOf(viewOf('phase'))).toBe('msg');
    expect(glyphOf(viewOf('run'))).toBe('term');
    expect(glyphOf(viewOf('repeat'))).toBe('cycle');
    expect(glyphOf(viewOf('verify'))).toBe('tick');
    expect(glyphOf(viewOf('subagent'))).toBe('reins');
  });
  it('the handles keep the order of the model: in, out, then fail', () => {
    const verify = find(gUp, (n) => !!viewOf(n.kind ?? '').against || !!viewOf(n.kind ?? '').fails);
    expect(ports(draw(upload, verify))).toEqual(verify.ports);
    const order = verify.ports.filter((p) => p === 'fail');
    expect(order.length).toBe(viewOf(verify.kind!).fails ? 1 : 0);
  });
});
