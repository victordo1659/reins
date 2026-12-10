import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { McpForm } from '../src/McpFormView.js';
import { emptyMcp, mcpBody, MCP_FIELDS, withHoles } from '../src/mcpForm.js';
import { errorsByField } from '../src/providerForm.js';

const address = (over = {}) => ({ ...emptyMcp(), mode: 'address' as const, id: 'wiki', url: 'https://mcp.example.com/mcp', ...over });

describe('mcpBody with an address', () => {
  it('sends url and no command; auto sends no transport', () => {
    const { body, errors } = mcpBody(address());
    expect(errors).toEqual({});
    expect(body).toEqual({ id: 'wiki', url: 'https://mcp.example.com/mcp' });
    expect(body).not.toHaveProperty('command');
  });

  it('sends transport, header lines and a key line for each ${VAR}', () => {
    const f = address({ transport: 'sse', headers: 'Authorization: Bearer ${WIKI_TOKEN}\nX-Team: red', keys: [{ env: 'WIKI_TOKEN', value: 's3' }] });
    expect(mcpBody(f).body).toEqual({
      id: 'wiki', url: 'https://mcp.example.com/mcp', transport: 'sse',
      headers: { Authorization: 'Bearer ${WIKI_TOKEN}', 'X-Team': 'red' }, keys: [{ env: 'WIKI_TOKEN', value: 's3' }],
    });
    // a hole with no key line yet gets a name-only one
    expect(mcpBody(address({ headers: 'Authorization: Bearer ${OTHER}' })).body.keys).toEqual([{ env: 'OTHER' }]);
    expect(withHoles([], 'A: ${X} ${X}\nB: ${Y}').map((k) => k.env)).toEqual(['X', 'Y']);
  });

  it('says what is missing or malformed', () => {
    expect(mcpBody(address({ url: ' ' })).errors.url).toMatch(/address/);
    expect(mcpBody(address({ headers: 'nocolon' })).errors.headers).toMatch(/Name: value/);
  });

  it('a command form still sends command', () => {
    expect(mcpBody({ ...emptyMcp(), id: 'x', command: 'node s.mjs' }).body).toEqual({ id: 'x', command: 'node s.mjs' });
  });

  it("puts the kind's refusal of a key-looking header on the headers field", () => {
    const words = '`headers.Authorization` holds what looks like a key. Keys go in Settings > Providers, never in a mod.';
    expect(errorsByField([words, '`url` must be an address.'], MCP_FIELDS).byField).toEqual({ headers: [words], url: ['`url` must be an address.'] });
  });
});

describe('McpForm view', () => {
  const html = renderToStaticMarkup(createElement(McpForm, { onDone: () => {}, onCancel: () => {} }));
  it('starts on Command and offers Address', () => {
    expect(html).toContain('Command');
    expect(html).toContain('Address');
    expect(html).not.toContain('Streamable HTTP');
  });
});
