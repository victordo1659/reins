import { describe, expect, it } from 'vitest';
import { filesOverlap, globWords, globsOverlap } from '../src/job-files.js';

describe('globsOverlap', () => {
  const yes: Array<[string, string]> = [
    ['src/a.ts', 'src/a.ts'], ['SRC/A.ts', 'src/a.ts'], ['.\\src\\a.ts', 'src/a.ts'],
    ['src/**', 'src/x/y.ts'], ['**/*.ts', 'a/b.ts'], ['**', 'a/b/c.ts'],
    ['a*.ts', 'ab*.ts'], ['src/a*', 'src/a.txt'], ['*a*', '*b*'],
    ['src/?.ts', 'src/a.ts'], ['a/**/b', 'a/b'], ['a/**/b', 'a/x/y/b'],
  ];
  const no: Array<[string, string]> = [
    ['src/a.ts', 'src/b.ts'], ['src/a.ts', 'lib/a.ts'], ['src/**', 'lib/**'], ['**/*.ts', '**/*.css'],
    ['*.ts', '*.css'], ['a*.ts', 'b*.ts'], ['src/?.ts', 'src/a.css'], ['a/b', 'a/b/c'],
  ];
  it.each(yes)('%s overlaps %s', (a, b) => {
    expect(globsOverlap(a, b)).toBe(true);
    expect(globsOverlap(b, a)).toBe(true);
  });
  it.each(no)('%s does not overlap %s', (a, b) => {
    expect(globsOverlap(a, b)).toBe(false);
    expect(globsOverlap(b, a)).toBe(false);
  });
  it('compares two lists', () => {
    expect(filesOverlap(['lib/**', 'src/a.ts'], ['src/*.ts'])).toBe(true);
    expect(filesOverlap(['lib/**'], ['src/*.ts'])).toBe(false);
    expect(filesOverlap([], ['**'])).toBe(false);
  });
});

describe('globWords', () => {
  it.each(['', '/abs', 'C:\\x', '../x', 'a/../b', 'a[bc]', '{a,b}', '!a', 'a**b', 'a'.repeat(401)])('refuses %j with words', (g) => {
    const w = globWords(g);
    expect(typeof w).toBe('string');
    expect(w).toBeTruthy();
  });
  it.each(['src/**/*.ts', 'a?.css', '**'])('allows %s', (g) => {
    expect(globWords(g)).toBeUndefined();
  });
});
