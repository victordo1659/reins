import { describe, it, expect } from 'vitest';
import { GROUPS, byKind, cardsOf, grouped, inTab, isLogo, kindNav, matches, needsLine, pillOf, requiresLine, resultLine, sourceLine, switchOf, type ChooserEntry } from '../src/store.js';
import type { ModRow } from '../src/providersStatus.js';

const entry = (id: string, over: Partial<ChooserEntry> = {}): ChooserEntry => ({
  id, label: id.toUpperCase(), description: `The ${id} provider`, protocol: 'openai-chat', host: `api.${id}.test`, keyEnv: [`${id.toUpperCase()}_KEY`], untested: true,
  kind: 'provider', version: '1.0.0', requires: ['openai-chat'], installed: false, source: 'catalog', ...over,
});
// a provider row names models, so it is not a wire (W43 isWire)
const row = (id: string, over: Partial<ModRow> = {}): ModRow => ({ id, kind: 'provider', label: id.toUpperCase(), enabled: true, bundled: true, source: 'bundled', problems: [], description: `Row ${id}`, version: '2.0.0', requires: [], ...over, manifest: { models: [], ...over.manifest } });
const kinds = [{ id: 'protocol', label: 'Protocols', group: 'models' }, { id: 'provider', label: 'Providers', group: 'models' }, { id: 'block', label: 'Blocks', group: 'playbooks' }, { id: 'tool', label: 'Agent tools', group: 'tools' }];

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

describe('the Marketplace tabs, kind list and status pill (D1)', () => {
  const keyed = { manifest: { auth: { style: 'bearer' } } };
  const cards = cardsOf(
    [row('one'), row('gone', { enabled: false }), row('b1', { kind: 'block' }), row('pr1', { kind: 'protocol' }), row('keyed', { ...keyed, key: { state: 'set' } })],
    [entry('alpha'), entry('beta', { untested: false })],
  );

  it('isLogo is true for a bare .svg file name and false for a code point, a path, or nothing', () => {
    expect(isLogo('logo.svg')).toBe(true);
    expect(isLogo('my-logo_2.svg')).toBe(true);
    for (const x of ['\u{1F680}', '../logo.svg', 'a/b.svg', 'logo.png', '', undefined]) expect(isLogo(x), String(x)).toBe(false);
  });

  it('inTab splits the list into Installed and Browse, and a built-in that is off stays in Installed', () => {
    expect(cards.filter((c) => inTab(c, 'installed')).map((c) => c.id)).toEqual(['one', 'gone', 'b1', 'pr1', 'keyed']);
    expect(cards.filter((c) => inTab(c, 'browse')).map((c) => c.id)).toEqual(['alpha', 'beta']);
    const [own] = cardsOf([row('mine', { bundled: false, source: 'custom', enabled: false })], []);
    expect(inTab(own!, 'installed')).toBe(false);
  });

  it('switchOf: only a built-in that replaces nothing has a switch, on or off', () => {
    const rows = [
      row('on'), row('off', { enabled: false }),
      row('cat', { bundled: false, source: 'installed' }), row('own', { bundled: false, source: 'custom' }),
      row('copy', { bundled: false, source: 'custom', replaces: 'bundled' }),
    ];
    const got = cardsOf(rows, [entry('alpha')]).map((c) => [c.id, switchOf(c, rows, '')]);
    expect(got).toEqual([['on', { on: true }], ['off', { on: false }], ['cat', undefined], ['own', undefined], ['copy', undefined], ['alpha', undefined]]);
  });

  it('switchOf: a required mod and a mod others need are grey, with the reason', () => {
    const rows = [row('core', { required: true }), row('wire', { kind: 'protocol' }), row('a', { requires: ['wire'] }), row('b', { requires: ['wire'] }), row('c', { requires: ['wire'], enabled: false })];
    const of = (id: string) => switchOf(cardsOf(rows, []).find((c) => c.id === id)!, rows, '');
    expect(of('core')).toEqual({ on: true, why: 'Reins cannot run without it.' });
    expect(of('wire')).toEqual({ on: true, why: 'Needed by A, B.' });
  });

  it('switchOf: turning off the default provider asks first and names the next one', () => {
    const rows = [row('one'), row('two')];
    const [one, two] = cardsOf(rows, []);
    expect(switchOf(one!, rows, 'one')).toEqual({ on: true, ask: 'New chats will use TWO.' });
    expect(switchOf(two!, rows, 'one')).toEqual({ on: true });
  });

  it('kindNav lists the five groups in order with counts, and leaves out a group with no card', () => {
    expect(GROUPS.map((g) => g.label)).toEqual(['Models', 'Tools', 'Skills', 'Playbooks', 'Reins itself']);
    expect(kindNav(cards, kinds)).toEqual([{ id: 'models', label: 'Models', count: 6 }, { id: 'playbooks', label: 'Playbooks', count: 1 }]);
    expect(kindNav(cards.filter((c) => c.kind === 'block'), kinds)).toEqual([{ id: 'playbooks', label: 'Playbooks', count: 1 }]);
    expect(kindNav(cardsOf([row('t', { kind: 'tool' })], []), kinds)).toEqual([{ id: 'tools', label: 'Tools', count: 1 }]);
  });

  it('a kind the server did not list goes in the last group, so nothing is hidden', () => {
    expect(kindNav(cardsOf([row('x', { kind: 'zzz' })], []), kinds)).toEqual([{ id: 'reins', label: 'Reins itself', count: 1 }]);
  });

  it('grouped gives the picked group its kinds as sections, providers first then the server order, and keeps the cards of a kind in order', () => {
    expect(grouped(cards, kinds, 'models').map((g) => [g.label, g.cards.map((c) => c.id)])).toEqual([
      ['Providers', ['one', 'gone', 'keyed', 'alpha', 'beta']], ['Protocols', ['pr1']],
    ]);
    expect(grouped(cards, kinds, 'playbooks').map((g) => [g.label, g.cards.map((c) => c.id)])).toEqual([['Blocks', ['b1']]]);
  });

  it('with no group named, grouped shows every group, as a search does', () => {
    expect(grouped(cards, kinds).map((g) => g.label)).toEqual(['Providers', 'Protocols', 'Blocks']);
    const hit = cards.filter((c) => matches(c, 'b1') || matches(c, 'pr1'));
    expect(grouped(hit, kinds).map((g) => [g.label, g.cards.map((c) => c.id)])).toEqual([['Protocols', ['pr1']], ['Blocks', ['b1']]]);
  });
  it('pillOf: Logged in, Key set, Needs key, Needs trust, Not tested, or nothing', () => {
    const one = (r: ModRow, served?: { ready: boolean; words: string }) => pillOf(cardsOf([r], [])[0]!, served);
    const login = { manifest: { auth: { style: 'bearer', login: { authorize: 'https://x.test' } } } };
    expect(one(row('a', { ...login, key: { state: 'set' } }))).toEqual({ text: 'Logged in', tone: 'ok' });
    expect(one(row('a', { ...login, key: { state: 'missing' } }))).toEqual({ text: 'Needs log in', tone: 'warn' });
    expect(one(row('a', { ...keyed, key: { state: 'set' } }))).toEqual({ text: 'Key set', tone: 'ok' });
    expect(one(row('a', { ...keyed, key: { state: 'missing' } }))).toEqual({ text: 'Needs key', tone: 'warn' });
    expect(one(row('a', { trust: 'needs-trust' }))).toEqual({ text: 'Needs trust', tone: 'warn' });
    expect(one(row('a', { problems: ['bad'] }))).toEqual({ text: 'Has a problem', tone: 'warn' });
    expect(one(row('a', { manifest: { auth: { style: 'none' } } }), { ready: false, words: 'no program' })).toEqual({ text: 'Not ready', tone: 'warn' });
    expect(one(row('a', { manifest: { auth: { style: 'none' } } }), { ready: true, words: 'ready' })).toBeUndefined();
    expect(one(row('a', { kind: 'block' }))).toBeUndefined();
    expect(pillOf(cards.find((c) => c.id === 'alpha')!)).toEqual({ text: 'Not tested', tone: 'warn' });
    expect(pillOf(cards.find((c) => c.id === 'beta')!)).toBeUndefined();
    expect(pillOf(cards.find((c) => c.id === 'gone')!)).toBeUndefined();
  });
});
