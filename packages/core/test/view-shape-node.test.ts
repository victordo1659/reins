import { describe, expect, it } from 'vitest';
import { viewShapeProblem } from '../src/viewShape.js';

const NODE = { family: 'phase', menu: { label: 'Ask AI', hint: 'Tell an AI what to do' }, variant: 'Main model', disc: true };
const view = (node?: unknown, over: Record<string, unknown> = {}) => ({
  kind: 'phase', order: 10, colour: 'soft', fields: [{ key: 'title', label: 'Title', input: 'text' }], line: [{ field: 'title' }], ...(node === undefined ? {} : { node }), ...over,
});
const MOD = { mod: { attrs: [], events: [] } };
const PACK = { mod: { attrs: [], events: [], pack: true as const } };

describe('view.node', () => {
  it('the phase node passes, for the pack and for a view that was served', () => {
    expect(viewShapeProblem(view(NODE), PACK)).toBeUndefined();
    expect(viewShapeProblem(view(NODE), { served: true })).toBeUndefined();
    expect(viewShapeProblem(view(NODE))).toBeUndefined();
  });

  it.each([
    ['a shape key', { family: 'phase', shape: 'box' }, /shape/],
    ['a menu on a kind that is not the family default', { family: 'other', menu: { label: 'x', hint: 'y' } }, /menu/],
    ['a 61 character label', { family: 'phase', menu: { label: 'x'.repeat(61), hint: 'y' } }, /label/],
    ['a port nobody knows', { family: 'phase', ports: { wait: 'x' } }, /wait/],
    ['leavesLoop that is not true', { family: 'phase', leavesLoop: 1 }, /leavesLoop/],
    ['disc that is not true', { family: 'phase', disc: 'x' }, /disc/],
    ['a menu with no hint', { family: 'phase', menu: { label: 'x' } }, /hint/],
    ['a node that is not an object', 'x', /node/],
  ])('refuses %s', (_name, node, words) => {
    const p = viewShapeProblem(view(node), PACK);
    expect(p).toMatch(words);
  });

  it('a view of a user mod may name only itself as its family', () => {
    expect(viewShapeProblem(view({ family: 'gate' }), MOD)).toMatch(/family/);
    expect(viewShapeProblem(view({ family: 'phase' }), MOD)).toBeUndefined();
    expect(viewShapeProblem(view({ family: 'gate' }), PACK)).toBeUndefined();
  });
});
