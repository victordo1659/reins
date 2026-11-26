// W9 A3 and W22: a folded installed card of the Marketplace. A closed card keeps the name, "Built-in" and no "ready"; the body is inside; a row that needs you opens.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Row, type KindRow } from '../src/Providers.js';

const row = (o: Partial<KindRow> = {}): KindRow => ({ id: 'toy-beep', kind: 'block', label: 'Toy beep', enabled: true, bundled: true, source: 'bundled', problems: [], adds: ['adds the block `beep`'], ...o });
const html = (r: KindRow, fold = true) => renderToStaticMarkup(createElement('ul', null, createElement(Row, { row: r, used: [], reload: async () => {}, fold })));

describe('a folded installed card', () => {
  it('a built-in ready row is closed, says Built-in, has no ready word, and keeps its lines inside', () => {
    const h = html(row());
    expect(h).toMatch(/<details>/);
    expect(h).not.toMatch(/<details open/);
    const summary = h.slice(h.indexOf('<summary'), h.indexOf('</summary>'));
    expect(summary).toContain('Built-in');
    expect(h).not.toContain('ready');
    expect(h.slice(h.indexOf('</summary>'))).toContain('adds the block `beep`');
    expect(h.slice(h.indexOf('</summary>'))).toContain('class="pmeta"');
  });
  it('a row that needs trust is open and has a Trust button', () => {
    const h = html(row({ bundled: false, source: 'custom', trust: 'needs-trust', hash: 'abc', codePrompt: 'It runs code.' }));
    expect(h).toContain('<details open="">');
    expect(h).toContain('>Trust<');
    expect(h).toContain('needs trust');
  });
  it('has an icon (or the first letter of the label), the description line, the source line and one Remove', () => {
    const h = html(row({ description: 'Beeps when told to.', icon: '\u{1F514}' }));
    expect(h).toContain('\u{1F514}');
    expect(h).toContain('Beeps when told to.');
    expect(h).toContain('Ships with Reins');
    expect(h.match(/>Remove</g)).toHaveLength(1);
    expect(h).not.toContain('Disable');
    expect(html(row({ icon: undefined }))).toMatch(/class="micon"[^>]*>T</);
  });
  it('a required row says Part of Reins and has no Remove; a row providers need says who needs it', () => {
    const req = html(row({ required: true }));
    expect(req).toContain('Part of Reins');
    expect(req).not.toContain('>Remove<');
    const needed = renderToStaticMarkup(createElement('ul', null, createElement(Row, { row: row(), used: ['Alpha'], reload: async () => {}, fold: true })));
    expect(needed).toContain('needed by Alpha');
    expect(needed).not.toContain('>Remove<');
  });
  it('a copy of a built-in offers Remove my copy', () => {
    expect(html(row({ bundled: false, source: 'custom', replaces: 'bundled' }))).toContain('>Remove my copy<');
  });
  it('a provider row offers Edit only when the caller can edit', () => {
    const own = row({ kind: 'provider', bundled: false, source: 'custom', host: 'h.test', manifest: { models: [] } });
    expect(html(own)).not.toContain('>Edit<');
    expect(renderToStaticMarkup(createElement('ul', null, createElement(Row, { row: own, used: [], reload: async () => {}, edit: () => {}, fold: true })))).toContain('>Edit<');
  });
  it('keeps a disabled row dim and an unfolded row as before', () => {
    expect(html(row({ enabled: false }))).toContain('class="prow dim"');
    expect(html(row(), false)).not.toContain('<details');
  });
});