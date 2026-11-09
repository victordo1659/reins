// W3 R1: recall and store are retired. An old playbook still opens: the step is left out with words, `knowl:` lines never error.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RETIRED_KINDS, parseWorkflow, printWorkflow, validate } from '../src/index.js';
import { retiredKinds } from '../../server/src/mods/retired.js';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const text = read('../../server/test/fixtures/retired.reins.md');
const lineOf = (t: string, heading: string, nth = 0) => t.split('\n').flatMap((l, i) => (l === heading ? [i + 1] : []))[nth]!;

describe('retired kinds', () => {
  it('drops the retired blocks with one warning each and one error for the block with a card', () => {
    const r = parseWorkflow(text);
    expect(r.workflow!.steps.map((s) => s.kind)).not.toContain('recall');
    expect(r.workflow!.steps.map((s) => s.kind)).not.toContain('store');
    expect(r.workflow!.steps.map((s) => s.id)).toEqual(['plan', 'build']);
    const d = r.diagnostics.map((x) => [x.severity, x.message, x.pos.line]);
    expect(d).toEqual([
      ['warning', `${retiredKinds.recall} (step \`recall-1\`)`, lineOf(text, '## recall', 0)],
      ['warning', `${retiredKinds.store} (step \`store-1\`)`, lineOf(text, '## store')],
      ['error', '`## recall` is retired and this step has a link, a card, text or steps under it. Remove it in Code.', lineOf(text, '## recall', 1)],
    ]);
    expect(r.diagnostics.some((x) => x.message.includes('Unknown attribute "knowl"'))).toBe(false);
  });

  it('a link to a dropped step is a missing target', () => {
    const msgs = validate(parseWorkflow(text).workflow!).map((x) => x.message);
    expect(msgs).toContain('Link target "recall-1" not found');
  });

  it('prints without the retired blocks and keeps the ids of the others', () => {
    const cut = text.slice(0, text.lastIndexOf('## recall'));
    const w = parseWorkflow(cut).workflow!;
    const out = printWorkflow(w);
    expect(out).not.toMatch(/## recall|## store|knowl:/);
    expect(w.steps.map((s) => s.id)).toEqual(['plan', 'build']);
    expect(out).toContain('## phase plan');
  });

  it('a file with no retired kind round-trips byte for byte', () => {
    const t = read('../../../examples/bug-fix.reins.md');
    expect(printWorkflow(parseWorkflow(t).workflow!)).toBe(t);
  });

  it('the registry is filled by the host setup', () => {
    expect(RETIRED_KINDS.get('recall')).toBe(retiredKinds.recall);
    expect(RETIRED_KINDS.get('store')).toBe(retiredKinds.store);
    expect(RETIRED_KINDS.has('verify')).toBe(false);
  });
});