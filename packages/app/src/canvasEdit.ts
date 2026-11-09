import type { Step, StepKind, Workflow } from '@reins/core';
import { detachApart } from './arrange.js';
import { capBackward, insertSteps, newStep, placeOf, stackEnd, type Place } from './blocks.js';
import { flatSteps, setLink } from './canvas.js';
import { KINDS, capKind, viewOf } from './canvasKinds.js';
import { forkFamily } from './families.js';
import { graphOf, type PortName } from './graph.js';

// The gestures of the canvas as pure edits of the model (W2 B1): a wire or an add that cannot be made comes back as words, never as a changed file.
export type Refused = { refused: string; offer?: 'together' };
const no = (refused: string, offer?: 'together'): Refused => ({ refused, ...(offer ? { offer } : {}) });

const byId = (w: Workflow, id: string): Step | undefined => flatSteps(w.steps).find((s) => s.id === id);
const lists = (w: Workflow): Map<string, { list: Step[]; i: number }> => {
  const out = new Map<string, { list: Step[]; i: number }>();
  const look = (list: Step[]) => list.forEach((s, i) => { out.set(s.id, { list, i }); look(s.kids ?? []); look(s.else ?? []); });
  look(w.steps);
  return out;
};
// The steps a run visits from `id` on: its own `next` link, else the step under it; it stops at a step that ends the run.
function chainOf(w: Workflow, id: string): string[] {
  const at = lists(w), out: string[] = [];
  let cur: string | undefined = id;
  while (cur !== undefined && at.has(cur) && !out.includes(cur)) {
    out.push(cur);
    const { list, i }: { list: Step[]; i: number } = at.get(cur)!, s: Step = list[i]!, v = viewOf(s.kind);
    if (v.stops) break;
    const link: string | undefined = v.manyNext ? undefined : s.links.find((l) => l.kind === 'next')?.to;
    cur = link ?? list[i + 1]?.id;
  }
  return out;
}
// Every step of a fork's branches -> the first step of its branch.
function branchesOf(w: Workflow): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of flatSteps(w.steps)) {
    if (!viewOf(f.kind).manyNext) continue;
    for (const l of f.links) if (l.kind === 'next') for (const id of chainOf(w, l.to)) out.set(id, l.to);
  }
  return out;
}
// Two steps meet when the runs after each of them (not counting themselves) share a step.
const meet = (w: Workflow, a: string, b: string): boolean => {
  const later = chainOf(w, b).slice(1);
  return chainOf(w, a).slice(1).some((id) => later.includes(id));
};
const ancestors = (w: Workflow, id: string): string[] => {
  const out: string[] = [];
  const look = (list: Step[], up: string[]): boolean => list.some((s) => (s.id === id ? (out.push(...up), true) : look(s.kids ?? [], [...up, s.id]) || look(s.else ?? [], [...up, s.id])));
  look(w.steps, []);
  return out;
};
const sameList = (a: Place | undefined, b: Place | undefined): boolean => a !== undefined && b !== undefined && a.parent === b.parent && a.branch === b.branch;

export function addAfter(w: Workflow, at: { key: string; port: PortName }, name: string): { w: Workflow; id: string } | Refused {
  const family = name as StepKind;   // a family is named by its default kind
  if (!KINDS[family]?.fresh) return no(`"${name}" is not a kind that can be added.`);
  if (at.port === 'fail') return no('Nothing is added on a failure port: draw its wire to a step you have.');
  if (at.port === 'in') return no('Nothing is added on an in port: add after the step before it.');
  const node = graphOf(w).nodes.find((n) => n.key === at.key);
  if (!node || !node.ports.includes(at.port)) return no(`There is no ${at.port} port on "${at.key}".`);
  const s = byId(w, at.key);
  const put = (to: Place) => { const st = newStep(w, family); return { w: insertSteps(w, [st], to), id: st.id }; };
  if (node.role === 'start') return put({ branch: 'kids', index: 0 });
  if (!s || node.role === 'cap' || node.role === 'loose') return no('Nothing is added after this block.');
  const v = viewOf(s.kind), here = placeOf(w, s.id)!;

  if (v.manyNext) {
    // a new branch: a free block behind the end, with an end in front when the block above would run on into it
    const st = newStep(w, family);
    const r = detachApart(insertSteps(w, [st], { branch: 'kids', index: stackEnd(w) }), st.id);
    if (!r) return no('The new branch could not be placed.');
    const m = structuredClone(r.w);
    byId(m, s.id)!.links.push({ kind: 'next', to: st.id });
    return { w: m, id: st.id };
  }
  if (v.group === 'kids') {
    if (node.role === 'check') {
      if (at.port === 'yes') return put({ ...here, index: here.index + 1 });
      // a Check right after its command: the no wire goes on to the step under the command (a `no` wire), so the new step goes in front of that one
      const to = graphOf(w).wires.find((x) => x.from === s.id && x.port === 'no' && x.kind === 'no')?.to;
      const path = to === undefined ? [] : [...ancestors(w, to), to], kid = path[path.indexOf(s.id) + 1];
      const index = kid === undefined || !path.includes(s.id) ? -1 : (s.kids ?? []).findIndex((k) => k.id === kid);
      return put({ parent: s.id, branch: 'kids', index: index < 0 ? s.kids?.length ?? 0 : index });
    }
    return put({ parent: s.id, branch: 'kids', index: 0 });
  }
  if (v.group) return put({ parent: s.id, branch: at.port === 'no' ? 'else' : 'kids', index: 0 });
  if (s.links.some((l) => l.kind === 'next')) return no('This block jumps elsewhere with a next link: add after the block it jumps to.');
  return put({ ...here, index: here.index + 1 });
}

export function wireTo(w: Workflow, from: { key: string; port: PortName }, to: string): { w: Workflow } | Refused {
  if (from.key === '') return no('Start always goes to the first step: move a step to change it.');
  const src = byId(w, from.key), dst = byId(w, to);
  if (!src) return no(`There is no step "${from.key}".`);
  if (!dst) return no(`There is no step "${to}".`);
  if (from.key === to) return no('A step cannot go to itself.');
  const v = viewOf(src.kind), node = graphOf(w).nodes.find((n) => n.key === from.key);
  if (!node || !node.ports.includes(from.port) || from.port === 'in') return no(`There is no ${from.port} port to draw from on "${from.key}".`);
  const pause = v.line.includes('cond') && !v.group;
  const kind = from.port === 'fail' ? 'on-fail' : from.port === 'out' || (from.port === 'yes' && pause) ? 'next' : undefined;
  if (!kind) return no('This wire is part of the shape of the block: change it in the inspector.');

  const here = placeOf(w, from.key), there = placeOf(w, to);
  for (const a of ancestors(w, to)) {
    if (viewOf(byId(w, a)!.kind).group === 'kids' && !ancestors(w, from.key).includes(a)) return no(`A wire cannot jump into the body of the loop "${a}": point at the loop itself.`);
  }
  if (here?.parent !== undefined && !sameList(here, there)) return no('A wire cannot leave the container it is in: use the exit of that block.');

  const branches = branchesOf(w), inBranch = branches.has(from.key) || v.manyNext === true;
  const tv = viewOf(dst.kind);
  if (inBranch && (tv.manyNext || tv.slice === 'opens')) return no('A branch cannot hold a fork or a model change.');
  if (branches.has(from.key) && branches.get(to) !== branches.get(from.key)) {
    const fork = flatSteps(w.steps).find((f) => viewOf(f.kind).manyNext && f.links.some((l) => l.kind === 'next' && l.to === branches.get(from.key)));
    const under = fork && lists(w).get(fork.id) ? lists(w).get(fork.id)!.list[lists(w).get(fork.id)!.i + 1]?.id : undefined;
    if (to !== under) return no('A branch joins the step under its fork and no other.');
    return { w };
  }

  const old = src.links.find((l) => l.kind === kind);
  if (v.manyNext) return old && src.links.some((l) => l.kind === 'next' && l.to === to) ? no('This branch is already drawn.') : { w: setLink(w, from.key, 'next', to) };
  if (old?.to === to) return { w };
  if (kind === 'next' && !old && lists(w).get(from.key)?.list[(lists(w).get(from.key)?.i ?? 0) + 1]?.id === to) return { w };
  if (old) return kind === 'next' && meet(w, old.to, to) ? no(`"${from.key}" already goes on to "${old.to}": run both side by side?`, 'together') : no(`This port already has a wire to "${old.to}": delete it first.`);
  return { w: setLink(w, from.key, kind, to) };
}

export function together(w: Workflow, from: string, a: string, b: string): { w: Workflow } | Refused {
  const family = forkFamily() as StepKind | undefined, src = byId(w, from), at = placeOf(w, from);
  if (!family || !src || !at || !byId(w, a) || !byId(w, b) || a === b) return no('Those steps cannot be run side by side.');
  if (!meet(w, a, b)) return no('Those two steps never meet again, so they cannot run side by side.');
  // The fork goes right above the step where the two runs meet (the step under a fork is where its branches meet); each branch gets an end after its last step.
  const [first, second] = [chainOf(w, a), chainOf(w, b)], meeting = first.slice(1).find((id) => second.slice(1).includes(id))!;
  let out = structuredClone(w);
  for (const run of [first, second]) {
    const last = byId(out, run[run.indexOf(meeting) - 1]!)!, place = placeOf(out, last.id)!;
    last.links = last.links.filter((l) => !(l.kind === 'next' && l.to === meeting));
    out = insertSteps(out, [newStep(out, capKind())], { ...place, index: place.index + 1 });
  }
  const f = newStep(out, family);
  f.links = [{ kind: 'next', to: a }, { kind: 'next', to: b }];
  const home = placeOf(out, meeting)!;
  out = insertSteps(out, [f], home);
  // `from` reaches the fork by its own link, unless the fork lies right under it
  const under = lists(out).get(from)!, me = byId(out, from)!;
  me.links = me.links.filter((l) => l.kind !== 'next');
  if (under.list[under.i + 1]?.id !== f.id) me.links.push({ kind: 'next', to: f.id });
  return { w: capBackward(out).w };
}
