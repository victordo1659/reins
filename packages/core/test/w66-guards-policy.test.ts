import { describe, expect, it } from 'vitest';
import { checkTool, globMatcher } from '../src/policy.js';
import type { Policy } from '../src/compile.js';

const cwd = 'D:\\proj';
const guarded: Policy = { mode: 'write', guards: ['migrations/**', '**/*.lock'], allowShell: true };
const fenced: Policy = { mode: 'write', guards: [], allowShell: true, inside: true };
const run = (p: Policy, command: string, workdir?: string) => checkTool(p, 'PowerShell', { command, ...(workdir === undefined ? {} : { workdir }) }, cwd);

describe('a shell command is judged from its workdir', () => {
  it('a guard holds when workdir is the guarded folder, or a word is relative to workdir', () => {
    expect(run(guarded, 'Remove-Item 1.sql', 'migrations')).toContain('guarded');
    expect(run(guarded, 'Remove-Item 1.sql', 'D:\\proj\\migrations')).toContain('guarded');
    expect(run(guarded, 'Remove-Item ../migrations/1.sql', 'src')).toContain('guarded');
    expect(run(guarded, 'Remove-Item yarn.lock', 'web')).toContain('web/yarn.lock');
    expect(run(guarded, 'npm test', 'web')).toBeNull();
    expect(run(guarded, 'npm test', '.')).toBeNull();
  });
  it('a parallel task cannot step out through workdir', () => {
    expect(run(fenced, 'Remove-Item owner.txt', 'D:\\other')).toContain('outside');
    expect(run(fenced, 'Remove-Item ../../owner.txt', 'sub')).toContain('outside');
    expect(run(fenced, 'Remove-Item x.txt', 'sub')).toBeNull();
    // `../` from the project folder is refused too: the command may have left workdir first.
    expect(run(fenced, 'Remove-Item ../x.txt', 'sub')).toContain('outside');
  });
  it('a cd inside the command does not get past either check', () => {
    expect(run(guarded, 'cd ..; Remove-Item migrations/1.sql', 'app')).toContain('guarded');
    expect(run(fenced, 'cd ..; cd ..; cd ..; Remove-Item owner.txt', 'a/b')).toContain('outside');
  });
});

describe('globMatcher', () => {
  it('takes dot files only when asked', () => {
    expect(globMatcher('secret/**')('secret/.env')).toBe(false);
    expect(globMatcher('secret/**', { dot: true })('secret/.ssh/id')).toBe(true);
  });
});
