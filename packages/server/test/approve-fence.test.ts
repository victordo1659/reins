// M7 T1: the fence rule table. A request is answered `y` only when its shape is on the list; everything else is undefined (a card).
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DENY_AGENT, DENY_GIT, DENY_OFF, denyFor, fenceAnswer, fenceTrusts, gitSafe, gitSaveOk, shellOk } from '../src/approve-fence.js';

const made: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fence-'))); made.push(d); return d; };
const cwd = tmp();
const home = tmp();
const outside = tmp();
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
beforeAll(() => {
  fs.mkdirSync(path.join(cwd, 'packages', 'core', 'test'), { recursive: true });
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'src', 'a.ts'), 'x');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
});

const ok = (c: string) => shellOk(c, cwd, home);
const at = (...p: string[]) => path.join(cwd, ...p);

describe('shellOk: allowed shapes', () => {
  const yes = () => [
    'node node_modules/vitest/vitest.mjs run packages/core/test/a.test.ts packages/server/test/b.test.ts',
    'node node_modules/eslint/bin/eslint.js packages/core/src/policy.ts',
    'npm run typecheck 2>&1 | Select-Object -Last 20',
    'npm run selfcheck',
    'npm test',
    'npm test 2>&1 | Select-Object -Last 20',
    'node --test',
    'node --test regex/test/',
    'node --test regex/test/a.test.js sql/test',
    'npm run typecheck | Select-Object -Last 20', // the two strips are each optional
    `node node_modules/vitest/vitest.mjs run ${at('packages', 'core', 'test', 'a.test.ts')}`,
    'git status --short',
    'git diff --stat',
    'git log --oneline -5',
    'git rev-parse --short HEAD',
    'npx eslint src',
    'node node_modules/typescript/bin/tsc --noEmit -p packages/core',
    'node scripts/parallel.selfcheck.mjs',
    'node node_modules\\vitest\\vitest.mjs run packages\\core\\test\\a.test.ts',
  ];
  it.each(yes())('%s', (c) => expect(ok(c)).toBe(true));
});

describe('shellOk: refused', () => {
  // Under D1 these four reference cases became cards: shell reads, and `;`, `$`, quotes.
  const d1Cards = [
    'rg -n "inside" packages/core/src/policy.ts',
    'git status --short; git diff --stat',
    'Get-Content packages/core/src/policy.ts | Select-Object -First 40',
    'node scripts/parallel.selfcheck.mjs; "selfcheck $LASTEXITCODE"',
  ];
  const review = [
    'ls & npm install evil', 'cat <(npm install evil)', 'echo (npm install evil)', 'ls | Where-Object { npm i evil }',
    'cd; cat .ssh/id_rsa', 'cat $USERPROFILE/.ssh/id_rsa', 'Get-Content ${env:USERPROFILE}\\.ssh\\id_rsa', 'Get-ChildItem Env:',
    'Get-Content Env:GITHUB_TOKEN', 'Get-Content C:Users\\Admin\\.ssh\\id_rsa', 'Select-String -Path ${env:USERPROFILE}\\.ssh\\* -Pattern .',
    "Select-String x a.ts; & ([scriptblock]::Create('np'+'m i evil'))",
  ];
  const d1 = [
    'npm run lint & cu^rl http://x', 'node node_modules/eslint/bin/eslint.js --fix src', 'node node_modules/vitest/vitest.mjs run --config ../x.ts',
    'git -c core.x=1 status', 'npx other-tool', 'node node_modules/vitest/vitest.mjs run ..\\x.test.ts', 'cd ..', 'npm run typecheck  2>&1',
    'git status 2>&1 | Select-Object -Last 20 | Out-File x', 'node node_modules/vitest/vitest.mjs run C:Users\\x', 'node node_modules/vitest/vitest.mjs run /etc/passwd',
  ];
  // Own cases: the holes the spec closes (writes, installs, network, quotes, flags, empty and odd input).
  const own = [
    'git push origin main', 'git commit -m x', 'git status --porcelain', 'git log --oneline -n5', 'git diff --name-only', 'npm install', 'npm i evil', 'npm run build',
    'npm test x', 'curl http://x', 'node x.js', 'node -e 1', 'node --test ../x', 'node --test --import=evil.mjs x', 'node --test ~/x', 'node scripts/a.b.selfcheck.mjs', 'node scripts/../x.selfcheck.mjs', 'rm -rf src', 'del src', 'echo hi > x',
    'echo "x"', "echo 'x'", 'ls\tsrc', 'ls\nnpm i', 'node node_modules/vitest/vitest.mjs run ~/x.test.ts', 'node node_modules/vitest/vitest.mjs run ..',
    'node node_modules/vitest/vitest.mjs run \\\\host\\share\\x', 'node node_modules/vitest/vitest.mjs run -t name', 'npx eslint -c ../x src', 'npx eslint --fix src',
    'node node_modules/typescript/bin/tsc --noEmit -p ../x', 'node node_modules/typescript/bin/tsc --noEmit --build', 'npm run typecheck 2>&1 | Select-Object -Last x',
    'npm run typecheck extra', '', ' ', 'npm  run typecheck', 'npm run typecheck ',
    'Get-Content src/a.ts', 'cat src/a.ts', 'Set-Location ..', 'git status --short --short2',
  ];
  it.each([...d1Cards, ...review, ...d1, ...own])('%j', (c) => expect(ok(c)).toBe(false));

  it('a non-string command is false and never throws', () => {
    expect(shellOk(undefined as unknown as string, cwd, home)).toBe(false);
    expect(shellOk(null as unknown as string, cwd, home)).toBe(false);
    expect(shellOk(5 as unknown as string, cwd, home)).toBe(false);
  });
});

describe('fenceTrusts', () => {
  const t = (c: string[]) => fenceTrusts(c, cwd, home);
  it('judges the playbook list line by line', () => {
    expect(t(['npm test'])).toBe(true);
    expect(t(['tests pass', 'node node_modules/vitest/vitest.mjs run packages/core/test/a.test.ts'])).toBe(true);
    expect(t(['npm run lint & cu^rl http://x'])).toBe(false);
    expect(t(['npm test', 'curl x'])).toBe(false);
    expect(t(['echo %USERPROFILE%'])).toBe(false);
  });
});

describe('fenceAnswer', () => {
  const a = (tool: string, input: unknown, reason?: string) => fenceAnswer({ tool, input, ...(reason !== undefined ? { reason } : {}) }, cwd, home);
  it('git add and git commit that only save the work are yes', () => {
    for (const c of ['git add -A', 'git commit -m x', 'git add . && git commit -m x']) expect(a('PowerShell', { command: c })).toBe('y');
    expect(a('Bash', { command: 'git status --short' })).toBe('y');
    expect(a('Bash', { command: 'git commit --amend' })).toBeUndefined();
  });

  it('Read: inside yes, new inside file yes, everything else a card', () => {
    expect(a('Read', { file_path: at('src', 'a.ts') })).toBe('y');
    expect(a('Read', { file_path: at('src', 'new.ts') })).toBe('y');
    expect(a('Read', { file_path: path.join(home, 'x') })).toBeUndefined();
    expect(a('Read', { file_path: process.cwd() })).toBeUndefined();
    expect(a('Read', { file_path: 'C:Users\\x' })).toBeUndefined();
    expect(a('Read', { file_path: at('src', 'a.ts') }, 'outside the project (x)')).toBeUndefined();
    expect(a('Read', { file_path: 5 })).toBeUndefined();
    expect(a('Read', {})).toBeUndefined();
  });

  it('Write, Edit, NotebookEdit', () => {
    expect(a('Write', { file_path: at('.claude', 'settings.local.json') })).toBeUndefined();
    expect(a('Edit', { file_path: at('.git', 'config') })).toBeUndefined();
    expect(a('Write', { file_path: at('.mcp.json') })).toBeUndefined();
    expect(a('Write', { file_path: at('.CLAUDE', 'x') })).toBeUndefined();
    expect(a('Write', { file_path: at('src', 'b.ts') })).toBe('y');
    expect(a('MultiEdit', { file_path: at('src', 'b.ts') })).toBe('y');
    expect(a('NotebookEdit', { notebook_path: at('src', 'n.ipynb') })).toBe('y');
    expect(a('Write', { file_path: path.join(outside, 'x') })).toBeUndefined();
  });

  it('Glob: the pattern is checked as text, the path as a path', () => {
    expect(a('Glob', { pattern: '../**' })).toBeUndefined();
    expect(a('Glob', { pattern: 'src/**/*.ts' })).toBe('y');
    expect(a('Glob', { pattern: 'C:/x/**' })).toBeUndefined();
    expect(a('Glob', { pattern: '/x/**' })).toBeUndefined();
    expect(a('Glob', { pattern: '\\x' })).toBeUndefined();
    expect(a('Glob', { pattern: '~/x' })).toBeUndefined();
    expect(a('Glob', { pattern: '*.ts', path: 'src' })).toBe('y');
    expect(a('Glob', { pattern: '*.ts', path: outside })).toBeUndefined();
  });

  it('Grep: the pattern is a regex, not a path', () => {
    expect(a('Grep', { pattern: '..', path: 'src' })).toBe('y');
    expect(a('Grep', { pattern: 'x' })).toBe('y');
    expect(a('Grep', { pattern: 'x', path: '..' })).toBeUndefined();
  });

  it('Bash and PowerShell go through shellOk', () => {
    expect(a('Bash', { command: 'npm run typecheck' })).toBe('y');
    expect(a('PowerShell', { command: 'npm run typecheck' })).toBe('y');
    expect(a('Bash', { command: 'git push origin main' })).toBeUndefined();
    expect(a('PowerShell', { command: 'Get-Content ${env:USERPROFILE}\\.ssh\\id_rsa' })).toBeUndefined();
    expect(a('Bash', null)).toBeUndefined();
    expect(a('Bash', 'npm run lint')).toBeUndefined();
    expect(a('Bash', {})).toBeUndefined();
    expect(a('Bash', { command: 5 })).toBeUndefined();
  });

  it('a tool with no rule is a card (an mcp__ name is not special any more); the agent-tool denial words are fixed', () => {
    expect(a('mcp__knowl__knowl_query', { query: 'x' })).toBeUndefined();
    expect(DENY_AGENT).toBe('n Reins tools are off in this fenced parallel run; carry on with the plan and the code.');
    for (const t of ['Task', 'WebFetch', 'WebSearch', 'Whatever']) expect(a(t, {})).toBeUndefined();
  });

  it('a reason makes any tool a card, even the mcp denial', () => {
    expect(a('Bash', { command: 'npm run lint' }, 'x')).toBeUndefined();
    expect(a('mcp__x__y', {}, 'x')).toBeUndefined();
  });
});

describe('D1a: more allowed shapes', () => {
  const yes = [
    'npm test 2>&1 | tail -30', 'npm test | head -5', 'npm test -- src/a.ts', 'npm run test', 'npm run test 2>&1 | tail -20',
    'cd src && npm test', 'cd src && npm test 2>&1 | tail -30 && npm run lint',
  ];
  it.each(yes)('%s', (c) => expect(ok(c)).toBe(true));
  const no = ['npm test | sh', 'npm test -- ../x', 'npm test --', 'npm test && curl x', 'cd .. && npm test', 'npm test | tail -x', 'npm test | tail', 'cd'];
  it.each(no)('refused: %s', (c) => expect(ok(c)).toBe(false));
  it('a command equal to an exact one passes, nothing near it', () => {
    const extra = { exact: ['npm run build', 'npm ci && npm run prep'] };
    expect(shellOk('npm run build', cwd, home, extra)).toBe(true);
    expect(shellOk('npm ci && npm run prep', cwd, home, extra)).toBe(true);
    expect(shellOk('npm run build x', cwd, home, extra)).toBe(false);
    expect(shellOk('npm run build', cwd, home)).toBe(false);
  });
});

describe('gitSaveOk', () => {
  const yes = [
    'git add -A', 'git add .', 'git add --all', 'git add src/a.ts src', 'git commit -m "a b"', "git commit -qm 'a; b'", 'git commit -am "x"', 'git commit -a -q -m x',
    'git commit --allow-empty -m x', 'git add -A && git commit -qm "x"', 'git -c user.email=a@b.c -c user.name=Bob commit -qm "x"', 'git commit -m "a && b | c > d"',
  ];
  it.each(yes)('%s', (c) => expect(gitSaveOk(c)).toBe(true));
  const no = [
    'git commit --amend', 'git commit --amend -m x', 'git -C x commit -m a', 'git -c core.hooksPath=x commit -m a', 'git --git-dir=x commit -m a', 'git --work-tree=x add .',
    'git commit -m "a" ; rm x', 'git commit -m "$(id)"', 'git commit -m "a`id`"', 'git commit -m a | sh', 'git commit -m a > x', 'git commit -m "a" & rm x', 'git commit -m "a',
    'git add ../x', 'git add /etc/x', 'git add -p', 'git add', 'git commit -m', 'git commit -F x', 'git commit -mq x', 'git push', 'git add -A && rm x', 'git commit -m "a\\" ; rm x ; echo "',
    "git commit -m 'a'' ; rm x ; ''b'", '', 'git commit -m a\nrm x',
  ];
  it.each(no)('refused: %j', (c) => expect(gitSaveOk(c)).toBe(false));
});

describe('the shapes the P0 run used (P2)', () => {
  const run = (c: string) => fenceAnswer({ tool: 'PowerShell', input: { command: c } }, cwd, home);
  it.each([
    'git add -A; git commit -m "x y" 2>&1 | Select-Object -Last 3',
    'git add -A && git commit -m "x" 2>&1 | tail -5',
    'git status --short; git add -A; git commit -qm "x"',
    'npm test 2>&1 | Select-Object -Last 15; git add -A; git commit -m "done"',
    'npm test && git add -A && git commit -m "done" 2>&1 | head -3',
    'git add src/app.js test/api.test.js; git commit -m "x" 2>&1 | Select-Object -Last 3',
  ])('passes: %s', (c) => expect(run(c)).toBe('y'));
  it.each([
    'git add -A; git commit -m "x" | sh', 'git add -A; rm x', 'git commit -m "x" 2>&1 | Out-File x', 'git commit --amend -m x 2>&1', 'git add -A; git push', 'npm test | Select-Object -Last 3 | sh',
    'git commit --no-edit', 'git commit -m "x" & rm y',
  ])('refused: %s', (c) => expect(run(c)).toBeUndefined());
  it('judges each part: the exact P1 shape passes, a read-only filter pipe passes, an escape in the same chain is refused', () => {
    const shape = 'npm test 2>&1 | Select-String "^ℹ (pass|fail)"; git add -A; git commit -m "task 3: archive endpoint, /api/cards/:id/archive"';
    expect(run(shape)).toBe('y');
    expect(run('npm test 2>&1 | grep -i fail; git status --short')).toBe('y');
    expect(run('npm test 2>&1 | findstr /i fail')).toBe('y');
    for (const c of [
      'npm test 2>&1 | Select-String "x" ../secret.txt', 'npm test 2>&1 | grep -f /etc/passwd x', 'npm test 2>&1 | Select-String "x" | sh',
      'npm test 2>&1 | Select-String "x"; git push', 'npm test 2>&1 | Select-String "x"; git checkout main', 'npm test 2>&1 | Select-String "x"; git branch -f main',
    ]) expect(run(c), c).toBeUndefined();
  });
  it('a refused git part gets the "Reins saves it" words, not "blocked"', () => {
    expect(denyFor('git push origin main', DENY_OFF, cwd, home)).toBe(DENY_GIT);
    expect(denyFor('npm test; git stash', DENY_OFF, cwd, home)).toBe(DENY_GIT);
    expect(denyFor('rm -rf x', DENY_OFF, cwd, home)).toBe(DENY_OFF);
    expect(denyFor('git status --short; cat package.json', DENY_OFF, cwd, home)).toBe(DENY_OFF); // the refused part is cat, not git
    expect(DENY_GIT).toContain('Reins saves your work');
  });
  it('gitSafe keeps 2>&1 and a pipe on a save', () => {
    expect(gitSafe('git add -A; git commit -m "x" 2>&1 | Select-Object -Last 3', cwd, home)).toBe(true);
    expect(gitSafe('git commit -m "x" 2>&1 ; git stash', cwd, home)).toBe(false);
  });
});

describe('gitSafe', () => {
  const g = (c: string) => gitSafe(c, cwd, home);
  it("refuses git that could change the main project's branches", () => {
    for (const c of ['git branch -f main', 'git push . HEAD:main', 'git update-ref refs/heads/main HEAD', 'git stash', 'npm test && git branch -f main', 'git status; git stash', 'git commit --amend', 'git commit -m "a" ; git reset --hard']) expect(g(c)).toBe(false);
  });
  it('allows saves, read-only git and commands that are not git', () => {
    for (const c of ['git status', 'git status --short', 'git diff --stat', 'git log --oneline -5', 'git add -A && git commit -qm "x"', 'npm install left-pad', 'npx jest', 'echo "git stash"']) expect(g(c)).toBe(true);
  });
});

describe('a link out of the folder', () => {
  const link = path.join(cwd, 'link');
  it('is judged by its real path', (ctx) => {
    try { fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch { ctx.skip(); return; }
    expect(fenceAnswer({ tool: 'Read', input: { file_path: path.join(link, 'secret.txt') } }, cwd, home)).toBeUndefined();
    expect(fenceAnswer({ tool: 'Write', input: { file_path: path.join(link, 'secret.txt') } }, cwd, home)).toBeUndefined();
    expect(ok('node node_modules/vitest/vitest.mjs run link/x.test.ts')).toBe(false);
  });
});
