import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AutoLinksCtx, LinkCards, Linked, linksOf } from '../src/Links.js';
import { Md } from '../src/Md.js';

describe('links in a chat', () => {
  it('finds each address once, without the sentence around it, and none in a code block', () => {
    expect(linksOf('see https://a.test/x. (or https://b.test/y), [c](https://c.test/z) and **https://a.test/x**')).toEqual(['https://a.test/x', 'https://b.test/y', 'https://c.test/z']);
    expect(linksOf('https://en.wikipedia.org/wiki/Reins_(horse)')).toEqual(['https://en.wikipedia.org/wiki/Reins_(horse)']);
    expect(linksOf('```\ncurl https://a.test\n```\nhttps://')).toEqual([]);
  });
  it("makes the addresses of a person's words clickable and keeps every letter", () => {
    const h = renderToStaticMarkup(createElement(Linked, { text: 'yo https://a.test/x, <b>ok</b>' }));
    expect(h).toBe('yo <a href="https://a.test/x" target="_blank" rel="noreferrer noopener">https://a.test/x</a>, &lt;b&gt;ok&lt;/b&gt;');
  });
  it('an address in code marks opens too; other code does not', () => {
    expect(renderToStaticMarkup(createElement(Md, { text: '`https://a.test/x`' }))).toContain('<a href="https://a.test/x"');
    expect(renderToStaticMarkup(createElement(Md, { text: '[`https://a.test/x`](https://a.test/x)' })).match(/<a /g)).toHaveLength(1);
    expect(renderToStaticMarkup(createElement(Md, { text: '`npm test`\n\n```\nhttps://a.test\n```' }))).not.toContain('<a ');
  });
  it("a link of the AI waits for a press unless Auto-approve is on; the person's own does not", () => {
    const cards = (auto: boolean, mine: boolean) => renderToStaticMarkup(createElement(AutoLinksCtx.Provider, { value: auto }, createElement(LinkCards, { text: 'https://a.test/x', mine })));
    expect(cards(false, false)).toContain('Show preview of a.test');
    expect(cards(true, false)).not.toContain('Show preview');
    expect(cards(false, true)).not.toContain('Show preview');
  });
});
