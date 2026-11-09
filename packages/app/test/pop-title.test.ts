import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Pop } from '../src/Pop.js';

const html = (o: Record<string, unknown>) => renderToStaticMarkup(createElement(Pop, { icon: 'plus', label: 'Run in parallel', text: 'Run in parallel', children: () => null, ...o } as never));

describe('Pop opener title', () => {
  it('says what the button does when a title is given, and still names the button by its label', () => {
    const h = html({ title: 'Split one job into tasks and run them at the same time' });
    expect(h).toContain('title="Split one job into tasks and run them at the same time"');
    expect(h).toContain('aria-label="Run in parallel"');
  });
  it('with no title the label is the title, as before', () => {
    expect(html({})).toContain('title="Run in parallel"');
  });
});
