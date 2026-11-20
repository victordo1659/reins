// The note a finished job leaves (jobNote).
import { describe, expect, it } from 'vitest';
import { jobNote } from '../src/extract.js';
import type { PointFile } from '../src/safety-types.js';

describe('jobNote', () => {
  const f = (path: string, was: PointFile['was'], add: number | null, del: number | null): PointFile => ({ path, was, add, del });
  const id = (s: string): string => s;
  const check = { command: 'npm test', exitCode: 0, passed: true, ms: 12000, tail: '' };

  it('jobNote redacts before it cuts', () => {
    const key = 'sk-test-' + 'Z9'.repeat(16);
    expect(key).toHaveLength(40);
    const r = jobNote({ task: 'a'.repeat(290) + key, files: [], red: (s) => s.split(key).join('[hidden]') });
    expect(r.text).toContain('[hidden]');
    expect(r.text).not.toContain(key.slice(0, 8));
    expect(r.title).not.toContain(key.slice(0, 8));
  });

  it('prints each kind of file change', () => {
    const r = jobNote({ task: 'fix it', files: [f('a.ts', 'changed', 3, 1), f('b.ts', 'added', 5, 0), f('c.ts', 'removed', 0, 4), f('d.bin', 'changed', null, null)], red: id });
    expect(r.text).toContain('Changed: a.ts +3 -1, b.ts new, c.ts deleted, d.bin changed');
    expect(r.paths).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.bin']);
  });

  it('lists 30 files and cuts the task to 300', () => {
    const files = Array.from({ length: 31 }, (_, i) => f(`f${i}.ts`, 'changed', 1, 1));
    const r = jobNote({ task: 'b'.repeat(400), files, red: id });
    expect(r.paths).toHaveLength(30);
    expect(r.text).toContain('f29.ts');
    expect(r.text).not.toContain('f30.ts');
    expect(r.text.split('\n')[0]).toBe(`Task: ${'b'.repeat(300)}`);
  });

  it('prints the check result, and no Check line without one', () => {
    const files = [f('a.ts', 'changed', 1, 1)];
    expect(jobNote({ task: 't', files, check, red: id }).text).toContain('Check: npm test passed in 12 s');
    expect(jobNote({ task: 't', files, check: { ...check, passed: false, exitCode: 1 }, red: id }).text).toContain('Check: npm test failed (exit 1)');
    expect(jobNote({ task: 't', files, check: { ...check, skipped: 'No check is set.' }, red: id }).text).toContain('Check: No check is set.');
    expect(jobNote({ task: 't', files, red: id }).text).not.toContain('Check:');
  });

  it('the title is the first line, cut to 80', () => {
    expect(jobNote({ task: 'first line\nsecond', files: [], red: id }).title).toBe('Job finished: first line');
    expect(jobNote({ task: 'c'.repeat(200), files: [], red: id }).title).toBe(`Job finished: ${'c'.repeat(80)}`);
  });
});
