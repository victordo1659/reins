import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { cursorsOf } from '../src/cursors.js';
import { FileBody } from '../src/FileViewer.js';

let n = 0;
const row = (type: string, data: unknown): LogRow => ({ sessionId: 's', seq: ++n, ts: 1000 + n, runId: 'r', type, data });
const started = (agent: string, name: string, colour: string) => row('agent_started', { agent, slug: agent, name, provider: 'p', modelId: 'm', colour, cursor: 'bar' });
const edit = (agent: string, from: number, call: string) => row('agent_edit', { agent, file: 'x.ts', kind: 'edit', from, to: from, added: 1, call });
const result = (id: string) => row('engine', { type: 'tool_result', tool: 'Edit', output: 'x', id });

const rows = [started('a1', 'Ann', 'red'), started('a2', 'Bob', 'blue'), edit('a1', 2, 'c1'), edit('a2', 3, 'c2'), result('c1')];
const html = (reply: any, file = 'x.ts') => renderToStaticMarkup(createElement(FileBody, { reply, cursors: cursorsOf(rows, file) }));

describe('FileBody', () => {
  it('numbers the lines of the text', () => {
    const h = html({ text: 'one\ntwo\nthree\n' });
    expect(h.match(/class="cv-ln"/g)).toHaveLength(3);
    expect(h).toContain('>3<');
    expect(h).toContain('three');
  });

  it('draws one cursor per agent with data-solid, labelled by name', () => {
    const h = html({ text: 'one\ntwo\nthree\n' });
    expect(h.match(/class="cv-cursor"/g)).toHaveLength(2);
    expect(h).toMatch(/data-agent="a1"[^>]*data-solid="true"/);
    expect(h).toMatch(/data-agent="a2"[^>]*data-solid="false"/);
    expect(h).toContain('Ann');
    expect(h).toContain('Bob');
  });

  it('says why there is no text: over the cap, binary, gone', () => {
    expect(html({ over: true, size: 3145728 })).toContain('too large');
    expect(html({ binary: true })).toContain('Binary file');
    expect(html({ gone: true })).toContain('no longer');
  });

  it('with no reply (no git) shows the cursor list only', () => {
    const h = html(undefined);
    expect(h).not.toContain('cv-ln');
    expect(h.match(/class="cv-cursor"/g)).toHaveLength(2);
  });
});
