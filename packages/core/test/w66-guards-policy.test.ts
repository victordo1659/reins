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

describe('a shell command that runs quoted text', () => {
  it.each([
    'cmd /c "type ..\\other\\x"',
    'cmd.exe /d /s /c "type ..\\other\\x"',
    'bash -ec "cat ../other/x"',
    'echo "$(cat ../other/x)"',
  ])('is read as code by the parallel fence: %s', (command) => {
    expect(run(fenced, command)).toContain('outside');
  });
  it('a backtick in double quotes is code in Bash', () => {
    expect(checkTool(fenced, 'Bash', { command: 'echo "`cat ../other/x`"' }, cwd)).toContain('outside');
  });
  it('quoted text that runs nothing is still one word', () => {
    expect(run(fenced, 'git commit -m "see ../other/x"')).toBeNull();
    expect(run(fenced, "echo '$(cat ../other/x) as text'")).toBeNull();
  });
  it('a guard reads the path after =', () => {
    expect(run(guarded, 'tool --out=migrations/x')).toContain('guarded');
    expect(run(guarded, 'tool --out=x.sql', 'migrations')).toContain('guarded');
    expect(run(guarded, 'tool --out=build/x')).toBeNull();
  });
});

describe('a script name after npm, pnpm or yarn', () => {
  const p: Policy = { mode: 'write', guards: ['packages/server/test/**'], allowShell: true };
  it.each(['npm test', 'npm run test', 'pnpm test', 'yarn run test', 'npm.cmd test', 'cd . && npm test -- a'])('is no path: %s', (command) => {
    expect(run(p, command, 'packages/server')).toBeNull();
  });
  it.each(['rm -r test', 'npm test; rm -r test', 'npm run build -- test/x', 'yarn test/a.js', 'echo yarn; rm -r test'])('other words still are: %s', (command) => {
    expect(run(p, command, 'packages/server')).toContain('guarded');
  });
});

describe('globMatcher', () => {
  it('takes dot files only when asked', () => {
    expect(globMatcher('secret/**')('secret/.env')).toBe(false);
    expect(globMatcher('secret/**', { dot: true })('secret/.ssh/id')).toBe(true);
  });
});
