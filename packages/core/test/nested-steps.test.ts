import { describe, it, expect } from 'vitest';
import { parseWorkflow } from '../src/format/parse.js';

const FRONT = ['---', 'reins: 1', 'name: nested', '---', ''];
const textOf = (...lines: string[]) => [...FRONT, ...lines].join('\n');
const errorsOf = (text: string) => parseWorkflow(text).diagnostics.filter((d) => d.severity === 'error');
const deeper = (h: string, n: number, hint: string) => `\`${h}\` (line ${n}) is deeper than the step above it takes, so it and every step after it would never run. Start it with ${hint}.`;
const lone = (h: string, n: number) => `\`${h}\` (line ${n}) belongs to no step above it, so it and every step after it would never run.`;
const lineOf = (text: string, heading: string) => text.split('\n').indexOf(heading) + 1;

describe('a block left over after the steps are read', () => {
  it('a deeper heading under a step that holds no steps is refused at its line', () => {
    const text = textOf('## phase plan', '> x', '### phase red', '> y', '### run `x`', '### phase green');
    const n = lineOf(text, '### phase red');
    const errs = errorsOf(text);
    expect(errs).toHaveLength(1);
    expect(errs[0]!.pos).toEqual({ line: n, col: 1 });
    expect(errs[0]!.message).toBe(deeper('### phase red', n, '##'));
  });

  it('a lone else at the top is refused', () => {
    const text = textOf('## phase a', '> x', '## else');
    const errs = errorsOf(text);
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toBe(lone('## else', lineOf(text, '## else')));
  });

  it('a container with deeper kids gives no new diagnostic', () => {
    const text = textOf('## repeat', 'max: 2', '### phase a', '> x');
    expect(parseWorkflow(text).diagnostics.filter((d) => /would never run/.test(d.message))).toEqual([]);
  });

  it('a skipped level under a container hints the depth of its kids', () => {
    const a = textOf('## repeat', 'max: 2', '#### phase x');
    expect(errorsOf(a).map((d) => d.message)).toEqual([deeper('#### phase x', lineOf(a, '#### phase x'), '###')]);
    const b = textOf('## repeat', 'max: 2', '### phase a', '> x', '#### phase b');
    expect(errorsOf(b).map((d) => d.message)).toEqual([deeper('#### phase b', lineOf(b, '#### phase b'), '###')]);
  });

  it('a left-over block that is not deeper than the step above takes gets the lone words', () => {
    const text = textOf('## repeat', 'max: 2', '### phase a', '> x', '### else');
    expect(errorsOf(text).map((d) => d.message)).toEqual([lone('### else', lineOf(text, '### else'))]);
  });
});
