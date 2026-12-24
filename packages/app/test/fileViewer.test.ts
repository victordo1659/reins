import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { cursorsOf } from '../src/cursors.js';
import { FileBody } from '../src/FileViewer.js';

let n = 0;
const row = (type: string, data: unknown): LogRow => ({ sessionId: 's', seq: ++n, ts: 1000 + n, runId: 'r', type, data });
const started = (agent: string, name: string, colour: string) => row('agent_started', { agent, slug: agent, name, provider: 'p', modelId: 'm', colour, cursor: { shape: 'M3 2L3 19L8 14Z', label: name } });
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

  it('a tab stays a tab and a Windows line end is not shown; other hidden characters are', () => {
    const h = html({ text: 'one\r\n\ttwo\tx\r\na\rb\u202ec\u200b\r\n' });
    expect(h.match(/class="cv-ln"/g)).toHaveLength(3);
    expect([...h.matchAll(/class="cv-src">([^<]*)</g)].map((m) => m[1])).toEqual(['one', '\ttwo\tx', 'a&lt;U+000D&gt;b&lt;U+202E&gt;c&lt;U+200B&gt;']);
  });

  it('draws one cursor per agent with data-solid, labelled by name', () => {
    const h = html({ text: 'one\ntwo\nthree\n' });
    expect(h.match(/class="cv-cursor"/g)).toHaveLength(2);
    expect(h).toMatch(/data-agent="a1"[^>]*data-solid="true"/);
    expect(h).toMatch(/data-agent="a2"[^>]*data-solid="false"/);
    expect(h).toContain('Ann');
    expect(h).toContain('Bob');
  });

  it('draws the path of the row in a 24x24 box, hollow or solid', () => {
    const h = html({ text: 'one\ntwo\nthree\n' });
    expect(h.match(/viewBox="0 0 24 24"/g)).toHaveLength(2);
    expect(h.match(/<path d="M3 2L3 19L8 14Z"/g)).toHaveLength(2);
    expect(h).toMatch(/data-agent="a1"[\s\S]*?fill:red/);
    expect(h).toMatch(/data-agent="a2"[\s\S]*?fill:none/);
  });

  it('a row without a cursor object draws a plain dot, not a path', () => {
    const bare = [row('agent_started', { agent: 'a9', name: 'Cy', colour: 'green' }), edit('a9', 1, 'c9')];
    const h = renderToStaticMarkup(createElement(FileBody, { reply: { text: 'one\n' }, cursors: cursorsOf(bare, 'x.ts') }));
    expect(h).toContain('cv-dot');
    expect(h).not.toContain('<path');
    expect(h).toContain('Cy');
  });

  it('uses the label of the row', () => {
    const labelled = [row('agent_started', { agent: 'a8', name: 'Di', colour: 'red', cursor: { shape: 'M0 0L5 5Z', label: 'Di (me)' } }), edit('a8', 1, 'c8')];
    expect(renderToStaticMarkup(createElement(FileBody, { reply: { text: 'one\n' }, cursors: cursorsOf(labelled, 'x.ts') }))).toContain('Di (me)');
  });

  it('says why there is no text: over the cap, binary, gone', () => {
    expect(html({ over: true, size: 3145728 })).toContain('This file is larger than 2 MB. Cursors show line numbers only.');
    expect(html({ over: true, size: 3145728 })).not.toContain('3145728');
    expect(html({ binary: true })).toContain('Binary file: there is no text to show.');
    expect(html({ gone: true })).toContain('no longer');
  });

  it('a failed read shows its words as an alert, and no lines', () => {
    const h = html({ error: 'Reins cannot read this file (EACCES).' });
    expect(h).toContain('role="alert"');
    expect(h).toContain('Could not read the file: Reins cannot read this file (EACCES).');
    expect(h).not.toContain('cv-ln');
  });

  it('overWords replaces the over line', () => {
    const h = renderToStaticMarkup(createElement(FileBody, { reply: { over: true, size: 3145728 }, cursors: [], overWords: 'This file is larger than 2 MB, so Reins does not show it.' }));
    expect(h).toContain('so Reins does not show it.');
    expect(h).not.toContain('Cursors show line numbers only.');
  });

  it('over the cap, the list says where each cursor is', () => {
    const h = html({ over: true, size: 3145728 });
    expect(h).toContain('Ann at line 2');
    expect(h).toContain('Bob at line 3');
  });

  it('with no reply (no git) shows the cursor list only', () => {
    const h = html(undefined);
    expect(h).not.toContain('cv-ln');
    expect(h.match(/class="cv-cursor"/g)).toHaveLength(2);
  });
});
