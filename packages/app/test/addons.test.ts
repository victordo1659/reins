// W9 A3 and W22 (D1): the actions of an installed mod in the Marketplace's detail pane (`Row` with `pane`): no row around them, one Remove, the words for what stays.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Row, type KindRow } from '../src/Providers.js';

const row = (o: Partial<KindRow> = {}): KindRow => ({ id: 'toy-beep', kind: 'block', label: 'Toy beep', enabled: true, bundled: true, source: 'bundled', problems: [], adds: ['adds the block `beep`'], ...o });
const html = (r: KindRow, over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Row, { row: r, used: [], reload: async () => {}, pane: true, ...over }));

describe('the actions of an installed mod in the detail pane', () => {
  it('draws no row, no fold and no meta line, and keeps what the mod adds', () => {
    const h = html(row());
    expect(h).toMatch(/^<div class="rpane" data-id="toy-beep">/);
    expect(h).not.toContain('class="prow');
    expect(h).not.toContain('<details');
    expect(h).not.toContain('class="pmeta"');
    expect(h).toContain('adds the block `beep`');
  });
  it('a row that needs trust has a Trust button', () => {
    expect(html(row({ bundled: false, source: 'custom', trust: 'needs-trust', hash: 'abc', codePrompt: 'It runs code.' }))).toContain('>Trust<');
  });
  it('has exactly one Remove and no Disable', () => {
    const h = html(row());
    expect(h.match(/>Remove</g)).toHaveLength(1);
    expect(h).not.toContain('Disable');
  });
  it('a required row says Part of Reins and has no Remove; a row providers need says who needs it', () => {
    const req = html(row({ required: true }));
    expect(req).toContain('Part of Reins');
    expect(req).not.toContain('>Remove<');
    const needed = html(row(), { used: ['Alpha'] });
    expect(needed).toContain('needed by Alpha');
    expect(needed).not.toContain('>Remove<');
  });
  it('a copy of a built-in offers Remove my copy', () => {
    expect(html(row({ bundled: false, source: 'custom', replaces: 'bundled' }))).toContain('>Remove my copy<');
  });
  it('a provider row offers Edit only when the caller can edit', () => {
    const own = row({ kind: 'provider', bundled: false, source: 'custom', host: 'h.test', manifest: { models: [] } });
    expect(html(own)).not.toContain('>Edit<');
    expect(html(own, { edit: () => {} })).toContain('>Edit<');
  });
  it('without `pane` the row is the one Settings > Providers draws, with its meta line', () => {
    const h = html(row(), { pane: false });
    expect(h).toContain('class="prow"');
    expect(h).toContain('class="pmeta"');
  });
});
