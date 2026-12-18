// M3 Task 1 (the app half): a Settings row of a required mod has no Remove button (W22: and no Disable button at all); a built-in pack mod offers Customize; a copy that has fallen behind the built-in
// says so. Rendered with react-dom/server (no browser), the rows are the server's JSON.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportPanel } from '../src/ImportSummary.js';
import { Row, type KindRow } from '../src/Providers.js';
import { otherMeta, rowInfo } from '../src/providersStatus.js';

const row = (over: Partial<KindRow> = {}): KindRow => ({ id: 'say', kind: 'block', label: 'Say', enabled: true, bundled: true, source: 'bundled', pack: 'default', problems: [], ...over });
const render = (r: KindRow) => renderToStaticMarkup(createElement(Row, { row: r, used: [], reload: async () => {}, edit: () => {}, customize: () => {} }));
/** The pane draws every action as a button; a row keeps most of them under its closed More menu. */
const acts = (r: KindRow) => renderToStaticMarkup(createElement(Row, { row: r, used: [], reload: async () => {}, edit: () => {}, customize: () => {}, pane: true }));
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('Customize in the import dialog', () => {
  it('opens on the copy of the built-in: the file text is already in the dialog, and nothing else changes', () => {
    const file = JSON.stringify({ reinsMod: 1, files: { 'mod.json': '{}' } });
    const html = renderToStaticMarkup(createElement(ImportPanel, { initial: file, onDone: () => {}, onCancel: () => {} }));
    expect(html).toContain('aria-label="Mod file text"');
    expect(html).toContain(file.replaceAll('"', '&quot;'));
    const plain = renderToStaticMarkup(createElement(ImportPanel, { onDone: () => {}, onCancel: () => {} }));
    expect(plain).not.toContain('reinsMod');
  });

  it('the app project has no pack setup of its own (that is core\'s)', () => {
    expect((globalThis as unknown as { __packSetup?: string }).__packSetup).toBeUndefined();
  });
});

describe('Settings rows of the default pack', () => {
  it('a required mod has no Remove button; an optional one has; neither has Disable or Enable; both are in the pack', () => {
    expect(rowInfo(row({ required: true })).canRemove).toBe(false);
    expect(rowInfo(row()).canRemove).toBe(true);
    expect(buttons(acts(row({ required: true })))).not.toContain('Remove');
    expect(buttons(acts(row()))).toContain('Remove');
    for (const r of [row(), row({ required: true }), row({ enabled: false })]) expect(buttons(acts(r))).not.toContain('Disable');
    expect(buttons(acts(row({ enabled: false })))).not.toContain('Enable');
  });

  it('a built-in pack mod offers Customize; a user mod, a built-in outside the pack, and a copy do not', () => {
    expect(buttons(acts(row()))).toContain('Customize');
    expect(buttons(acts(row({ required: true })))).toContain('Customize');
    expect(buttons(acts(row({ pack: undefined })))).not.toContain('Customize');
    expect(buttons(acts(row({ bundled: false, source: 'custom', replaces: 'bundled' })))).not.toContain('Customize');
    expect(rowInfo(row()).canCustomize).toBe(true);
    expect(rowInfo(row({ bundled: false })).canCustomize).toBe(false);
    expect(rowInfo(row({ pack: undefined })).canCustomize).toBe(false);
  });

  it('a copy that has fallen behind says "the built-in is newer" (with the built-in\'s version); one that has not, does not', () => {
    const copy = row({ bundled: false, source: 'custom', replaces: 'bundled', builtinVersion: '1.10.0', newer: true });
    expect(rowInfo(copy).newer).toBe('the built-in is newer (1.10.0)');
    expect(otherMeta(copy, [])).toBe('block · user · default pack · replaces the built-in say · the built-in is newer (1.10.0)');
    expect(render(copy)).toContain('the built-in is newer (1.10.0)');
    const level = row({ bundled: false, source: 'custom', replaces: 'bundled', builtinVersion: '1.0.0' });
    expect(rowInfo(level).newer).toBeUndefined();
    expect(otherMeta(level, [])).not.toContain('newer');
  });

  it('the meta line names the pack and a required mod', () => {
    expect(otherMeta(row({ required: true }), [])).toBe('block · bundled · default pack · required');
    expect(otherMeta(row({ pack: undefined }), ['Dev'])).toBe('block · bundled · used by Dev');
  });
});
