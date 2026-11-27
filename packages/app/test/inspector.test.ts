// W2 B4: the Inspector. Start (task, model, budget, rules; More: test, drift, Whenever), a Check's condition, "Who does it" of an Ask, the fields of any view.
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseWorkflow, type Step, type Workflow } from '@reins/core';
import { flatSteps } from '../src/canvas.js';
import { setKinds, viewOf } from '../src/canvasKinds.js';
import { COND_VIEWS, setConds } from '../src/condKinds.js';
import { members } from '../src/families.js';
import { setNotYet } from '../src/checkKind.js';
import { CODE_TAB } from '../src/editorState.js';
import { OptionPicker } from '../src/OptionPicker.js';
import { Inspector, condEdit, notYetEdit, removeLinkEdit, whoChoices, withCond, withKind } from '../src/Inspector.js';
import { served } from './app-pack.js';

// The dropdown draws open here, so the markup holds its entries (a closed one has only its button).
vi.mock('../src/Dropdown.js', async (orig) => {
  const m = await orig<typeof import('../src/Dropdown.js')>();
  return { ...m, Dropdown: (p: object) => createElement(m.Dropdown, { ...p, startOpen: true } as never) };
});

const read = (name: string): Workflow => {
  const p = parseWorkflow(fs.readFileSync(new URL(`../../../examples/${name}.reins.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow, name).toBeDefined();
  return p.workflow!;
};
const upload = read('upload-retry');
const steps = flatSteps(upload.steps);
const check = steps.find((s) => viewOf(s.kind).group === 'kids')!;
const ask = steps.find((s) => viewOf(s.kind).node?.menu?.label !== undefined && viewOf(s.kind).node?.variant !== undefined)!;

const base = { w: upload, rev: 0, models: [{ id: 'm1', label: 'Model One' }], efforts: [], onEdit: () => {}, onEditInText: () => {}, onDelete: () => {} };
const start = (w: Workflow = upload, over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Inspector, { ...base, w, ...over }));
const of = (step: Step, over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Inspector, { ...base, step, all: steps, ...over }));

afterEach(() => { setKinds(served().kinds); setConds(served().conds); });

describe('Start', () => {
  const modelPicker = createElement(OptionPicker, { label: 'Model', options: [{ id: 'p:m1', label: 'Model One' }, { id: 'p:m2', label: 'Model Two' }], value: 'p:m2', onChange: () => {} });
  const html = start(upload, { modelPicker });
  it('is the aside "Inspector" with the task, the model, the budget and the rules', () => {
    expect(html).toContain('aria-label="Inspector"');
    expect(html).toContain(upload.task ?? upload.name);
    expect(html).toContain('aria-label="Model"');
    for (const f of ['Turns', 'Minutes', 'USD']) expect(html).toContain(`>${f}<`);
    expect(html).toContain('>Rules');
    expect(html).toContain('<textarea');
  });
  it('shows the session model first, picked from the list it is given', () => {
    const h = start({ ...upload, task: 'Do it' }, { modelPicker });
    expect(h.indexOf('aria-label="Model"')).toBeGreaterThan(0);
    expect(h.indexOf('aria-label="Model"')).toBeLessThan(h.indexOf('Do it'));
    expect(html).toMatch(/aria-selected="true"[^>]*data-value="p:m2"/);
  });
  it('has no model switch without a pick for it', () => {
    expect(start(upload)).not.toContain('aria-label="Model"');
  });
  it('keeps test, drift and the Whenever count read only under More, with Edit in Text', () => {
    const w = { ...upload, test: 'npm test', drift: { repeat: 3 }, autos: [{}, {}] } as unknown as Workflow;
    const more = start(w).split('<details')[1]!;
    expect(more).toContain('<summary>More</summary>');
    expect(more).toContain('npm test');
    expect(more).toContain('repeat 3');
    expect(more).toContain('Whenever: 2');
    expect(more).toContain(`>Edit in ${CODE_TAB}<`);
    expect(more).not.toContain('<input');
  });
  it('says nothing of test, drift or Whenever when the playbook has none', () => {
    const more = start({ ...upload, test: undefined, drift: undefined, autos: [] } as Workflow).split('<details')[1] ?? '';
    expect(more).not.toContain('Whenever');
    expect(more).not.toContain('Drift');
  });
});

describe('a Check', () => {
  it('offers the served conditions in served order, with the current one chosen', () => {
    const html = of(check, { cond: 'x' });
    const ts = Object.keys(COND_VIEWS).filter((t) => !COND_VIEWS[t]!.gateOnly);   // a loop does not offer the one that only pauses
    const options = [...html.matchAll(/role="option"[^>]*data-value="([\w-]+)"/g)].map((m) => m[1]!);
    expect(options.filter((v) => ts.includes(v))).toEqual(ts);
    expect(html).toContain(`aria-label="Condition of ${check.id}"`);
  });
  it('picking a condition goes through setCond; one that is not served changes nothing', () => {
    const t = Object.keys(COND_VIEWS).find((k) => k !== check.cond?.t)!;
    const w = withCond(upload, check.id, [], t);
    expect(flatSteps(w.steps).find((s) => s.id === check.id)!.cond?.t).toBe(t);
    expect(withCond(upload, check.id, [], 'nope')).toBe(upload);
  });
  it('an empty served list draws the select empty and does not throw', () => {
    for (const t of Object.keys(COND_VIEWS)) delete COND_VIEWS[t];
    expect(() => of(check)).not.toThrow();
  });
});

describe('the safety rule in the Inspector', () => {
  const gateT = Object.keys(COND_VIEWS).find((t) => COND_VIEWS[t]!.gateOnly)!;
  const selectOf = (html: string, label: string) => html.split(`role="listbox" aria-label="${label}"`)[1]!.split('role="listbox"')[0]!;
  it('removing a link is a structural edit', () => {
    const seen: unknown[] = [];
    const from = steps.find((s) => s.links.length > 0)!;
    removeLinkEdit((fn, opts) => { seen.push(opts); expect(fn(upload)).not.toBe(upload); return true; }, from.id, 0);
    expect(seen).toEqual([{ structural: true }]);
  });
  it('the condition of a loop does not offer a condition that only pauses; a pause does', () => {
    expect(selectOf(of(check), `Condition of ${check.id}`)).not.toContain(`value="${gateT}"`);
    const pause = steps.find((s) => viewOf(s.kind).line.includes('cond') && !viewOf(s.kind).group)!;
    expect(selectOf(of(pause), `Condition of ${pause.id}`)).toContain(`value="${gateT}"`);
  });
  it('a loop that already holds one keeps it in the list, so the select shows what the file says', () => {
    const w = withCond(upload, check.id, [], gateT);
    const step = flatSteps(w.steps).find((s) => s.id === check.id)!;
    expect(selectOf(renderToStaticMarkup(createElement(Inspector, { ...base, w, step, all: flatSteps(w.steps) })), `Condition of ${check.id}`)).toMatch(new RegExp(`aria-selected="true"[^>]*data-value="${gateT}"`));
  });
  it('picking a condition is a structural edit', () => {
    const seen: unknown[] = [];
    const t = Object.keys(COND_VIEWS).find((k) => k !== check.cond?.t && !COND_VIEWS[k]!.gateOnly)!;
    condEdit((fn, opts) => { seen.push(opts); expect(flatSteps(fn(upload).steps).find((s) => s.id === check.id)!.cond?.t).toBe(t); return true; }, check.id, [], t);
    expect(seen).toEqual([{ structural: true }]);
  });
});

describe('an Ask', () => {
  it('"Who does it" lists the members of its family that have a variant', () => {
    const family = viewOf(ask.kind).node!.family;
    const want = members(family).filter((v) => v.node?.variant).map((v) => v.node!.variant);
    expect(want.length).toBeGreaterThan(1);
    expect(whoChoices(ask.kind).map((c) => c.label)).toEqual(want);
    const html = of(ask);
    expect(html).toContain(`aria-label="Who does it"`);
    for (const label of want) expect(html).toContain(`>${label}<`);
  });
  it('a kind with no variant has no "Who does it"', () => {
    expect(whoChoices(check.kind)).toEqual([]);
    expect(of(check)).not.toContain('Who does it');
  });
  it('choosing another member changes the kind and nothing else', () => {
    const other = whoChoices(ask.kind).find((c) => c.kind !== ask.kind)!;
    const w = withKind(upload, ask.id, other.kind);
    const s = flatSteps(w.steps).find((x) => x.id === ask.id)!;
    expect(s.kind).toBe(other.kind);
    expect(s.title).toBe(ask.title);
    expect(withKind(upload, ask.id, 'nope-kind')).toBe(upload);
  });
});

describe('Not yet', () => {
  const gateT = Object.keys(COND_VIEWS).find((t) => COND_VIEWS[t]!.gateOnly)!;
  const options = (html: string) => [...html.split('role="listbox" aria-label="Not yet"')[1]!.split('role="listbox"')[0]!.matchAll(/role="option"[^>]*data-value="(\w+)"/g)].map((m) => m[1]);
  it('shows three options on a Check', () => {
    const html = of(check);
    expect(html).toContain('Not yet:');
    expect(options(html)).toEqual(['again', 'path', 'pause']);
    expect(html).toMatch(/aria-selected="true"[^>]*data-value="again"/);
  });
  it('shows only "Pause for me" on a gateOnly condition', () => {
    const w = withCond((setNotYet(upload, check.id, 'pause') as { w: Workflow }).w, check.id, [], gateT);
    const step = flatSteps(w.steps).find((s) => s.id === check.id)!;
    const html = renderToStaticMarkup(createElement(Inspector, { ...base, w, step, all: flatSteps(w.steps) }));
    expect(options(html)).toEqual(['pause']);
    expect(html).toContain('Pause for me');
  });
  it('is not on a step that is not a Check', () => {
    expect(of(ask)).not.toContain('Not yet');
  });
  it('a choice is a structural edit and says the note of setNotYet', () => {
    const seen: Array<{ w: Workflow; opts: unknown }> = [];
    const notes: string[] = [];
    const to = 'pause';
    const want = setNotYet(upload, check.id, to);
    notYetEdit((fn, opts) => { seen.push({ w: fn(upload), opts }); return true; }, (m) => notes.push(m), check.id, to);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.opts).toEqual({ structural: true });
    expect(seen[0]!.w).toEqual((want as { w: Workflow }).w);
    expect(notes).toEqual([(want as { note: string }).note]);
  });
  it('a refusal says its words and changes nothing', () => {
    const w = withCond((setNotYet(upload, check.id, 'pause') as { w: Workflow }).w, check.id, [], gateT);
    const notes: string[] = [];
    let out: Workflow | undefined;
    notYetEdit((fn) => { out = fn(w); }, (m) => notes.push(m), check.id, 'again');
    expect(out).toBe(w);
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toBe('');
  });
});

describe('the fields come from the view', () => {
  it('every field of the kind is drawn by its label', () => {
    const run = steps.find((s) => viewOf(s.kind).fields.length > 0)!;
    const html = of(run);
    for (const f of viewOf(run.kind).fields) expect(html, f.key).toContain(f.label);
  });
  it('a kind the app does not know draws without throwing', () => {
    expect(() => of({ ...steps[0]!, kind: 'no-such-kind' } as unknown as Step)).not.toThrow();
  });
});
