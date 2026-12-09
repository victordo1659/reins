import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const put = vi.fn();
vi.mock('../src/api.js', () => ({ get: vi.fn(), put: (...a: unknown[]) => put(...a), post: vi.fn(), ApiError: class extends Error {} }));

const { SECTIONS } = await import('../src/settings/index.js');
const { RolesView, rolesFromRows, withRole, saveRoles, providerOptions, startEntry, roleOptions, NOT_SET } = await import('../src/settings/roles.js');
import type { Provider } from '../src/Chat.js';
import type { ModRow } from '../src/providersStatus.js';

const prov = (id: string, models: string[]): Provider => ({
  id, label: id.toUpperCase(), defaultModel: models[0]!, defaultEffort: 'medium', efforts: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }],
  models: models.map((m) => ({ id: m, label: `${m} label` })),
});
const providers = [prov('claude-sub', ['claude-opus-5-5', 'claude-sonnet-5-5']), prov('openai', ['gpt-x'])];
const pack: ModRow = {
  id: 'roles-default', kind: 'roles', label: 'Model roles', enabled: true, bundled: true, source: 'bundled', problems: [],
  manifest: { order: 100, roles: [{ id: 'plan', label: 'Plan', for: 'Planning.' }, { id: 'build', label: 'Build', for: 'Writing code.' }] },
};
const mine: ModRow = { ...pack, id: 'mine', manifest: { order: 200, roles: [{ id: 'build', label: 'Make' }, { id: 'docs', label: 'Docs', for: 'Writing docs.' }] } };

beforeEach(() => put.mockReset());

describe('Settings > Roles', () => {
  it('is a section after Providers', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(ids.indexOf('roles')).toBe(ids.indexOf('providers') + 1);
    expect(SECTIONS.find((s) => s.id === 'roles')!.label).toBe('Roles');
  });

  it('lists a row per role with its label and what it is for, and says nothing is set', () => {
    const roles = rolesFromRows([pack]);
    const out = renderToStaticMarkup(createElement(RolesView, { roles, map: {}, providers, onChange: () => {} }));
    expect(out).toContain('Plan');
    expect(out).toContain('Planning.');
    expect(out).toContain('Build');
    expect(out).toContain('aria-label="Plan provider"');
    expect(out).not.toContain('Plan model'); // not set: no model picker
    expect(NOT_SET).toBe("Not set: everything uses the chat's model, as today.");
  });

  it('a set role shows its model and effort pickers', () => {
    const roles = rolesFromRows([pack]);
    const map = { plan: { provider: 'claude-sub', model: 'claude-opus-5-5', effort: 'low' } };
    const out = renderToStaticMarkup(createElement(RolesView, { roles, map, providers, onChange: () => {} }));
    expect(out).toContain('aria-label="Plan model"');
    expect(out).toContain('claude-opus-5-5 label');
    expect(out).toContain('>Low<');
    expect(out).not.toContain('aria-label="Build model"');
  });

  it('a later roles mod renames a role and adds one', () => {
    expect(rolesFromRows([mine, pack]).map((r) => [r.id, r.label, r.for])).toEqual([['plan', 'Plan', 'Planning.'], ['build', 'Make', 'Writing code.'], ['docs', 'Docs', 'Writing docs.']]);
    expect(rolesFromRows([{ ...pack, enabled: false }])).toEqual([]);
  });

  it('only the installed providers are offered, plus "not set"', () => {
    expect(providerOptions(providers).map((o) => o.value)).toEqual(['', 'claude-sub', 'openai']);
    expect(providerOptions([]).map((o) => o.value)).toEqual(['']);
  });

  it('picking a provider starts the role on its default model; "not set" clears it', async () => {
    expect(startEntry(providers, 'openai')).toEqual({ provider: 'openai', model: 'gpt-x' });
    expect(startEntry(providers, '')).toBeUndefined();
    const set = withRole({}, 'plan', startEntry(providers, 'claude-sub'));
    put.mockResolvedValue({});
    await saveRoles(set);
    expect(put).toHaveBeenLastCalledWith('/api/restore/settings', { key: 'roles.map', value: { plan: { provider: 'claude-sub', model: 'claude-opus-5-5' } } });
    await saveRoles(withRole(set, 'plan', undefined));
    expect(put).toHaveBeenLastCalledWith('/api/restore/settings', { key: 'roles.map', value: {} });
  });

  it('the step picker names each role with its model, and "none"', () => {
    const roles = rolesFromRows([pack]);
    const opts = roleOptions(roles, { plan: { provider: 'claude-sub', model: 'claude-opus-5-5' } }, providers, '');
    expect(opts.map((o) => [o.value, o.label])).toEqual([['', 'none'], ['plan', 'plan -> claude-opus-5-5 label'], ['build', 'build']]);
    expect(roleOptions(roles, {}, providers, 'gone').map((o) => o.value)).toEqual(['', 'gone', 'plan', 'build']);
  });
});
