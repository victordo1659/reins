import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pickFor } from '../src/BlockPanel.js';
import { OptionPicker, pickerList } from '../src/OptionPicker.js';

const options = [{ id: 'm1', label: 'Model One' }, { id: 'm2', label: 'Model Two' }];
const html = (p: Partial<Parameters<typeof OptionPicker>[0]>) =>
  renderToStaticMarkup(createElement(OptionPicker, { options, value: '', onChange: () => {}, label: 'Model', ...p }));
const list = (p: Partial<Parameters<typeof pickerList>[0]>) => pickerList({ options, value: '', ...p });

describe('OptionPicker', () => {
  it('an empty value with a blank shows that text as the button and as its first entry, then the options', () => {
    expect(html({ blank: 'Model One' })).toContain('data-value=""');
    expect(html({ blank: 'Model One' })).toContain('>Model One<');
    expect(list({ blank: 'Model One' })).toEqual([{ value: '', label: 'Model One' }, { value: 'm1', label: 'Model One' }, { value: 'm2', label: 'Model Two' }]);
  });
  it('an empty value with no blank asks to pick, and that entry cannot be chosen', () => {
    expect(list({})[0]).toEqual({ value: '', label: 'Pick a model', disabled: true });
    expect(html({})).toContain('>Pick a model<');
  });
  it('a chosen model has no empty entry unless a blank is given', () => {
    expect(list({ value: 'm2' }).some((o) => o.value === '')).toBe(false);
    expect(list({ value: 'm2', blank: 'Model One' })[0]).toEqual({ value: '', label: 'Model One' });
    expect(html({ value: 'm2' })).toContain('>Model Two<');
  });
  it('a model the catalog lacks stays selectable', () => {
    expect(list({ value: 'typed' })).toContainEqual({ value: 'typed', label: 'typed' });
    expect(html({ value: 'typed' })).toContain('>typed<');
  });
  it('the button says the short words (the model), the list the long ones (with the price)', () => {
    const priced = [{ id: 'm1', label: 'Sonnet 5.5 . $2.00 / M input', short: 'Sonnet 5.5' }];
    const out = html({ options: priced, value: 'm1' });
    expect(out).toMatch(/class="dd-text">Sonnet 5.5</);
    expect(out).not.toContain('$2.00');
    expect(list({ options: priced, value: 'm1' })).toEqual([{ value: 'm1', label: 'Sonnet 5.5 . $2.00 / M input', short: 'Sonnet 5.5' }]);
  });
  it('passes its class, title and disabled to the dropdown, and the label as the combobox name', () => {
    const out = html({ value: 'm1', className: 'sx-pill', title: 'why', disabled: true });
    expect(out).toContain('sx-pill');
    expect(out).toContain('title="why"');
    expect(out).toContain('disabled=""');
    expect(out).toContain('aria-label="Model"');
    expect(out).toContain('role="combobox"');
  });
});

describe('OptionPicker groups and the typed id', () => {
  const two = [
    { id: 'a:m1', label: 'M1', group: 'Alpha' }, { id: 'a:m2', label: 'M2', group: 'Alpha' }, { id: 'b:x', label: 'X', group: 'Beta' },
  ];
  const three = [...two, { id: 'c:y', label: 'Y', group: 'Gamma' }];
  it('groups by provider when the list spans providers, values provider:model', () => {
    const got = list({ options: three, value: 'a:m1' });
    expect([...new Set(got.map((o) => o.group))]).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(got).toContainEqual({ value: 'b:x', label: 'X', group: 'Beta' });
  });
  it('is a flat list for one provider, tagged or not', () => {
    expect(list({ options: two.slice(0, 2), value: 'a:m1' }).some((o) => o.group)).toBe(false);
    expect(list({ value: 'm1' }).some((o) => o.group)).toBe(false);
  });
  it('a current model the list lacks is added to its provider\'s group, by its name', () => {
    expect(list({ options: two, value: 'a:typed' })).toContainEqual({ value: 'a:typed', label: 'typed', group: 'Alpha' });
    expect(list({ options: two, value: 'b:claude-opus-5-6' })).toContainEqual({ value: 'b:claude-opus-5-6', label: 'Claude Opus 5.6', group: 'Beta' });
  });
  it('the Blocks panel: a model field takes a typed id and a reasoning field does not; the list stays as given', () => {
    const f = (input: string) => ({ input, inherits: false }) as any;
    const models = [{ id: 'm1', label: 'M1' }];
    expect(pickFor(f('model'), { models, efforts: [] })).toMatchObject({ options: models, other: {} });
    expect(pickFor(f('effort'), { models, efforts: [] }).other).toBeUndefined();
  });
  it('"Other model..." is the last entry, only when asked for', () => {
    expect(list({ options: two, value: 'a:m1', other: { own: 'a' } }).at(-1)).toEqual({ value: '__other__', label: 'Other model...' });
    expect(list({ options: two, value: 'a:m1' }).some((o) => o.label.includes('Other model'))).toBe(false);
    expect(list({ options, value: 'm1', other: {} }).at(-1)?.value).toBe('__other__');
  });
});
