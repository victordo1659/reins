// W9 A3: a folded Add-ons card. A closed card keeps the name, "Built-in" and no "ready"; the body is inside; a row that needs you opens.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Row, type KindRow } from '../src/Providers.js';

const row = (o: Partial<KindRow> = {}): KindRow => ({ id: 'toy-beep', kind: 'block', label: 'Toy beep', enabled: true, bundled: true, source: 'bundled', problems: [], adds: ['adds the block `beep`'], ...o });
const html = (r: KindRow, fold = true) => renderToStaticMarkup(createElement('ul', null, createElement(Row, { row: r, used: [], reload: async () => {}, edit: () => {}, fold })));

describe('a folded Add-ons card', () => {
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
  it('keeps a disabled row dim and an unfolded row as before', () => {
    expect(html(row({ enabled: false }))).toContain('class="prow dim"');
    expect(html(row(), false)).not.toContain('<details');
  });
});