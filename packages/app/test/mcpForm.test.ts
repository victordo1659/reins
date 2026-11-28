import { describe, it, expect } from 'vitest';
import { emptyMcp, mcpBody, MCP_FIELDS } from '../src/mcpForm.js';
import { errorsByField } from '../src/providerForm.js';
import { pillOf, type Card } from '../src/store.js';

const filled = (over = {}) => ({ ...emptyMcp(), label: 'Fake', id: 'fake', command: 'node server.mjs', ...over });

describe('mcpBody', () => {
  it('makes the body of POST /api/mods/mcp: id, label, command, and only what was filled', () => {
    expect(mcpBody(filled())).toEqual({ body: { id: 'fake', label: 'Fake', command: 'node server.mjs' }, errors: {} });
  });

  it('keeps key lines (a line with no value stays as a name only), env lines, timeout and tools', () => {
    const f = filled({
      keys: [{ env: ' FAKE_TOKEN ', value: 'abc' }, { env: 'OTHER_TOKEN', value: '' }, { env: '', value: '' }],
      env: 'HOST=example.com\n\n MODE = a=b ', timeout: '30', tools: 'echo, list\nget',
    });
    expect(mcpBody(f).body).toEqual({
      id: 'fake', label: 'Fake', command: 'node server.mjs',
      keys: [{ env: 'FAKE_TOKEN', value: 'abc' }, { env: 'OTHER_TOKEN' }],
      env: { HOST: 'example.com', MODE: 'a=b' }, timeout: 30, tools: ['echo', 'list', 'get'],
    });
  });

  it('says in plain words what the text cannot make', () => {
    expect(mcpBody(filled({ id: '', command: ' ' })).errors).toEqual({ id: 'Give the server an id.', command: 'Give the command that starts the server.' });
    expect(mcpBody(filled({ env: 'NOEQUALS' })).errors.env).toMatch(/NAME=value/);
    expect(mcpBody(filled({ timeout: 'soon' })).errors.timeout).toMatch(/number/);
    expect(mcpBody(filled({ timeout: '0' })).errors.timeout).toMatch(/more than 0/);
  });
});

describe('errorsByField with the MCP map', () => {
  it('puts a server word on its field and the rest in general', () => {
    const got = errorsByField(['`keys[0].env` must be a variable name.', '`command` is required.', 'Something else.'], MCP_FIELDS);
    expect(got.byField).toEqual({ keys: ['`keys[0].env` must be a variable name.'], command: ['`command` is required.'] });
    expect(got.general).toEqual(['Something else.']);
  });

  it('keeps the provider map as the default', () => {
    expect(errorsByField(['`baseUrl` must be an address.']).byField).toEqual({ baseUrl: ['`baseUrl` must be an address.'] });
  });
});

describe('pillOf with a status from the server', () => {
  const card = (row: object): Card => ({ id: 'x', label: 'X', description: '', kind: 'other', version: '', source: 'custom', requires: [], installed: true, row: { id: 'x', kind: 'other', label: 'X', enabled: true, bundled: false, source: 'custom', problems: [], ...row } });
  it('shows it after the trust and problem checks', () => {
    const status = { text: 'Running · 6 tools', tone: 'ok' };
    expect(pillOf(card({ status }))).toEqual(status);
    expect(pillOf(card({ status, trust: 'needs-trust' }))?.text).toBe('Needs trust');
    expect(pillOf(card({ status, problems: ['bad'] }))?.text).toBe('Has a problem');
  });
});
