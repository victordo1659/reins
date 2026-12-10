// W32 F2: page to Markdown. Fixtures in test/fixtures/web/pages are real pages saved by hand (trimmed), plus one made up.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToText } from '../src/mods/fetch/html.js';

const dir = path.join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'web', 'pages');
const page = (n: string) => fs.readFileSync(path.join(dir, n), 'utf8').replace(/\r\n/g, '\n');   // a CRLF checkout must not change the text inside a <pre>

describe('htmlToText', () => {
  it('reads a Wikipedia article: title, headings, absolute links, no menus', () => {
    const r = htmlToText(page('wikipedia-cron.html'), 'https://en.wikipedia.org/wiki/Cron');
    expect(r.title).toMatch(/^cron/i);
    expect(r.markdown).toMatch(/^#{1,3} .+/m);
    expect(r.markdown).toMatch(/\]\(https:\/\/en\.wikipedia\.org\/wiki\/[^)]+\)/);
    expect(r.markdown).not.toMatch(/\]\(\/wiki/); // every link is absolute
    expect(r.markdown).toContain('is a time-based [job scheduler]');
    expect(r.markdown).not.toMatch(/Toggle the table of contents|Jump to content|Main menu|\[edit\]/);
    expect(r.chars).toBeGreaterThan(1000);
    expect(r.chars).toBeLessThan(r.markdown.length); // text only, not the link addresses
  });

  it('reads an MDN reference page: a heading, a code block fenced, a table as pipes', () => {
    const r = htmlToText(page('mdn-array-at.html'), 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/at');
    expect(r.title).toMatch(/Array\.prototype\.at\(\)/);
    expect(r.markdown).toMatch(/^## /m);
    expect(r.markdown).toMatch(/^```\w*\n[\s\S]+?\n```$/m);
    expect(r.markdown).toMatch(/^\| .+ \|$/m);
    expect(r.markdown).not.toMatch(/Skip to main content|Skip to search/);
    expect(r.markdown).toMatch(/\]\(https:\/\/developer\.mozilla\.org\//);
  });

  it('a docs index with no article still gives its list of pages', () => {
    const r = htmlToText(page('node-docs-index.html'), 'https://nodejs.org/api/index.html');
    expect(r.title).toMatch(/Node\.js/);
    expect(r.markdown).toContain('Assertion testing');
    expect(r.markdown).toMatch(/\]\(https:\/\/nodejs\.org\/api\/assert\.html\)/);
    expect(r.chars).toBeGreaterThan(500);
  });

  it('drops nav, scripts, styles, the cookie banner, the sidebar and the footer; keeps the page', () => {
    const r = htmlToText(page('nav-heavy.html'), 'https://docs.example.com/handbook/');
    expect(r.title).toBe('Widget Handbook');
    for (const gone of ['SCRIPT-TEXT-MARKER', 'STYLE-TEXT-MARKER', 'COOKIE-BANNER-MARKER', 'NAV-MARKER', 'MENU-DIV-MARKER', 'SHARE-MARKER', 'SIDEBAR-MARKER', 'FOOTER-MARKER']) expect(r.markdown).not.toContain(gone);
    expect(r.title).toBe('Widget Handbook'); // Readability moves the h1 that repeats the title into the title
    expect(r.markdown).toContain('## Install');
    expect(r.markdown).toContain('[downloads page](https://docs.example.com/downloads/widget.zip)');
    expect(r.markdown).toContain('[the mirror](https://example.com/mirror)');
    expect(r.markdown).toContain('the top'); // a fragment link keeps its text
    expect(r.markdown).not.toContain('](#top)');
  });

  it('writes the page parts: image, fence, pipes, nested list, quote', () => {
    const r = htmlToText(page('nav-heavy.html'), 'https://docs.example.com/handbook/');
    expect(r.markdown).toContain('[image]'); // the data: image
    expect(r.markdown).not.toContain('iVBORw0KGgo');
    expect(r.markdown).toContain('[image: the widget diagram]');
    expect(r.markdown).toContain('```sh\nwidget --init\nwidget run --fast\n```');
    expect(r.markdown).toContain('| Flag | Meaning |\n| --- | --- |\n| --fast | Skip the checks |');
    expect(r.markdown).toContain('- First step\n  - Nested detail\n- Second step');
    expect(r.markdown).toContain('> Always read the report.');
  });

  it('with no article, the body walk drops the furniture and the cookie banner', () => {
    const html = `<html><head><title>Tiny</title></head><body><div id="cookie-banner">COOKIES-HERE</div><nav>NAVTEXT</nav><h1>Hello</h1><p>One short line.</p><footer>FOOT</footer></body></html>`;
    const r = htmlToText(html, 'https://x.example/');
    expect(r.markdown).toBe('# Hello\n\nOne short line.');
    expect(r.title).toBe('Tiny');
  });

  it('counts text, not markup', () => {
    const r = htmlToText('<html><body><p>abcde <a href="https://a.example/very/long/address/here">fghij</a></p></body></html>', 'https://x.example/');
    expect(r.chars).toBe(10);
  });
});
