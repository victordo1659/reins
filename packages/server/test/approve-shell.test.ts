// The fence reads a command as the shell that gets it does: Windows PowerShell on Windows, bash or sh elsewhere. What it cannot read for sure is refused.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fenceAnswer, gitSafe, gitSaveOk, shellOk } from '../src/approve-fence.js';
import { main } from '../src/cli.js';
import { ask, cleanupAll, fakeHome, toolResults } from './cli-fake.js';

const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fshell-')));
const home = path.join(cwd, 'reins-home');
afterAll(() => fs.rmSync(cwd, { recursive: true, force: true }));
const win = process.platform === 'win32';

// Each of these runs something else, or gives git another option, in at least one of the shells.
const both = [
  'git add (ni pwned.txt)', 'git add (git stash)', 'git add x(git stash)', 'git add @(git stash)', 'git add $(git stash)', 'git commit -m "$(git stash)"', 'git add {git stash}',
  'git add a # "\ngit stash # "', 'git add <(git stash)',
];
const powershell = [
  ...['\u201c', '\u201d', '\u201e'].map((q) => `git commit -m "a${q} ; git stash ; echo ${q}b"`),
  ...['\u2018', '\u2019', '\u201a', '\u201b'].map((q) => `git commit -m 'a${q} ; git stash ; echo ${q}b'`),
  'git commit -m "x"--amend', "git commit -m 'x'--amend",      // two words there
  'git commit -m \'x" --amend "y\'',                            // Windows PowerShell passes the inner quotes on as they are
  'git commit -m x\u0085--amend', 'git commit -m x\u00a0--amend',
  "git commit -m --% -m ' | git stash #'", 'git commit -m "--%" -m \' | git stash #\'',
  'git commit -m "a\\" ; git stash ; echo "b"',                 // a `\` escapes nothing there
  'git add @HOME', 'git add @args', 'git add ]--force',
  "git add @'\na' \"\n'@ ; git stash ; echo \"b\"",
];
const posix = [
  'git add .\\./x', 'git add \\/etc/x', 'git add {a,../b}', 'git add `git stash`', 'git commit -m "`git stash`"', "git commit -m $'a\\'b' ; git stash ; echo 'x'",
  'git add .*', 'git add .?/x',
];
const fine = ['git add -A', 'git add src/a.ts "src/b c.ts"', 'git add src/@types *.ts', 'git commit -m "it\u2019s fine"', 'git commit -m "caf\u00e9 (a) & b | c > d # e"', 'git -c user.name="Bob Smith" -c user.email=a@b.c commit -qm "x"', 'git add -A; git commit -m "two\nlines"', 'git commit -am fix#12 2>&1'];

describe('what each shell would run or split', () => {
  for (const [shell, bad] of [['ps', [...both, ...powershell]], ['sh', [...both, ...posix]]] as const) {
    it.each(bad)(`${shell} refuses %j`, (c) => {
      expect(gitSaveOk(c, undefined, shell)).toBe(false);
      expect(gitSafe(c, cwd, home, shell)).toBe(false);
    });
    it.each(fine)(`${shell} keeps %j`, (c) => {
      expect(gitSaveOk(c, undefined, shell)).toBe(true);
      expect(gitSafe(c, cwd, home, shell)).toBe(true);
    });
  }
  it('the shell of this computer is the default', () => {
    const curly = 'git commit -m "a\u201d ; ni pwned2.txt ; echo \u201cb"';
    expect(gitSaveOk(curly)).toBe(!win); // one plain message in bash
    for (const tool of ['PowerShell', 'Bash']) {
      expect(fenceAnswer({ tool, input: { command: 'git add (ni pwned.txt)' } }, cwd, home)).toBeUndefined();
      // On Windows the tool named Bash is Git Bash, so its commands are read as bash.
      expect(fenceAnswer({ tool, input: { command: curly } }, cwd, home)).toBe(win && tool === 'PowerShell' ? undefined : 'y');
    }
  });
});

describe('usual ways to save work', () => {
  const CAT = "git commit -m \"$(cat <<'EOF'\nFix it's \"b\" (c) $x `d`\n\nmore\nEOF\n)\"";
  it('sh: a commit message from a quoted cat text', () => {
    expect(gitSaveOk(CAT, undefined, 'sh')).toBe(true);
    expect(gitSaveOk(`${CAT} && git add a.ts`, undefined, 'sh')).toBe(true);
    for (const c of [
      CAT.replace("'EOF'", 'EOF'),                                            // not quoted: the text is run
      CAT.replace('EOF\n)"', 'EOF\ngit stash\n)"'),                           // more after the end word
      CAT.replace('\n\nmore', '\nEOF\ngit stash\ncat <<\'EOF\'\nmore'),       // an earlier end word
      `${CAT}; git stash`,
    ]) {
      expect(gitSaveOk(c, undefined, 'sh'), c).toBe(false);
      expect(gitSafe(c, cwd, home, 'sh'), c).toBe(false);
    }
  });
  it('ps: one quoted word inside a message', () => {
    expect(gitSaveOk('git commit -m \'Rename "foo" to bar\'', undefined, 'ps')).toBe(true);
    for (const c of ['git commit -m \'"foo" --amend\'', 'git commit -m \'a "b --amend c" d\'', 'git commit -m \'a \\"b" --amend\'']) expect(gitSaveOk(c, undefined, 'ps'), c).toBe(false);
  });
  it('a save inside a block that asks if the last command passed', () => {
    for (const c of ['npm test; if ($?) { git commit -m "x" }', 'npm test; if ($LASTEXITCODE -eq 0) { git add -A; git commit -m "x" }']) expect(gitSafe(c, cwd, home, 'ps'), c).toBe(true);
    for (const c of ['if ($?) { git stash }', 'if ($?) { git add (git stash) }', 'if ($?) { git commit --amend -m "x" }', 'if ($?) { git add a } else { git stash }', 'if ($(git stash)) { git add a }']) expect(gitSafe(c, cwd, home, 'ps'), c).toBe(false);
    expect(gitSafe('if npm test; then git commit -m "x"; fi', cwd, home, 'sh')).toBe(true);
    expect(gitSafe('if npm test; then git add $(git stash); fi', cwd, home, 'sh')).toBe(false);
  });
});

describe('gitSafe finds git where the shell would run it', () => {
  it.each(['"git" stash', '& "git" stash', 'npm test (git stash)', '$x = git stash', 'if ($a) { git stash }', 'echo "$(git stash)"', 'g`it stash', '$x=git stash', 'echo <# " #> ; git stash <# " #>', 'echo (# "\ngit stash # "\n)', 'git diff `\r\n--output=x'])('ps: %j', (c) => expect(gitSafe(c, cwd, home, 'ps')).toBe(false));
  it.each(['"git" stash', 'g\\it stash', 'X=1 git stash', 'echo $(git stash)', 'echo "$(git stash)"', 'if true; then git stash; fi', 'command git stash', 'echo a \\>& git stash', 'case x in x) git stash;; esac', 'cat <<EOF\n"\nEOF\ngit stash\ncat <<EOF\n"\nEOF'])('sh: %j', (c) => expect(gitSafe(c, cwd, home, 'sh')).toBe(false));
  it.each(['cat $HOME/x', 'echo "git stash"', 'echo "(git stash)"', 'node -e "f(1)" > out.txt', 'npm run build # not git', 'Write-Output "a`nb"; git status --short'])('ps leaves %j', (c) => expect(gitSafe(c, cwd, home, 'ps')).toBe(true));
  it.each(['cat $HOME/x', 'echo "git stash"', 'x=$(git status --short)', "python3 - <<'EOF'\nprint(\"it's in git\")\nEOF\ngit status", 'cat <<-END\n\tuse git here\n\tEND', 'echo $((1+2))', 'if true; then git status; fi'])('sh leaves %j', (c) => expect(gitSafe(c, cwd, home, 'sh')).toBe(true));
});

describe('the filter at the end of a pipe reads only the pipe', () => {
  it.each(['npm test | grep ~/.ssh/i*', 'npm test | grep -f../secret', 'npm test | Select-String -Path:../secret', 'npm test | findstr /g:..\\secret', 'npm test | Select-String (ni pwned.txt)'])('refused: %s', (c) => {
    for (const shell of ['ps', 'sh'] as const) expect(gitSaveOk(c, (p) => shellOk(p, cwd, home), shell)).toBe(false);
  });
});

describe('shellOk', () => {
  it.each(['node --test @HOME', 'node --test .\\./x', 'node --test a\\.\\./.\\./x'])('refused: %s', (c) => expect(shellOk(c, cwd, home)).toBe(false));
});

describe('reins ask --yes, to the end', () => {
  afterEach(cleanupAll);
  it('a command inside a git add, or after a curly quote, never runs; a plain one is refused as before', async () => {
    const make = (f: string) => (win ? `ni ${f}` : `touch ${f}`);
    const bad = [make('pwned.txt'), `git add (${make('pwned1.txt')})`, ...(win ? ['git commit -m "a\u201d ; ni pwned2.txt ; echo \u201cb"'] : [`git add $(${make('pwned2.txt')})`])];
    const f = await fakeHome([{ tools: bad.map((c) => ask(c)) }]);
    const code = await main(['ask', '--yes', 'change upload'], { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env });
    expect(code).toBe(0);
    expect(fs.readdirSync(f.cwd).filter((n) => n.startsWith('pwned'))).toEqual([]);
    expect(toolResults(f).map((r) => r.error)).toEqual([true, true, true]);
  }, 60_000);
});
