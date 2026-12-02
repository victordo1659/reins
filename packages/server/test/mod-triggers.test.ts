// W26 3.7: `triggers` on a template and an mcp-server mod is a list of 1 to 20 one-line words of at most 40 characters.
import { describe, expect, it } from 'vitest';
import { kindOf } from '../src/mods/kinds.js';

const base: Record<string, Record<string, unknown>> = {
  template: { reins: 1, id: 'm', kind: 'template', version: '1.0.0', order: 1, label: 'M', description: 'A playbook', file: 'm.reins.md' },
  'mcp-server': { reins: 1, id: 'm', kind: 'mcp-server', version: '1.0.0', order: 1, label: 'M', command: 'node x.js' },
};
const check = (kind: string, triggers?: unknown) => {
  const k = kindOf(kind);
  expect(k, kind).toBeDefined();
  return k!.validate({ ...base[kind], ...(triggers === undefined ? {} : { triggers }) }, { id: 'm', registry: undefined as never, source: 'user' });
};

describe.each(['template', 'mcp-server'])('triggers on a %s mod', (kind) => {
  it('accepts none, a good list, 20 words and a 40 character word', () => {
    expect(check(kind)).toEqual([]);
    expect(check(kind, ['pdf', 'fill in a form'])).toEqual([]);
    expect(check(kind, Array.from({ length: 20 }, (_, i) => `w${i}`))).toEqual([]);
    expect(check(kind, ['a'.repeat(40)])).toEqual([]);
  });

  it.each([
    ['a string', 'pdf'],
    ['an empty list', []],
    ['21 words', Array.from({ length: 21 }, (_, i) => `w${i}`)],
    ['a non-string entry', ['pdf', 3]],
    ['an empty word', ['']],
    ['a 41 character word', ['a'.repeat(41)]],
    ['a word with a line break', ['a\nb']],
  ])('refuses %s', (_n, v) => {
    const out = check(kind, v);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('triggers');
  });
});
