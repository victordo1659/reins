import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWorkflow, printWorkflow, validate, type Workflow } from '@reins/core';
import { addCheckAfter, notYetOf, setNotYet } from '../src/checkKind.js';

const upload = (): Workflow => parseWorkflow(fs.readFileSync(new URL('../../../examples/upload-retry.reins.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')).workflow!;
const text = (body: string): Workflow => {
  const p = parseWorkflow(`---\nreins: 1\nname: t\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n${body}`);
  expect(p.workflow).toBeDefined();
  return p.workflow!;
};
const body = (w: Workflow): string => printWorkflow(w).split('\n---\n\n')[1]!;
const links = (s: Workflow['steps'][number]) => s.links.map(({ kind, to }) => ({ kind, to }));
const errors = (w: Workflow) => validate(w).filter((d) => d.severity === 'error');
const ok = <T extends object>(r: T | { refused: string }): T => {
  expect(r).not.toHaveProperty('refused');
  return r as T;
};
const refused = (r: object): string => {
  expect(r).toHaveProperty('refused');
  return (r as { refused: string }).refused;
};

const PAUSE = '## phase a\n> Do a.\n\n## gate\nuntil: `npm test` passes\n\n## phase z\n> After.';
const AGAIN = '## phase a\n> Do a.\n\n## repeat\nuntil: `npm test` passes\nmax: 4\n\n### phase b\n> Do b.\n\n### phase c\n> Do c.\n\n## phase z\n> After.';
const PATH = '## phase a\n> Do a.\n\n## if\nuntil: `npm test` passes\n\n### phase b\n> Do b.\n\n## phase z\n> After.';

describe('addCheckAfter', () => {
  it('wraps the step in a new loop until tests pass, max 3', () => {
    const w = upload();
    const r = ok(addCheckAfter(w, 'plan'));
    expect(r.id).toBe('repeat-2');
    expect(body(r.w)).toBe(body(w).replace('## phase plan\n', '## repeat\nid: repeat-2\nuntil: tests pass\nmax: 3\n\n### phase plan\n'));
    expect(errors(r.w)).toEqual([]);
    expect(printWorkflow(w)).not.toContain('repeat-2');   // the model was copied, not edited
  });

  it('links that pointed at the step now point at the loop', () => {
    const w = text('## phase a\nnext: c\n\n## phase b\n> B.\n\n## phase c\n> C.');
    const r = ok(addCheckAfter(w, 'c'));
    expect(links(r.w.steps.find((s) => s.id === 'a')!)).toEqual([{ kind: 'next', to: r.id }]);
    expect(r.w.steps.find((s) => s.id === r.id)!.kids!.map((s) => s.id)).toEqual(['c']);
    expect(errors(r.w)).toEqual([]);
  });

  it('refuses with words when a failure link points at the step (it would point into the loop body)', () => {
    const words = refused(addCheckAfter(upload(), 'implement'));
    expect(words).toContain('verify-1');
    expect(words).toContain('implement');
  });

  it('refuses a step that jumps elsewhere, and an unknown id', () => {
    expect(refused(addCheckAfter(text('## phase a\nnext: c\n\n## phase b\n> B.\n\n## phase c\n> C.'), 'a'))).toContain('jumps');
    expect(refused(addCheckAfter(upload(), 'nope'))).toContain('nope');
  });
});

describe('notYetOf', () => {
  it('reads the choice from the flags of the view', () => {
    expect(notYetOf(text(PAUSE), 'gate-1')).toBe('pause');
    expect(notYetOf(text(AGAIN), 'repeat-1')).toBe('again');
    expect(notYetOf(text(PATH), 'if-1')).toBe('path');
    expect(notYetOf(text(PAUSE), 'a')).toBeUndefined();
    expect(notYetOf(text(PAUSE), 'nope')).toBeUndefined();
  });
});

describe('setNotYet', () => {
  it('pause to again: wraps the step before it, the Check keeps its id', () => {
    const r = ok(setNotYet(text(PAUSE), 'gate-1', 'again'));
    expect(r.w.steps.map((s) => s.id)).toEqual(['gate-1', 'z']);
    const c = r.w.steps[0]!;
    expect(c.kids!.map((s) => s.id)).toEqual(['a']);
    expect(c.attrs.max).toBe('3');
    expect(notYetOf(r.w, 'gate-1')).toBe('again');
    expect(errors(r.w)).toEqual([]);
  });

  it('pause to again from a given step wraps from there', () => {
    const w = text('## phase a\n> A.\n\n## phase b\n> B.\n\n## gate\nuntil: `npm test` passes');
    expect(ok(setNotYet(w, 'gate-1', 'again')).w.steps[1]!.kids!.map((s) => s.id)).toEqual(['b']);
    expect(ok(setNotYet(w, 'gate-1', 'again', 'a')).w.steps[0]!.kids!.map((s) => s.id)).toEqual(['a', 'b']);
    expect(refused(setNotYet(w, 'gate-1', 'again', 'gate-1'))).toContain('before');
  });

  it('again to pause: the body moves out in front, links to the Check move onto its first step, and the note says it is not lossless', () => {
    const w = text('## phase s\nnext: repeat-1\n\n## phase a\n> Do a.\n\n' + AGAIN.split('\n\n').slice(1).join('\n\n'));
    const r = ok(setNotYet(w, 'repeat-1', 'pause'));
    expect(r.w.steps.map((s) => s.id)).toEqual(['s', 'a', 'b', 'c', 'repeat-1', 'z']);
    expect(links(r.w.steps[0]!)).toEqual([{ kind: 'next', to: 'b' }]);
    expect(r.w.steps[4]!.attrs.max).toBeUndefined();
    expect(r.w.steps[4]!.kids).toBeUndefined();
    expect(r.note).toContain('not lossless');
    expect(r.note).toContain('s');
    expect(r.note).toContain('b');
    expect(notYetOf(r.w, 'repeat-1')).toBe('pause');
    expect(errors(r.w)).toEqual([]);
  });

  it('pause to path gives empty lists; path to pause moves the yes steps after it', () => {
    const p = ok(setNotYet(text(PAUSE), 'gate-1', 'path'));
    expect(notYetOf(p.w, 'gate-1')).toBe('path');
    expect(p.w.steps[1]!.kids).toEqual([]);
    expect(p.w.steps[1]!.else).toEqual([]);
    const q = ok(setNotYet(text(PATH), 'if-1', 'pause'));
    expect(q.w.steps.map((s) => s.id)).toEqual(['a', 'if-1', 'b', 'z']);
    expect(notYetOf(q.w, 'if-1')).toBe('pause');
    expect(errors(q.w)).toEqual([]);
  });

  it('again to path and path to again go through a pause, and keep the id', () => {
    const a = ok(setNotYet(text(AGAIN), 'repeat-1', 'path'));
    expect(a.w.steps.map((s) => s.id)).toEqual(['a', 'b', 'c', 'repeat-1', 'z']);
    expect(notYetOf(a.w, 'repeat-1')).toBe('path');
    const b = ok(setNotYet(text(PATH), 'if-1', 'again'));
    expect(notYetOf(b.w, 'if-1')).toBe('again');
    expect(errors(b.w)).toEqual([]);
  });

  it('is the same model when the choice is already made', () => {
    const w = text(PAUSE);
    expect(ok(setNotYet(w, 'gate-1', 'pause')).w).toBe(w);
  });

  it('refuses with words: path to pause with an else; again or path on a condition that only pauses; again over steps that outside links target; a step that is no Check', () => {
    const withElse = text('## phase a\n> A.\n\n## if\nuntil: `npm test` passes\n\n### phase b\n> B.\n\n### else\n\n### phase d\n> D.\n\n## phase z\n> Z.');
    expect(refused(setNotYet(withElse, 'if-1', 'pause'))).toContain('else');
    const approve = text('## phase a\n> A.\n\n## gate\nuntil: you approve');
    expect(refused(setNotYet(approve, 'gate-1', 'again'))).toContain('pause');
    expect(refused(setNotYet(approve, 'gate-1', 'path'))).toContain('pause');
    const linked = text('## phase s\nnext: a\n\n## phase a\n> A.\n\n## gate\nuntil: `npm test` passes');
    expect(refused(setNotYet(linked, 'gate-1', 'again'))).toContain('s');
    expect(refused(setNotYet(text(PAUSE), 'a', 'again'))).toContain('Check');
  });
});
