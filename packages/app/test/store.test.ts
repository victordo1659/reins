import { describe, it, expect } from 'vitest';
import { byKind, cardsOf, matches, needsLine, requiresLine, resultLine, sourceLine, type ChooserEntry } from '../src/store.js';
import type { ModRow } from '../src/providersStatus.js';

const entry = (id: string, over: Partial<ChooserEntry> = {}): ChooserEntry => ({
  id, label: id.toUpperCase(), description: `The ${id} provider`, protocol: 'openai-chat', host: `api.${id}.test`, keyEnv: [`${id.toUpperCase()}_KEY`], untested: true,
  kind: 'provider', version: '1.0.0', requires: ['openai-chat'], installed: false, source: 'catalog', ...over,
});
const row = (id: string, over: Partial<ModRow> = {}): ModRow => ({ id, kind: 'provider', label: id.toUpperCase(), enabled: true, bundled: true, source: 'bundled', problems: [], description: `Row ${id}`, version: '2.0.0', requires: [], ...over });
const kinds = [{ id: 'protocol', label: 'Protocols' }, { id: 'provider', label: 'Providers' }, { id: 'block', label: 'Blocks' }];

describe('the store list', () => {
  it('cardsOf merges the rows and the catalog entries into one list, a row installed when it is enabled', () => {
    const cards = cardsOf([row('one'), row('two', { enabled: false })], [entry('alpha')]);
    expect(cards.map((c) => [c.id, c.installed, c.source])).toEqual([['one', true, 'bundled'], ['two', false, 'bundled'], ['alpha', false, 'catalog']]);
    expect(cards[0]).toMatchObject({ label: 'ONE', description: 'Row one', kind: 'provider', version: '2.0.0' });
    expect(cards[2]).toMatchObject({ label: 'ALPHA', description: 'The alpha provider', requires: ['openai-chat'] });
  });

  it('matches reads label, id and description, any case, and an empty text matches all', () => {
    const [c] = cardsOf([row('deep-one', { label: 'Deep One', description: 'Fast thinking' })], []);
    for (const t of ['deep', 'DEEP ONE', 'thinking', 'fast', '  one ', '']) expect(matches(c!, t), t).toBe(true);
    expect(matches(c!, 'slow')).toBe(false);
  });

  it('byKind puts the providers first, then the server order, an unknown kind last, and keeps the order inside a kind', () => {
    const cards = cardsOf([row('b1', { kind: 'block' }), row('x1', { kind: 'zzz' }), row('pr1', { kind: 'protocol' }), row('p1'), row('p2')], [entry('alpha')]);
    expect(byKind(cards, kinds).map((c) => c.id)).toEqual(['p1', 'p2', 'alpha', 'pr1', 'b1', 'x1']);
  });

  it('sourceLine says the four sources', () => {
    const [a, b, c, d, e] = cardsOf([row('a'), row('b', { bundled: false, source: 'installed' }), row('c', { bundled: false, source: 'custom' }), row('d', { bundled: false, source: 'custom', replaces: 'bundled' })], [entry('e')]);
    expect([a, b, c, d, e].map((x) => sourceLine(x!))).toEqual(['Ships with Reins', 'From the catalog', 'Yours', 'Your copy of a built-in', 'From the catalog']);
  });

  it('requiresLine names what a card needs by the label of the mod, or the id when the list has none', () => {
    const cards = cardsOf([row('openai-chat', { kind: 'protocol', label: 'OpenAI Chat' })], [entry('alpha'), entry('beta', { requires: ['nowhere'] }), entry('gamma', { requires: [] })]);
    expect([cards[1], cards[2], cards[3]].map((c) => requiresLine(c!, cards))).toEqual(['needs OpenAI Chat', 'needs nowhere', '']);
  });

  it('names the key variables a card needs, or says it needs none', () => {
    expect(needsLine(entry('beta'))).toBe('needs BETA_KEY');
    expect(needsLine(entry('beta', { keyEnv: ['ONE_KEY', 'TWO_KEY'] }))).toBe('needs ONE_KEY or TWO_KEY');
    expect(needsLine(entry('alpha', { keyEnv: [] }))).toBe('needs no key');
  });

  it('words one install result per id: installed, or the server words', () => {
    expect(resultLine({ id: 'alpha', ok: true })).toBe('alpha: installed.');
    expect(resultLine({ id: 'beta', ok: false, error: 'is already installed.' })).toBe('beta: is already installed.');
  });
});
