// W66: a single `~` is a plain sign (an estimate, a short Windows path); only `~~two~~` strikes out.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Md } from '../src/Md.js';

const md = (text: string) => renderToStaticMarkup(createElement(Md, { text }));

describe('tilde signs in a reply', () => {
  it('two single tildes strike nothing out and stay in the text', () => {
    expect(md('It takes 2~3 days, or 5~6 days')).toContain('<p>It takes 2~3 days, or 5~6 days</p>');
    expect(md('C:\\PROGRA~1\\MICROS~1\\x.exe')).toContain('<p>C:\\PROGRA~1\\MICROS~1\\x.exe</p>');
  });

  it('two tildes on each side still strike out', () => {
    expect(md('~~gone~~')).toContain('<del>gone</del>');
  });
});
