// W4 A4: the pure derivation of a playbook draft from a stored run.
import { describe, expect, it } from 'vitest';
import { parseWorkflow, validate, type RunEventRecord, type Workflow } from '@reins/core';
import { defaults, draftFromRun, lineDiff, safeTask } from '../src/run-draft.js';
import { buildTagged } from '../src/tags.js';
import { usePack } from './pack-helper.js';

usePack();

const parse = (text: string): Workflow => {
  const r = parseWorkflow(text);
  expect(r.workflow).toBeDefined();
  return r.workflow!;
};
const FM = (extra = '') => `---\nreins: 1\nname: sample\n${extra}budget: { turns: 10, minutes: 10 }\n---\n\n`;
const THREE = `${FM('task: Add CSV export\n')}## phase plan\n> Plan it.\n\n## phase build\n> Build it.\n\n## phase ship\n> Ship it.\n`;
const ids = (w: Workflow) => w.steps.map((s) => s.id);
let n = 0;
const started = (step: string, parents: string[] = []): RunEventRecord => ({ id: `e${++n}`, timestamp: n, type: 'step_started', data: { step, parents } });
const result = (step: string, exitCode: number): RunEventRecord => ({ id: `e${++n}`, timestamp: n, type: 'command_result', data: { step, exitCode } });
const body = (w: Workflow, over: Partial<{ name: string; task: string; keep: string[]; text: string }> = {}) => ({ name: w.name, task: w.task ?? '', keep: ids(w), ...over });

describe('draftFromRun steps', () => {
  it('ran: a started step and its parents ran; a step with no event did not', () => {
    const w = parse(THREE);
    const [a, b, c] = ids(w);
    const r = draftFromRun({ workflow: w, events: [started(b!, [a!])], body: body(w) });
    expect(r.steps.map((s) => [s.id, s.ran])).toEqual([[a, true], [b, true], [c, false]]);
  });

  it('passed and failed count command results of the step only', () => {
    const w = parse(`${FM()}## phase plan\n> Plan.\n\n## run \`npm test\`\n`);
    const [a, t] = ids(w);
    const r = draftFromRun({ workflow: w, events: [started(t!), result(t!, 0), result(t!, 1)], body: body(w) });
    expect(r.steps.find((s) => s.id === t)).toMatchObject({ passed: 1, failed: 1 });
    expect(r.steps.find((s) => s.id === a)).toMatchObject({ passed: 0, failed: 0 });
  });
});

describe('defaults', () => {
  it('all keeps every top-level id in file order; not all keeps the ones that ran', () => {
    const w = parse(THREE);
    const [a, b, c] = ids(w);
    expect(defaults({ workflow: w, events: [], all: true }).keep).toEqual([a, b, c]);
    expect(defaults({ workflow: w, events: [started(b!), started(a!)], all: false }).keep).toEqual([a, b]);
  });

  it('a container counts when an inner step ran', () => {
    const rep = ['re', 'peat'].join('');
    const t = buildTagged('Fix the bug', [{ tag: rep, arg: 'tests pass' }]);
    expect(t.ok).toBe(true);
    const w = parse((t as { text: string }).text);
    const inner = w.steps[0]!.kids![0]!.id;
    expect(defaults({ workflow: w, events: [started(inner)], all: false }).keep).toEqual([w.steps[0]!.id]);
    expect(defaults({ workflow: w, events: [], all: false }).keep).toEqual([]);
  });

  it('task: workflow.task when set', () => {
    expect(defaults({ workflow: parse(THREE), events: [], all: true }).task).toBe('Add CSV export');
  });

  it('task: else the first non-empty prompt line of the first step that has one, cut to 200', () => {
    const rep = ['re', 'peat'].join('');
    const t = buildTagged(`\n${'x'.repeat(300)}\nsecond`, [{ tag: rep, arg: 'tests pass' }]) as { text: string };
    const w = parse(t.text);
    expect(w.steps[0]!.prompt).toBeUndefined();
    expect(defaults({ workflow: w, events: [], all: true }).task).toBe('x'.repeat(200));
    const short = parse((buildTagged('First line\nsecond', [{ tag: rep, arg: 'tests pass' }]) as { text: string }).text);
    expect(defaults({ workflow: short, events: [], all: true }).task).toBe('First line');
  });

  it('slug: lowercase runs joined by a dash', () => {
    const w = parse(`${FM('task: "Add CSV export, to reports!"\n')}## phase plan\n> Plan.\n`);
    expect(defaults({ workflow: w, events: [], all: true }).name).toBe('add-csv-export-to-reports');
  });

  it('slug: cut to 40 without a trailing dash; only symbols gives an empty name', () => {
    const w = parse(`${FM()}## phase plan\n> ${'abcd '.repeat(20)}\n`);
    const d = defaults({ workflow: w, events: [], all: true });
    expect(d.name.length).toBeLessThanOrEqual(40);
    expect(d.name.length).toBeGreaterThan(30);
    expect(d.name.endsWith('-')).toBe(false);
    const s = parse(`${FM()}## phase plan\n> !!! ???\n`);
    expect(defaults({ workflow: s, events: [], all: true })).toMatchObject({ name: '', task: '' });
  });

  it('task round trip: a first line that breaks the file still gives a file that parses and validates', () => {
    for (const line of ['`npm test` is red', '- fix it', '123']) {
      const w = parse(`${FM()}## phase plan\n> ${line}\n`);
      const d = defaults({ workflow: w, events: [], all: true });
      const r = parseWorkflow(draftFromRun({ workflow: w, events: [], body: { ...d } }).text);
      expect(r.workflow).toBeDefined();
      expect(r.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      expect(validate(r.workflow!).filter((x) => x.severity === 'error')).toEqual([]);
    }
  });
});

describe('safeTask', () => {
  const w = () => parse(THREE);
  it('keeps plain words and numbers, strips a leading symbol run, gives empty when nothing survives', () => {
    expect(safeTask(w(), 'plain words')).toBe('plain words');
    expect(safeTask(w(), '- fix it')).toBe('fix it');
    expect(safeTask(w(), '123')).toBe('123');
    expect(safeTask(w(), '!!!')).toBe('');
    expect(safeTask(w(), '')).toBe('');
  });
});

describe('draftFromRun text', () => {
  it('dropping a step another links to leaves a missing target', () => {
    const w = parse(`${FM()}## phase plan\n> Plan.\nnext: build\n\n## phase mid\n> Mid.\n\n## phase build\n> Build.\n`);
    expect(validate(w).filter((x) => x.severity === 'error')).toEqual([]);
    const r = draftFromRun({ workflow: w, events: [], body: body(w, { keep: ids(w).slice(0, 2) }) });
    const bad = validate(parseWorkflow(r.text).workflow!).map((x) => x.message);
    expect(bad).toContain('Link target "build" not found');
  });

  it('a kept container keeps its kids whole', () => {
    const rep = ['re', 'peat'].join('');
    const w = parse((buildTagged('Fix it', [{ tag: rep, arg: 'tests pass' }]) as { text: string }).text);
    const r = draftFromRun({ workflow: w, events: [], body: body(w) });
    expect(r.text).toContain('> Fix it');
  });

  it('untouched prints equal to base; a dropped step does not', () => {
    const w = parse(THREE);
    const same = draftFromRun({ workflow: w, events: [], body: body(w) });
    expect(same.text).toBe(same.base);
    const less = draftFromRun({ workflow: w, events: [], body: body(w, { keep: ids(w).slice(0, 2) }) });
    expect(less.text).not.toBe(less.base);
    expect(less.text).not.toContain('Ship it.');
    expect(less.steps.map((s) => s.kept)).toEqual([true, true, false]);
  });

  it('hand mode: new name in the text, hand steps kept, kept marks the ids present', () => {
    const w = parse(THREE);
    const hand = `${FM('task: Old\n')}## phase plan\n> My own words.\n`;
    const r = draftFromRun({ workflow: w, events: [], body: body(w, { name: 'renamed', task: 'New task', text: hand }) });
    const p = parse(r.text);
    expect(p.name).toBe('renamed');
    expect(p.task).toBe('New task');
    expect(r.text).toContain('My own words.');
    expect(r.steps.map((s) => s.kept)).toEqual([true, false, false]);
  });
});

describe('lineDiff', () => {
  const ops = (a: string, b: string) => lineDiff(a, b).map((l) => l.op + l.line);
  it('insert, delete, change and equal', () => {
    expect(ops('a\nb\n', 'a\nx\nb\n')).toEqual(['=a', '+x', '=b']);
    expect(ops('a\nx\nb\n', 'a\nb\n')).toEqual(['=a', '-x', '=b']);
    expect(ops('a\nb\nc\n', 'a\nB\nc\n')).toEqual(['=a', '-b', '+B', '=c']);
  });
  it('empty inputs', () => {
    expect(ops('', 'a')).toEqual(['+a']);
    expect(ops('a', '')).toEqual(['-a']);
    expect(ops('', '')).toEqual([]);
  });
  it('more than 2000 lines: every line of b is a plus', () => {
    const big = Array.from({ length: 2001 }, (_, i) => `l${i}`).join('\n');
    const d = lineDiff(big, big);
    expect(d).toHaveLength(2001);
    expect(d.every((l) => l.op === '+')).toBe(true);
    expect(lineDiff('a\nb', 'a\nb')).toEqual([{ op: '=', line: 'a' }, { op: '=', line: 'b' }]);
  });
});
