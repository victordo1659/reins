import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LogRow } from '@reins/server/store.js';
import { Md } from '../src/Md.js';
import { renderRow } from '../src/rows.js';
import { initial, reduce } from '../src/state.js';

const md = (text: string) => renderToStaticMarkup(createElement(Md, { text }));
const row = (type: string, data: unknown = {}): LogRow => ({ sessionId: 's', seq: 1, ts: 1, type, data });
const sess = reduce(initial(), row('note'), 0).sessions.s!;
const ctx = { sess, act: { answer: async () => {}, resume: () => {} } };

describe('markdown in the chat', () => {
  it('bold, inline code, a fenced block, a list and a table become elements', () => {
    expect(md('**Spec for step 3**')).toContain('<strong>Spec for step 3</strong>');
    expect(md('use `npm test`')).toContain('<code>npm test</code>');
    expect(md('```\nlet a = 1;\n```')).toContain('<pre><code>let a = 1;\n</code></pre>');
    expect(md('- one\n- two')).toMatch(/<ul>\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ul>/);
    expect(md('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<table>');
    expect(md('~~gone~~')).toContain('<del>gone</del>');
  });

  it('raw html is not emitted, a javascript: link has no href, a normal link opens in a new tab', () => {
    expect(md('<script>alert(1)</script>')).not.toContain('<script');
    expect(md('[x](javascript:alert(1))')).not.toContain('javascript:');
    const a = md('[site](https://example.com)');
    expect(a).toContain('href="https://example.com"');
    expect(a).toContain('target="_blank"');
    expect(a).toContain('rel="noreferrer noopener"');
  });

  it('a link that is not http, https or mailto is its words with the path, not a dead link', () => {
    expect(md('See [the file](src/a.ts).')).toContain('<p>See the file (src/a.ts).</p>');
    expect(md('[a.ts](E:/my%20app/a.ts#L12)')).toContain('<p>a.ts (E:/my app/a.ts#L12)</p>');
    expect(md('[a.ts](<E:\\my app\\a.ts>)')).toContain('<p>a.ts (E:\\my app\\a.ts)</p>');
    expect(md('[a.ts](file:///E:/x/a.ts)')).toContain('<p>a.ts (file:///E:/x/a.ts)</p>');
    expect(md('[**src/a.ts**](src/a.ts)')).toContain('<p><strong>src/a.ts</strong></p>');   // the path is there already
    expect(md('[x](a%E2%80%AEb.ts)')).toContain('<p>x (a&lt;U+202E&gt;b.ts)</p>');
    expect(md('[x](100%.txt)')).toContain('<p>x (100%.txt)</p>');
    expect(md('[part](#part)')).toContain('<p>part</p>');
    expect(md('[x](javascript:alert(1))')).toContain('<p>x</p>');
    expect(md('[me](mailto:a@example.com) and https://example.com/a and www.example.com').match(/<a /g)).toHaveLength(3);
    expect(md('![x](javascript:alert(1))')).not.toContain('javascript:');
  });

  it('a formula is drawn in each way a model writes it, also in a list and over more lines', () => {
    for (const t of ['so \\(H_0: p_A=p_B\\) holds', 'so $H_0: p_A=p_B$ holds', 'so $$H_0: p_A=p_B$$ holds']) expect(md(t), t).toContain('class="katex"');
    for (const t of ['$$SE=\\sqrt{0.09\\times0.91}$$', '\\[\nz\n= \\frac{1}{2}\n\\]', '$$\na\n- b\n$$', '1. step\n   $$\n   x^2\n   $$']) {
      expect(md(t), t).toContain('katex-display');
      expect(md(t), t).not.toContain('katex-error');
    }
    expect(md('\\(a*b*c\\) and *d*').match(/<em>/g)).toHaveLength(1);
  });

  it('money, shell names, code and an open formula stay as they are written', () => {
    for (const t of ['from $5 to $10', '$5-$10, or $20', '**$5** and **$10**', '`$x$`', '```\n$$x$$\n\\(y\\)\n```', '```\n$$x$$', '~~~\n\\[x\\]\n~~~', '- ```\n  $a$\n  ```', '$HOME and $PATH', '$HOME/$USER', 'open $$x + 1', '\\$x$']) expect(md(t), t).not.toContain('katex');
    expect(md('from $5 to $10')).toContain('<p>from $5 to $10</p>');
    expect(md('```\n$$x$$\n```\n\nthen \\(y\\)')).toContain('$$x$$');
    expect(md('```\n$$x$$\n```\n\nthen \\(y\\)')).toContain('katex');
  });

  it('plain text keeps its words; the agent text, its reasoning and a subagent result draw it', () => {
    expect(md('just words here')).toContain('just words here');
    expect(renderToStaticMarkup(renderRow(row('engine', { type: 'text', text: '**hi**' }), ctx))).toContain('<div class="msg agent txt"><div class="md"><p><strong>hi</strong></p></div><button class="chip speaker"');
    expect(renderToStaticMarkup(renderRow(row('engine', { type: 'thinking', tokens: 3, text: 'a `b`' }), { ...ctx, thinking: { heads: new Set([1]), now: 1 } } as never))).toContain('<code>b</code>');
    expect(renderToStaticMarkup(renderRow(row('subagent_result', { title: 't', text: '# Plan\n- x' }), ctx))).toContain('<h1>Plan</h1>');
    expect(renderToStaticMarkup(renderRow(row('subagent_result', { title: 't' }), ctx))).toContain('handed back');   // an old row with no text
  });
});
