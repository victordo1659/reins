import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWorkflow, printWorkflow, validate, type Workflow } from '@reins/core';
import { addAfter, together, wireTo, type Refused } from '../src/canvasEdit.js';
import { checkFamily, forkFamily, menuEntries } from '../src/families.js';

const read = (rel: string): Workflow => {
  const p = parseWorkflow(fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  expect(p.workflow, rel).toBeDefined();
  return p.workflow!;
};
const upload = () => read('../../../examples/upload-retry.reins.md');
const flow = () => read('../../server/test/fixtures/flow.reins.md');
const text = (body: string) => parseWorkflow(`---\nreins: 1\nname: t\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n${body}`).workflow!;

const lines = (w: Workflow) => printWorkflow(w).split('\n');
// The printed file with `del` lines taken out at the line `at` and `ins` put in their place.
const patched = (w: Workflow, at: string, ins: string[], del = 0, skip = 0): string[] => {
  const l = lines(w), i = l.indexOf(at, skip);
  expect(i, at).toBeGreaterThan(-1);
  l.splice(i + 1, del, ...ins);
  return l;
};
const refused = (r: object): Refused => {
  expect(r).toHaveProperty('refused');
  return r as Refused;
};
const errors = (w: Workflow) => validate(w).filter((d) => d.severity === 'error');
const family = (which: string | undefined): string => which!;

describe('addAfter', () => {
  it('after a step: a family-default step with its fresh fields, in the same list', () => {
    const w = upload();
    const r = addAfter(w, { key: 'implement', port: 'out' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(r.id).toBe('phase-1');
    expect(lines(r.w)).toEqual(patched(w, '> Explain each change in one line.', ['', '## phase']));
    // the model was copied, not edited
    expect(printWorkflow(w)).not.toContain('## phase\n');
  });

  it('after a command inside a loop: into the loop body, behind the command', () => {
    const w = upload();
    const r = addAfter(w, { key: 'run-1', port: 'out' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(lines(r.w)).toEqual(patched(w, '### run `npm test`', ['', '### phase']));
    expect(errors(r.w)).toEqual([]);
  });

  it('from Start: first in the stack', () => {
    const w = upload();
    const r = addAfter(w, { key: '', port: 'out' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(r.w.steps[0]!.id).toBe(r.id);
    expect(r.w.steps).toHaveLength(w.steps.length + 1);
  });

  it('the family default fresh fields come from the served view', () => {
    const w = upload();
    const cmd = menuEntries().find((e) => e.label === 'Run command')!.family;
    const r = addAfter(w, { key: 'implement', port: 'out' }, cmd) as { w: Workflow; id: string };
    expect(r.w.steps.find((s) => s.id === r.id)!.attrs).toEqual({ cmd: 'npm test' });
  });

  it('on a fork out port: a new branch behind the end, with a next link, and an end in front when the block above runs on', () => {
    const w = flow();
    const r = addAfter(w, { key: 'fork-1', port: 'out' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    const fork = r.w.steps.find((s) => s.id === 'fork-1')!;
    expect(fork.links.map((l) => l.to)).toEqual(['a', 'b', r.id]);
    expect(r.w.steps.at(-1)!.id).toBe(r.id);
    const want = patched(w, 'next: b', ['next: phase-1']);
    want.splice(want.length - 1, 0, '', '## phase');   // behind the last block, which already ends
    expect(lines(r.w)).toEqual(want);
    expect(errors(r.w)).toEqual([]);
  });

  it('on a fork out port with no end in the file: the end is added', () => {
    const w = text('## fork\nnext: a\n\n## phase a\n');
    const r = addAfter(w, { key: 'fork-1', port: 'out' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    const kinds = r.w.steps.map((s) => s.id);
    expect(kinds.indexOf(r.id)).toBe(kinds.length - 1);
    expect(r.w.steps.some((s) => s.kind === 'end')).toBe(true);
  });

  it('a Check yes port of an if goes into its first body; the no port into the else', () => {
    const w = text('## if tests pass\n\n### phase a\n\n### else\n\n### phase b\n');
    const yes = addAfter(w, { key: 'if-1', port: 'yes' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(yes.w.steps[0]!.kids!.map((s) => s.id)).toEqual([yes.id, 'a']);
    const no = addAfter(w, { key: 'if-1', port: 'no' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(no.w.steps[0]!.else!.map((s) => s.id)).toEqual([no.id, 'b']);
  });

  it('the yes port of a loop leaves the loop: the step goes behind it', () => {
    const w = upload();
    const r = addAfter(w, { key: 'repeat-1', port: 'yes' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    const ids = r.w.steps.map((s) => s.id);
    expect(ids.indexOf(r.id)).toBe(ids.indexOf('repeat-1') + 1);
  });

  it('the no port of a loop whose Check sits after its command: the step goes where the no wire goes on, right behind the command', () => {
    const w = upload();
    const r = addAfter(w, { key: 'repeat-1', port: 'no' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(r.w.steps.find((s) => s.id === 'repeat-1')!.kids!.map((s) => s.id)).toEqual(['run-1', r.id, 'fix']);
    expect(errors(r.w)).toEqual([]);
  });

  it('the no port of a loop whose Check closes the body: the end of the body, as before', () => {
    const w = text('## repeat\nuntil: tests pass\nmax: 3\n\n### phase a\n> A.\n\n### phase b\n> B.\n');
    const r = addAfter(w, { key: 'repeat-1', port: 'no' }, menuEntries()[0]!.family) as { w: Workflow; id: string };
    expect(r.w.steps[0]!.kids!.map((s) => s.id)).toEqual(['a', 'b', r.id]);
  });

  it('is refused with words: a fail port, an in port, an end, an unknown family, an unknown node', () => {
    const w = upload();
    const f = menuEntries()[0]!.family;
    for (const at of [{ key: 'run-1', port: 'fail' as const }, { key: 'implement', port: 'in' as const }, { key: 'nope', port: 'out' as const }]) {
      expect(refused(addAfter(w, at, f)).refused.length).toBeGreaterThan(10);
    }
    expect(refused(addAfter(w, { key: 'implement', port: 'out' }, 'nope')).refused).toMatch(/not a kind/i);
    const cap = text('## phase a\n\n## end\n');
    expect(refused(addAfter(cap, { key: 'end-1', port: 'out' }, f)).refused.length).toBeGreaterThan(10);
  });

  it('is refused with words: a step that jumps away with next', () => {
    const w = flow();
    expect(refused(addAfter(w, { key: 'wrap', port: 'out' }, menuEntries()[0]!.family)).refused).toMatch(/next/);
  });
});

describe('wireTo', () => {
  it('to the step that already follows: no change (the same object)', () => {
    const w = upload();
    const r = wireTo(w, { key: 'plan', port: 'out' }, 'gate-1') as { w: Workflow };
    expect(r.w).toBe(w);
  });

  it('forward: a next link; backward: the link gets max 3', () => {
    const w = upload();
    const fwd = wireTo(w, { key: 'plan', port: 'out' }, 'verify-1') as { w: Workflow };
    expect(lines(fwd.w)).toEqual(patched(w, 'mode: read-only', ['next: verify-1']));   // links print before the prompt
    const back = wireTo(w, { key: 'verify-1', port: 'out' }, 'plan') as { w: Workflow };
    expect(lines(back.w)).toContain('next: plan (max 3)');
  });

  it('a fail port writes on-fail; a fork out port adds a branch and refuses a repeat', () => {
    const w = upload();
    const fail = wireTo(w, { key: 'run-1', port: 'fail' }, 'fix') as { w: Workflow };
    expect(fail.w.steps.find((s) => s.id === 'repeat-1')!.kids![0]!.links).toEqual([{ kind: 'on-fail', to: 'fix' }]);   // forward: no max
    const fl = flow();
    const add = wireTo(fl, { key: 'fork-1', port: 'out' }, 'shared') as { w: Workflow };
    expect(add.w.steps.find((s) => s.id === 'fork-1')!.links.map((l) => l.to)).toEqual(['a', 'b', 'shared']);
    expect(refused(wireTo(fl, { key: 'fork-1', port: 'out' }, 'a')).refused).toMatch(/already/i);
  });

  it('refused with words: into a loop body, out of a container list, to itself, from Start', () => {
    const w = upload();
    expect(refused(wireTo(w, { key: 'plan', port: 'out' }, 'fix')).refused).toMatch(/loop/);
    expect(refused(wireTo(w, { key: 'fix', port: 'out' }, 'verify-1')).refused).toMatch(/inside|list|container/i);
    expect(refused(wireTo(w, { key: 'plan', port: 'out' }, 'plan')).refused).toMatch(/itself/);
    expect(refused(wireTo(w, { key: '', port: 'out' }, 'plan')).refused).toMatch(/Start/);
    // pointing at the loop itself is fine
    expect(wireTo(w, { key: 'plan', port: 'out' }, 'repeat-1')).toHaveProperty('w');
  });

  it('refused with words: the yes/no ports of a loop or an if are shape, not wires', () => {
    const w = upload();
    expect(refused(wireTo(w, { key: 'repeat-1', port: 'yes' }, 'playbook-1')).refused.length).toBeGreaterThan(10);
  });

  it('refused with words: a fork or a model change into a branch; a join elsewhere than under the fork', () => {
    const w = flow();
    const fk = forkFamily();
    expect(fk).toBeDefined();
    // a branch member to the fork itself
    expect(refused(wireTo(w, { key: 'a', port: 'out' }, 'fork-1')).refused).toMatch(/branch/);
    // a new branch that would be a fork
    expect(refused(wireTo(w, { key: 'fork-1', port: 'out' }, 'fork-1')).refused.length).toBeGreaterThan(5);
    // a branch ending elsewhere than under the fork
    expect(refused(wireTo(w, { key: 'end-2', port: 'out' }, 'wrap')).refused).toMatch(/under/);
    // under the fork is where it joins already: nothing to change
    expect((wireTo(w, { key: 'end-2', port: 'out' }, 'merge') as { w: Workflow }).w).toBe(w);
  });

  it('a model change step into a branch is refused', () => {
    const w = text('## fork\nnext: a\n\n## phase merge\n\n## end\n\n## phase a\n\n## model\n\n## end\n');
    const modelId = w.steps.find((s) => s.kind === 'model')!.id;
    expect(refused(wireTo(w, { key: 'a', port: 'out' }, modelId)).refused).toMatch(/branch/);
  });
});

describe('together', () => {
  const w = text('## phase a\nnext: x\n\n## end\n\n## phase x\nnext: s\n\n## phase y\nnext: s\n\n## phase s\n\n## end\n');

  it('a second wire to a different step that leads to the same step offers together', () => {
    const r = refused(wireTo(w, { key: 'a', port: 'out' }, 'y'));
    expect(r.offer).toBe('together');
  });

  it('no offer when the two targets never meet', () => {
    const v = text('## phase a\nnext: x\n\n## end\n\n## phase x\n\n## end\n\n## phase y\n\n## end\n');
    expect(refused(wireTo(v, { key: 'a', port: 'out' }, 'y')).offer).toBeUndefined();
  });

  it('makes a fork after the step with both targets as branches', () => {
    const r = together(w, 'a', 'x', 'y') as { w: Workflow };
    // an end under each branch, the fork right above the step where they met, `a` reaching it by its own link
    expect(lines(r.w).slice(8)).toEqual([
      'next: fork-1', '', '## end', '', '## phase x', '', '## end', 'id: end-3', '', '## phase y', '', '## end', 'id: end-4', '',
      '## fork', 'next: x (max 3)', 'next: y (max 3)', '', '## phase s', '', '## end', '',
    ]);
    expect(errors(r.w)).toEqual([]);
  });

  it('is refused with words when the targets never meet', () => {
    const v = text('## phase a\nnext: x\n\n## end\n\n## phase x\n\n## end\n\n## phase y\n\n## end\n');
    expect(refused(together(v, 'a', 'x', 'y')).refused.length).toBeGreaterThan(10);
  });
});

describe('families', () => {
  it('the Check family is served and adds nothing the helpers do not know', () => {
    expect(family(checkFamily())).toBeTruthy();
    expect(menuEntries().length).toBeGreaterThan(0);
  });
});
