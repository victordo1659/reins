// W53 T1a: the shared parts of a page.
import { readFileSync } from 'node:fs';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Card, Empty, Facts, ListRow, Page, PageHeader, PageSection } from '../src/parts.js';

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const count = (text: string, what: RegExp) => [...text.matchAll(new RegExp(what, 'g'))].length;
const go = () => {};
/** True when a button opens while another is still open. */
const nested = (text: string) => {
  let open = 0;
  for (const m of text.matchAll(/<\/?button\b/g)) { open += m[0].startsWith('</') ? -1 : 1; if (open > 1) return true; }
  return false;
};

describe('Page', () => {
  it('is a named main, narrow unless wide', () => {
    expect(html(h(Page, { label: 'Usage', children: 'x' }))).toMatch(/^<main class="page" aria-label="Usage">/);
    expect(html(h(Page, { label: 'Agents', wide: true, children: 'x' }))).toMatch(/^<main class="page wide" aria-label="Agents">/);
  });
});

describe('PageHeader', () => {
  const tabs = { label: 'Days', items: [{ id: 'd1', label: 'Today' }, { id: 'd7', label: 'Week', count: 3 }], value: 'd7', onPick: go };
  it('draws one h1 and one tab row', () => {
    const out = html(h(PageHeader, { title: 'Usage', line: 'Tokens and cost of your chats.', tabs }));
    expect(count(out, /<h1\b/)).toBe(1);
    expect(out).toContain('Tokens and cost of your chats.');
    expect(count(out, /role="tablist"/)).toBe(1);
    expect(out).toContain('aria-label="Days"');
    expect(count(out, /role="tab"/)).toBe(2);
    expect(count(out, /aria-selected="true"/)).toBe(1);
    expect(out).toMatch(/aria-selected="true"[^>]*tabindex="0"[^>]*>Week<span class="n">3<\/span>/);
    expect(out).toMatch(/aria-selected="false"[^>]*tabindex="-1"[^>]*>Today</);
  });
  it('has no tab row, back or actions unless asked', () => {
    const out = html(h(PageHeader, { title: 'Settings' }));
    expect(out).not.toMatch(/<button|tablist|<p/);
  });
  it('draws Back with a breadcrumb, and the actions', () => {
    const out = html(h(PageHeader, { title: 'Nightly', back: { label: 'Schedule', onBack: go }, actions: h('button', { type: 'button', className: 'primary' }, 'Run now') }));
    expect(out).toContain('>Back</button>');
    expect(out).toContain('Schedule');
    expect(out).toContain('Run now');
    expect(count(out, /<h1\b/)).toBe(1);
  });
});

describe('PageSection, Card, Facts', () => {
  it('a section is named, with its count', () => {
    const out = html(h(PageSection, { title: 'By model', count: 2, children: 'rows' }));
    expect(out).toMatch(/<section[^>]*aria-label="By model"/);
    expect(out).toMatch(/<h2>By model<\/h2><span class="pcount">2<\/span>/);
  });
  it('a list card holds its rows as list items', () => {
    const out = html(h(Card, { list: true, label: 'Jobs', children: [h(ListRow, { key: 1, label: 'One' }), h(ListRow, { key: 2, label: 'Two' })] }));
    expect(out).toMatch(/^<ul class="card list" aria-label="Jobs">/);
    expect(count(out, /<li\b/)).toBe(2);
    expect(html(h(Card, { children: 'x' }))).toBe('<div class="card">x</div>');
  });
  it('facts are name and value pairs', () => {
    expect(html(h(Facts, { items: [['Repeats', 'every day'], ['Folder', 'shop']] }))).toBe('<dl class="facts"><dt>Repeats</dt><dd>every day</dd><dt>Folder</dt><dd>shop</dd></dl>');
  });
});

describe('ListRow', () => {
  it('with onOpen and actions has no button inside a button', () => {
    const out = html(h(ListRow, { label: 'Nightly check', line: 'at 09:00', end: 'done', tone: 'bad', id: 'j1', onOpen: go, actions: h('button', { type: 'button' }, 'Run now') }, h('button', { type: 'button' }, 'More')));
    expect(nested(out)).toBe(false);
    expect(count(out, /<button\b/)).toBe(3);
    expect(out).toMatch(/data-id="j1"/);
    expect(out).toMatch(/data-tone="bad"/);
    // the one button that opens is named by the label and described by the line
    const by = /<button type="button" class="ropen" aria-describedby="([^"]+)">Nightly check<\/button>/.exec(out)?.[1];
    expect(by).toBeTruthy();
    expect(out).toContain(`id="${by}">at 09:00<`);
    expect(out).toContain('class="rchev"');
  });
  it('without onOpen has no button and no chevron', () => {
    const out = html(h(ListRow, { label: 'Plain', line: 'words' }));
    expect(out).not.toMatch(/<button|rchev|aria-describedby/);
  });
  it('its click area covers the row, and its actions sit above it', () => {
    const css = readFileSync(new URL('../src/parts.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ropen::after \{[^}]*position: absolute;[^}]*inset: 0;/);
    expect(css).toMatch(/\.ractions, \.rmore \{[^}]*position: relative;[^}]*z-index: 1;/);
    expect(css).toMatch(/container(-type)?: (page \/ )?inline-size/);
    expect(css).toMatch(/@container page \(max-width: 640px\)/);
    expect(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')).toContain("import './parts.css';");
  });
});

describe('Empty', () => {
  it('draws at most one button', () => {
    expect(count(html(h(Empty, { words: 'No finished runs yet.', action: { label: 'New job', onGo: go } })), /<button\b/)).toBe(1);
    const bare = html(h(Empty, { words: 'Nothing needs you.' }));
    expect(bare).not.toContain('<button');
    expect(bare).toContain('Nothing needs you.');
  });
});
