import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { blocks } from '../src/Md.js';

const html = (t: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, t)).replace(/>\s+</g, '><'); // the newline react-markdown puts between block nodes is not content
const SAMPLES = [
  '# Title\n\nA paragraph with **bold** and `code`.\n\nAnother one.\n',
  '- one\n\n- two\n\n- three\n\nafter the list\n',
  '1. a\n\n   continued text\n\n2. b\n\n3. c\n',
  '```ts\nconst a = 1;\n\nconst b = 2;\n```\n\ntext after\n',
  '| a | b |\n|---|---|\n| 1 | 2 |\n\nnext\n',
  '> quote\n\n> another\n\n---\n\nend\n',
];

describe('blocks', () => {
  it('never cuts a code fence, and a loose list stays one block', () => {
    expect(blocks(SAMPLES[3]!).length).toBe(2);
    expect(blocks(SAMPLES[1]!).length).toBe(2);
    expect(blocks(SAMPLES[2]!).length).toBe(1);
  });
  it('joins back to the exact text', () => {
    for (const s of SAMPLES) expect(blocks(s).join('')).toBe(s);
  });
  it('renders the same as the whole text for the usual shapes', () => {
    for (const s of SAMPLES) expect(blocks(s).map(html).join(''), s).toBe(html(s));
  });
  const NESTED = [
    'Here:\n\n````md\n# How\n\n```js\na\n\nb\n```\n\nmore\n````\n\nafter\n',
    '~~~\n```\n\nx\n~~~\n\nafter\n',
    '```\n~~~\n\nx\n```\n\nafter\n',
    '```\n```js\n\nx\n```\n\nafter\n',            // a fence with a word after it does not close
    '```\n    ```\n\nx\n```\n\nafter\n',            // nor one that is set in four more
    '```one line``` here\n\nafter\n\nend\n',
    '- ```\n  a\n\n  b\n  ```\n\nafter\n\n```\nc\n\nd\n```\n\nend\n',
  ];
  it('a fence closes only with its own character, at least as long, and nothing after it', () => {
    expect(blocks(NESTED[0]!)).toEqual(['Here:\n\n', '````md\n# How\n\n```js\na\n\nb\n```\n\nmore\n````\n\n', 'after\n']);
    expect(NESTED.slice(1).map((s) => blocks(s).length)).toEqual([2, 2, 2, 2, 3, 4]);
    for (const s of NESTED) { expect(blocks(s).join('')).toBe(s); expect(blocks(s).map(html).join(''), s).toBe(html(s)); }
  });
  it('a nested code block reads right at every moment of the stream, and finished blocks stay the same', () => {
    const full = NESTED[0]!;
    let before: string[] = [];
    for (let n = 1; n <= full.length; n++) {
      const part = full.slice(0, n);
      const now = blocks(part);
      expect(now.map(html).join(''), JSON.stringify(part)).toBe(html(part));
      expect(now.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
      before = now;
    }
  });
  it('finished blocks stay the same strings while the tail grows', () => {
    const full = SAMPLES[0]! + SAMPLES[3]!;
    const a = blocks(full.slice(0, full.length - 10));
    const b = blocks(full);
    expect(b.slice(0, a.length - 1)).toEqual(a.slice(0, -1));
  });
});
