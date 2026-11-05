import type { Cond, Step, StepKind, Workflow } from '@reins/core';
import { deleteSteps, insertSteps, newStep, placeOf, takeSteps } from './blocks.js';
import { flatSteps } from './canvas.js';
import { viewOf } from './canvasKinds.js';
import { COND_VIEWS } from './condKinds.js';
import { checkFamily, familyOf, members } from './families.js';

// What a Check does when it does not pass (W2 B2). Kinds are found inside the Check family by flags only: a loop has `group: 'kids'`, a path `'kids+else'`, a pause a condition and no group.
export type NotYet = 'again' | 'path' | 'pause';
type Refused = { refused: string };
const no = (refused: string): Refused => ({ refused });

const byId = (w: Workflow, id: string): Step | undefined => flatSteps(w.steps).find((s) => s.id === id);
const GROUP: Record<NotYet, string | undefined> = { again: 'kids', path: 'kids+else', pause: undefined };
const kindFor = (to: NotYet): string | undefined => {
  const f = checkFamily();
  return f === undefined ? undefined : members(f).find((v) => v.group === GROUP[to] && (to !== 'pause' || v.line.includes('cond')))?.kind;
};
// The list a step sits in, on the model it is asked of.
const listOf = (w: Workflow, id: string): { list: Step[]; i: number } | undefined => {
  const look = (list: Step[]): { list: Step[]; i: number } | undefined => {
    for (const [i, s] of list.entries()) {
      if (s.id === id) return { list, i };
      const hit = look(s.kids ?? []) ?? look(s.else ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  return look(w.steps);
};
const ids = (steps: Step[]): Set<string> => new Set(flatSteps(steps).map((s) => s.id));

// The label of a condition that only pauses, found in `c` or in either side of a combined one; undefined when there is none.
export function gateOnlyIn(c: Cond | undefined): string | undefined {
  if (!c) return undefined;
  const own = COND_VIEWS[c.t];
  if (own?.gateOnly) return own.label;
  const sides = c as unknown as Record<'a' | 'b', Cond | undefined>;
  return gateOnlyIn(sides.a) ?? gateOnlyIn(sides.b);
}

export function notYetOf(w: Workflow, id: string): NotYet | undefined {
  const s = byId(w, id), f = checkFamily();
  if (!s || f === undefined || familyOf(s.kind) !== f) return undefined;
  const v = viewOf(s.kind);
  return v.group === 'kids' ? 'again' : v.group ? 'path' : v.line.includes('cond') ? 'pause' : undefined;
}

// "Add Check after X": X goes into a new loop of the Check family (its `fresh`: until tests pass, max 3). `next` links that pointed at X point at the loop.
export function addCheckAfter(w: Workflow, id: string): { w: Workflow; id: string } | Refused {
  const loop = kindFor('again'), s = byId(w, id), at = placeOf(w, id);
  if (!loop) return no('There is no Check to add.');
  if (!s || !at) return no(`There is no step "${id}".`);
  if (viewOf(s.kind).stops) return no('Nothing can be repeated after the end.');
  if (s.links.some((l) => l.kind === 'next')) return no(`"${id}" jumps elsewhere with a next link: it cannot go into a loop.`);
  const inside = ids([s]), outside = flatSteps(w.steps).filter((x) => !inside.has(x.id));
  const back = outside.find((x) => x.links.some((l) => l.kind === 'on-fail' && l.to === id));
  if (back) return no(`"${back.id}" goes back to "${id}" on failure: that would point into the loop, so change that link first.`);
  const { w: rest, taken } = takeSteps(w, [id]);
  const c = newStep(w, loop as StepKind);
  c.kids = taken;
  const m = insertSteps(rest, [c], at);
  for (const x of flatSteps(m.steps)) if (!inside.has(x.id)) for (const l of x.links) if (l.kind === 'next' && l.to === id) l.to = c.id;
  return { w: m, id: c.id };
}

// Delete steps. A Check that holds steps is unwrapped first (its body stays, in order, where it stood; links to a loop follow onto its first step).
// The note names what stays and every link or `against` that went with a deleted step; it is empty when nothing needs saying.
export function deleteKeeping(w: Workflow, ids: string[]): { w: Workflow; note: string } | Refused {
  const m = structuredClone(w), said: string[] = [];
  for (const id of ids) {
    const c = byId(m, id), cur = notYetOf(m, id);
    if (!c || !cur || cur === 'pause' || !(c.kids?.length || c.else?.length)) continue;
    const kept = [...(c.kids ?? [])].map((x) => `\`${x.id}\``), pointing = flatSteps(m.steps).filter((x) => x.links.some((l) => l.to === id)).map((x) => `\`${x.id}\``);
    const bad = toPause(m, c, cur, []);
    if (bad) return bad;
    said.push(`${kept.join(', ')} stay${kept.length === 1 ? 's' : ''} where \`${id}\` was.${cur === 'again' && kept.length && pointing.length ? ` Links from ${pointing.join(', ')} now point at ${kept[0]}.` : ''}`);
  }
  const gone = new Set(ids.flatMap((id) => { const s = byId(m, id); return s ? flatSteps([s]).map((x) => x.id) : []; })), lost: string[] = [];
  for (const s of flatSteps(m.steps)) {
    if (gone.has(s.id)) continue;
    for (const l of s.links) if (gone.has(l.to)) lost.push(`\`${s.id}\` ${l.kind} → \`${l.to}\``);
    if (gone.has(s.attrs.against ?? '')) lost.push(`\`${s.id}\` against → \`${s.attrs.against}\``);
  }
  if (lost.length) said.push(`Removed ${lost.length} link${lost.length > 1 ? 's' : ''}: ${lost.join(', ')}.`);
  return { w: deleteSteps(m, ids), note: said.join(' ') };
}

// The Check becomes a plain pause: a loop's body moves out in front of it (links to the Check follow onto its first step), a path's yes steps move behind it.
function toPause(m: Workflow, c: Step, cur: NotYet, note: string[]): Refused | undefined {
  const at = listOf(m, c.id)!, k = c.kids ?? [];
  if (cur === 'path' && c.else?.length) return no(`The else side of this path holds ${c.else.map((x) => `\`${x.id}\``).join(', ')}: move or delete them first.`);
  at.list.splice(cur === 'again' ? at.i : at.i + 1, 0, ...k);
  if (cur === 'again') {
    const first = k[0];
    const moved = first ? flatSteps(m.steps).filter((x) => x.links.some((l) => l.to === c.id)).map((x) => x.id) : [];
    if (first) for (const x of flatSteps(m.steps)) x.links = x.links.flatMap((l) => (l.to !== c.id ? [l] : x.id === first.id ? [] : [{ ...l, to: first.id }]));
    note.push(`This is not lossless: the retry is gone and the steps now run once, before the Check.${moved.length ? ` Links from ${moved.map((x) => `\`${x}\``).join(', ')} now point at \`${first!.id}\`.` : ''}`);
  } else note.push('The steps of the yes side now follow the Check.');
  delete c.kids;
  delete c.else;
  delete c.attrs.max;
  c.kind = kindFor('pause') as StepKind;
  return undefined;
}

// The Check becomes a loop around the steps from `from` (default: the one before it) to the one before the Check.
function toAgain(m: Workflow, c: Step, from: string | undefined, note: string[]): Refused | undefined {
  const at = listOf(m, c.id)!, j = from === undefined ? at.i - 1 : at.list.findIndex((x) => x.id === from);
  if (j < 0 || j >= at.i) return no(from === undefined ? 'There is no step before this Check to repeat.' : `"${from}" is not a step before this Check in its list.`);
  const wrapped = at.list.slice(j, at.i), inside = ids(wrapped), all = flatSteps(m.steps);
  const into = all.find((x) => !inside.has(x.id) && x.links.some((l) => inside.has(l.to)));
  if (into) return no(`"${into.id}" points at "${into.links.find((l) => inside.has(l.to))!.to}", which would go into the loop: change that link first.`);
  const out = flatSteps(wrapped).find((x) => x.links.some((l) => !inside.has(l.to)));
  if (out) return no(`"${out.id}" jumps elsewhere with a link: it cannot go into a loop.`);
  at.list.splice(j, at.i - j);
  c.kids = wrapped;
  delete c.else;
  c.kind = kindFor('again') as StepKind;
  c.attrs = { ...(newStep(m, c.kind).attrs), ...c.attrs };
  note.push(`${wrapped.map((x) => `\`${x.id}\``).join(', ')} now repeat${wrapped.length === 1 ? 's' : ''} until the Check passes.`);
  return undefined;
}

export function setNotYet(w: Workflow, id: string, to: NotYet, from?: string): { w: Workflow; note: string } | Refused {
  const cur = notYetOf(w, id), s = byId(w, id);
  if (!cur || !s) return no(`"${id}" is not a Check.`);
  if (cur === to) return { w, note: 'It already does that.' };
  if (!kindFor(to)) return no('This Check cannot do that.');
  const gate = gateOnlyIn(s.cond);
  if (to !== 'pause' && gate) return no(`"${gate}" can only pause for you.`);
  const m = structuredClone(w), c = byId(m, id)!, note: string[] = [];
  const step = (via: NotYet, was: NotYet) => (via === 'pause' ? toPause(m, c, was, note) : via === 'again' ? toAgain(m, c, from, note) : toPath(c, note));
  const bad = cur === 'pause' ? step(to, cur) : to === 'pause' ? step('pause', cur) : (step('pause', cur) ?? step(to, 'pause'));
  return bad ?? { w: m, note: note.join(' ') };
}

// A pause becomes a path with both lists empty; steps added on the no port go into `else`.
function toPath(c: Step, note: string[]): undefined {
  c.kind = kindFor('path') as StepKind;
  c.kids = [];
  c.else = [];
  note.push('Steps added on the no side go into the else list.');
  return undefined;
}
