import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Dropdown, stepIndex, aheadIndex } from '../src/Dropdown.js';

const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta', disabled: true }, { value: 'c', label: 'Gamma' }, { value: 'd', label: 'Alto' }];
const html = (p: Partial<Parameters<typeof Dropdown>[0]> = {}) =>
  renderToStaticMarkup(createElement(Dropdown, { options, value: 'a', onChange: () => {}, label: 'Letter', ...p }));

describe('Dropdown, closed', () => {
  it('is one button: a combobox with its label, the chosen value and the chosen words', () => {
    const out = html({ value: 'c' });
    expect(out).toContain('role="combobox"');
    expect(out).toContain('aria-label="Letter"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('data-value="c"');
    expect(out).toContain('>Gamma<');
    expect(out).not.toContain('role="listbox"');
  });
  it('a value the list lacks shows the placeholder; disabled and title pass through', () => {
    expect(html({ value: 'zz', placeholder: 'Pick one' })).toContain('>Pick one<');
    const out = html({ disabled: true, title: 'why', className: 'sx-pill' });
    expect(out).toContain('disabled=""');
    expect(out).toContain('title="why"');
    expect(out).toContain('sx-pill');
  });
});

describe('Dropdown keys', () => {
  it('Up and Down step over disabled entries and stop at the ends', () => {
    expect(stepIndex(options, 0, 1)).toBe(2);
    expect(stepIndex(options, 2, -1)).toBe(0);
    expect(stepIndex(options, 3, 1)).toBe(3);
    expect(stepIndex(options, 0, -1)).toBe(0);
  });
  it('typing finds the next entry that starts with the letters, wrapping, skipping disabled', () => {
    expect(aheadIndex(options, 0, 'a')).toBe(3);
    expect(aheadIndex(options, 3, 'a')).toBe(0);
    expect(aheadIndex(options, 0, 'al')).toBe(0);
    expect(aheadIndex(options, 0, 'alt')).toBe(3);
    expect(aheadIndex(options, 0, 'be')).toBe(-1);
    expect(aheadIndex(options, 0, 'g')).toBe(2);
  });
});

describe('no native select is left in the app', () => {
  it('no <select in packages/app/src', () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(n) && /<select[\s>]/.test(readFileSync(p, 'utf8'))) found.push(p);
      }
    };
    walk(join(__dirname, '..', 'src'));
    expect(found).toEqual([]);
  });
});
