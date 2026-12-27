import type { Step, Workflow } from '@reins/core';
import { stackEnd } from './blocks.js';
import { AGAINST, flatSteps } from './canvas.js';
import { viewOf } from './canvasKinds.js';
import { COND_VIEWS } from './condKinds.js';
import type { Loose } from './editorState.js';
import { familyOf } from './families.js';
import { boundsOf, fitBounds, type Pt, type Rect } from './surface.js';

// The canvas as a projection of the model (W2 spec 4.2): pure, no kind name; the flags of the served views say what each step is.
export type PortName = 'in' | 'out' | 'yes' | 'no' | 'fail';
export type NodeRole = 'start' | 'step' | 'check' | 'split' | 'cap' | 'loose';
export type GWireKind = 'next' | 'yes' | 'no' | 'back' | 'fail' | 'against' | 'join' | 'exit' | 'disc';
export interface GNode { key: string; role: NodeRole; kind?: string; family: string; col: number; row: number; x: number; y: number; ports: PortName[]; never?: true; tries?: number }
export interface GWire { key: string; from: string; port: PortName; to: string; kind: GWireKind; label?: string; max?: number; fixed?: true; link?: { kind: string; index: number } }
export interface Graph { nodes: GNode[]; wires: GWire[]; folds?: Folds }
/** A long playbook folded into lines: where each line starts and ends, and the box all of it takes with the wires around it. */
export interface Folds { cols: number; lines: Array<{ top: number; bottom: number }>; frame: Rect }
export const NODE_W = 252, NODE_H = 80, COL_GAP = 370, ROW_GAP = 128;
const LINE_GAP = 110, DISC_END = 240, EDGE = 76;   // between two lines run the wires; the model disc hangs under Start down to DISC_END
const READABLE = 0.4;   // one line that fits at this zoom stays: a short playbook with branches is clearer unfolded

function fold(g: Graph, cols: number): Graph {
  const flow = g.nodes.filter((n) => n.role !== 'loose'), put = new Map<string, Pt>(), lines: Folds['lines'] = [];
  let top = 0;
  for (let k = 0; k <= Math.max(...flow.map((n) => Math.floor(n.col / cols))); k++) {
    const mine = flow.filter((n) => Math.floor(n.col / cols) === k), rows = [...new Set(mine.map((n) => n.row))].sort((a, b) => a - b);
    for (const n of mine) put.set(n.key, { x: (n.col % cols) * COL_GAP, y: top + rows.indexOf(n.row) * ROW_GAP });
    const bottom = Math.max(top + (rows.length - 1) * ROW_GAP + NODE_H, k === 0 ? DISC_END : 0);
    lines.push({ top, bottom });
    top = bottom + LINE_GAP;
  }
  g.nodes.filter((n) => n.role === 'loose').forEach((n, i) => put.set(n.key, { x: (i % cols) * COL_GAP, y: top + Math.floor(i / cols) * ROW_GAP }));
  const nodes = g.nodes.map((n) => ({ ...n, ...put.get(n.key)! }));
  const right = Math.max(...nodes.map((n) => n.x)) + NODE_W, low = Math.max(lines.at(-1)!.bottom, ...nodes.map((n) => n.y + NODE_H));
  return { nodes, wires: g.wires, folds: { cols, lines, frame: { x: -EDGE, y: -EDGE, w: right + 2 * EDGE, h: low + 2 * EDGE } } };
}

/** The graph for a pane of this size: one line while that is readable, else folded into the lines that show it largest. `col` and `row` stay the flow's own. */
export function wrapped(g: Graph, view: { w: number; h: number }): Graph {
  const zoom = (r: Rect) => fitBounds(r, view, 8).zoom, all = boundsOf(g.nodes.map((n) => ({ x: n.x, y: n.y, w: NODE_W, h: NODE_H })))!;
  let best = g, size = zoom(all);
  if (view.w <= 0 || view.h <= 0 || size >= READABLE) return g;
  for (let cols = Math.max(...g.nodes.map((n) => n.col)); cols >= 2; cols--) {
    const f = fold(g, cols), z = zoom(f.folds!.frame);
    if (z > size) { best = f; size = z; }
  }
  return best;
}

const REVISE = 'Revise: changes, then asks again';
// What a run can take, and the ones that put a node one column on.
const FLOW: GWireKind[] = ['next', 'yes', 'no', 'fail', 'exit', 'join', 'back'];
const RANK: GWireKind[] = ['next', 'yes', 'no', 'fail', 'exit', 'join'];

// Where a step's run goes on: its target, how the wire is drawn and what it says.
type Succ = { to: string; kind: GWireKind; max?: number; label?: string; link?: GWire['link'] };
type Mode = 'mid' | 'head' | 'tail';
// A loop: `inner` = inside another loop; `leaves` = some step in it leaves the loop; `first` = the first such step that is not in a loop of its own.
interface Info { inner: boolean; leaves: boolean; first?: string }

const bare = (s: Succ | undefined): Succ | undefined => {
  if (!s) return s;
  const { link: _link, ...rest } = s;
  return rest;
};
const maxOf = (s: Step): number | undefined => {
  const n = Number(s.attrs.max);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function graphOf(w: Workflow, loose: Loose[] = []): Graph {
  const split = stackEnd(w);
  const stack = w.steps.slice(0, split), tail = w.steps.slice(split + 1);   // the step at `split` only splits the two
  const nodes: GNode[] = [], wires: GWire[] = [];
  const have = new Set<string>(), keys = new Set<string>(), inStack = new Set<string>(), needsOut = new Set<string>();

  const where = new Map<string, { list: Step[]; i: number }>();
  const index = (list: Step[]) => list.forEach((s, i) => { where.set(s.id, { list, i }); index(s.kids ?? []); index(s.else ?? []); });
  index(w.steps);

  // A command inside a loop leaves it when it passes (the loop's compile hands the loop to every such step, nested ones too, and the OUTERMOST loop writes last).
  const loops = new Map<string, Info>(), leaver = new Map<string, string>();
  const open: string[] = [];
  const scan = (list: Step[], crossed: boolean) => {
    for (const s of list) {
      const v = viewOf(s.kind);
      if (v.node?.leavesLoop && !v.group && !v.manyNext && !v.stops && open.length) {
        const owner = open[0]!;
        leaver.set(s.id, owner);
        for (const id of open) loops.get(id)!.leaves = true;
        const info = loops.get(owner)!;
        if (!crossed && info.first === undefined) info.first = s.id;
      }
      if (v.group === 'kids') {
        loops.set(s.id, { inner: open.length > 0, leaves: false });
        open.push(s.id);
        scan(s.kids ?? [], crossed || open.length > 1);
        open.pop();
      } else if (v.group) { scan(s.kids ?? [], crossed); scan(s.else ?? [], crossed); }
    }
  };
  scan(w.steps, false);
  // mid: the Check sits right after the first command that leaves; head: the loop only goes back (its commands leave); tail: the Check is after the body.
  const modeOf = (id: string): Mode => {
    const i = loops.get(id)!;
    return i.inner ? (i.leaves ? 'head' : 'tail') : i.first !== undefined ? 'mid' : i.leaves ? 'head' : 'tail';
  };
  const exits = new Map<string, Succ | undefined>();   // outermost loop -> where it goes on

  const entry = (s: Step): string => (viewOf(s.kind).group === 'kids' && modeOf(s.id) !== 'head' && s.kids?.length ? entry(s.kids[0]!) : s.id);

  const wire = (from: string, port: PortName, to: string, kind: GWireKind, extra: Partial<GWire> = {}) => {
    const key = `${from}/${port}/${to}`;
    if (keys.has(key)) return;
    keys.add(key);
    wires.push({ key, from, port, to, kind, ...extra });
  };
  const via = (from: string, port: PortName, s: Succ | undefined, as: GWireKind, label?: string) => {
    if (!s) return;
    const lab = s.kind === 'next' ? label : s.label ?? label;
    wire(from, port, s.to, s.kind === 'next' ? as : s.kind, { ...(s.max !== undefined ? { max: s.max } : {}), ...(lab !== undefined ? { label: lab } : {}), ...(s.link ? { link: s.link } : {}) });
  };
  const add = (s: Step, role: NodeRole, ports: PortName[], stacked: boolean, extra: Partial<GNode> = {}) => {
    if (have.has(s.id)) return;
    have.add(s.id);
    if (stacked) inStack.add(s.id);
    nodes.push({ key: s.id, role, kind: s.kind, family: familyOf(s.kind), col: 0, row: 0, x: 0, y: 0, ports, ...extra });
  };

  // The last node of a branch: where its run ends, or the last step of its list.
  const lastOf = (id: string): string => {
    const seen = new Set<string>();
    let cur = id;
    for (;;) {
      const at = where.get(cur);
      if (!at || seen.has(cur)) return cur;
      seen.add(cur);
      const s = at.list[at.i]!, v = viewOf(s.kind);
      if (v.stops) return cur;
      const link = v.manyNext ? undefined : s.links.find((l) => l.kind === 'next');
      const nx = link ? link.to : at.list[at.i + 1]?.id;
      if (nx === undefined) return cur;
      cur = nx;
    }
  };

  const walk = (list: Step[], cont: Succ | undefined, stacked: boolean) => {
    list.forEach((s, i) => {
      const nx = list[i + 1];
      place(s, nx ? { to: entry(nx), kind: 'next' } : cont, stacked);
    });
  };

  const place = (s: Step, after: Succ | undefined, stacked: boolean) => {
    const v = viewOf(s.kind), words = v.node?.ports ?? {};
    if (v.stops) { add(s, 'cap', ['in'], stacked); return; }
    const at = v.manyNext ? -1 : s.links.findIndex((l) => l.kind === 'next');
    const nl = s.links[at];
    // its own `next` link replaces falling through
    const S: Succ | undefined = nl ? { to: nl.to, kind: 'next', ...(nl.max !== undefined ? { max: nl.max } : {}), link: { kind: 'next', index: at } } : after;
    const kids = s.kids ?? [], other = s.else ?? [];
    const tries = maxOf(s);

    if (v.manyNext) {
      add(s, 'split', ['in', 'out'], stacked);
      const heads = s.links.flatMap((l, i) => (l.kind === 'next' ? [{ l, i }] : []));
      for (const { l, i } of heads) wire(s.id, 'out', l.to, 'next', { link: { kind: 'next', index: i }, ...(l.max !== undefined ? { max: l.max } : {}) });
      if (!heads.length) via(s.id, 'out', S, 'next');
      else if (S) for (const { l } of heads) { const last = lastOf(l.to); needsOut.add(last); wire(last, 'out', S.to, 'join'); }
    } else if (v.group === 'kids') {
      const mode = modeOf(s.id), back: Succ | undefined = kids.length ? { to: entry(kids[0]!), kind: 'back', ...(tries ? { max: tries } : {}), ...(words.back ? { label: words.back } : {}) } : undefined;
      if (!loops.get(s.id)!.inner) exits.set(s.id, S);
      if (mode === 'head') {
        add(s, 'step', ['in', 'out'], stacked, tries ? { tries } : {});
        if (back) wire(s.id, 'out', back.to, 'next');
        walk(kids, back, stacked);
      } else if (mode === 'mid') {
        add(s, 'check', ['in', 'yes', 'no'], stacked, tries ? { tries } : {});
        walk(kids, back, stacked);
      } else {
        add(s, 'check', ['in', 'yes', 'no'], stacked, tries ? { tries } : {});
        walk(kids, { to: s.id, kind: 'next' }, stacked);
        via(s.id, 'yes', S, 'yes', words.yes);
        if (back) wire(s.id, 'no', back.to, 'back', { ...(back.max !== undefined ? { max: back.max } : {}), ...(back.label ? { label: back.label } : {}) });
      }
    } else if (v.group) {
      add(s, 'check', ['in', 'yes', 'no'], stacked);
      walk(kids, bare(S), stacked);
      walk(other, bare(S), stacked);
      if (kids[0]) wire(s.id, 'yes', entry(kids[0]), 'yes', words.yes ? { label: words.yes } : {}); else via(s.id, 'yes', S, 'yes', words.yes);
      if (other[0]) wire(s.id, 'no', entry(other[0]), 'no', words.no ? { label: words.no } : {}); else via(s.id, 'no', S, 'no', words.no);
    } else if (v.line.includes('cond')) {
      add(s, 'check', ['in', 'yes'], stacked);
      via(s.id, 'yes', S, 'yes', words.yes);
      if (s.cond && COND_VIEWS[s.cond.t]?.gateOnly === true) wire(s.id, 'yes', s.id, 'back', { fixed: true, label: REVISE });
    } else {
      add(s, 'step', v.fails ? ['in', 'out', 'fail'] : ['in', 'out'], stacked);
      const lv = leaver.get(s.id), L = lv ? loops.get(lv) : undefined;
      if (lv && L && modeOf(lv) === 'mid' && L.first === s.id) {
        // the Check right after the command: yes leaves the loop, no goes on through the body
        const lw = viewOf(where.get(lv)!.list[where.get(lv)!.i]!.kind).node?.ports ?? {};
        wire(s.id, 'out', lv, 'next');
        via(lv, 'yes', exits.get(lv), 'exit', lw.yes);
        via(lv, 'no', S, 'no', lw.no);
      } else {
        via(s.id, 'out', S, 'next');
        if (lv) via(s.id, 'out', bare(exits.get(lv)), 'exit', viewOf(where.get(lv)!.list[where.get(lv)!.i]!.kind).node?.ports?.yes);
      }
    }
    s.links.forEach((l, i) => {
      if (l.kind === 'on-fail') wire(s.id, 'fail', l.to, 'fail', { link: { kind: 'on-fail', index: i }, ...(l.max !== undefined ? { max: l.max } : {}), ...(words.fail ? { label: words.fail } : {}) });
    });
    if (s.attrs.against) wire(s.id, 'out', s.attrs.against, 'against', { link: { kind: 'against', index: AGAINST } });
  };

  nodes.push({ key: '', role: 'start', family: 'start', col: 0, row: 0, x: 0, y: 0, ports: ['out'] });
  have.add('');
  if (stack[0]) wire('', 'out', entry(stack[0]), 'next');
  walk(stack, undefined, true);
  walk(tail, undefined, false);
  // the model disc: from Start to the main-model nodes, up to the first step that switches the model
  for (const s of flatSteps(stack)) {
    const v = viewOf(s.kind);
    if (v.slice === 'opens') break;
    if (v.node?.disc) wire('', 'in', s.id, 'disc');   // port 'in' keeps the key apart from the Start wire to the same step
  }
  for (const n of nodes) if (needsOut.has(n.key) && !n.ports.includes('out')) n.ports.push('out');
  const ends = wires.filter((x) => have.has(x.from) && have.has(x.to));
  wires.length = 0;
  wires.push(...ends);

  // Reached from Start by a run: a stack step that is not was skipped by a forward `next`.
  const adj = new Map<string, GWire[]>();
  for (const x of wires) if (FLOW.includes(x.kind)) adj.set(x.from, [...(adj.get(x.from) ?? []), x]);
  const reach = new Set<string>(['']);
  for (const k of reach) for (const x of adj.get(k) ?? []) reach.add(x.to);
  for (const n of nodes) if (inStack.has(n.key) && !reach.has(n.key)) n.never = true;

  // Layout: a column per step of the longest path from Start, a row per branch. The places of a drag are not kept (D12).
  const state = new Map<string, 1 | 2>(), backs = new Set<GWire>();
  const visit = (k: string, into: string[]) => {
    state.set(k, 1);
    for (const x of adj.get(k) ?? []) {
      if (state.get(x.to) === 1) backs.add(x);
      else if (!state.has(x.to)) visit(x.to, into);
    }
    state.set(k, 2);
    into.push(k);
  };
  const main: string[] = [], rest: string[] = [];
  visit('', main);
  for (const n of nodes) if (n.role !== 'loose' && !state.has(n.key)) visit(n.key, rest);
  const col = new Map<string, number>([['', 0]]), row = new Map<string, number>(), used = new Set<string>();
  let maxRow = -1;
  const lay = (order: string[]) => {
    for (const k of order) {
      const c = col.get(k) ?? 1;
      let r = row.get(k) ?? ++maxRow;
      while (used.has(`${c}/${r}`)) r++;
      used.add(`${c}/${r}`);
      col.set(k, c);
      row.set(k, r);
      maxRow = Math.max(maxRow, r);
      let given = false;
      for (const x of adj.get(k) ?? []) {
        if (!RANK.includes(x.kind) || backs.has(x) || x.to === k) continue;
        col.set(x.to, Math.max(col.get(x.to) ?? 0, c + 1));
        if (!row.has(x.to)) { row.set(x.to, given ? ++maxRow : r); given = true; }
      }
    }
  };
  lay(main.reverse());
  lay(rest.reverse());
  for (const l of loose) {
    const key = `l:${l.key}`;
    if (have.has(key)) continue;
    have.add(key);
    nodes.push({ key, role: 'loose', kind: l.step.kind, family: familyOf(l.step.kind), col: 0, row: 0, x: 0, y: 0, ports: [] });
    col.set(key, loose.indexOf(l));
    row.set(key, maxRow + 2);
  }
  for (const n of nodes) {
    n.col = col.get(n.key) ?? 0;
    n.row = row.get(n.key) ?? 0;
    n.x = n.col * COL_GAP;
    n.y = n.row * ROW_GAP;
  }
  return { nodes, wires };
}
