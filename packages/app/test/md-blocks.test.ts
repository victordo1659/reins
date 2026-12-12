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
  it('finished blocks stay the same strings while the tail grows', () => {
    const full = SAMPLES[0]! + SAMPLES[3]!;
    const a = blocks(full.slice(0, full.length - 10));
    const b = blocks(full);
    expect(b.slice(0, a.length - 1)).toEqual(a.slice(0, -1));
  });
});
