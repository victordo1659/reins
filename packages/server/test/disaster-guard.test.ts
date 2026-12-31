// The disaster guard: which command texts it refuses and which it lets run. Only TEXT goes to the check here: nothing in this file is ever run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import activate from '../src/mods/disaster-guard/index.js';
import { disasterWords, type GuardCtx } from '../src/mods/disaster-guard/guard.js';

const base = { isDir: () => true, branchAt: () => 'feat/x' };
const winCtx = { ...base, cwd: 'C:\\Code\\app', platform: 'win32' as const, home: 'C:\\Users\\Ann', temp: ['C:\\Users\\Ann\\AppData\\Local\\Temp'], sysRoot: 'C:\\Windows' };
const PS: GuardCtx = { ...winCtx, shell: 'ps' };
const GIT_BASH: GuardCtx = { ...winCtx, shell: 'sh' };
const LINUX: GuardCtx = { ...base, shell: 'sh', cwd: '/home/ann/app', platform: 'linux', home: '/home/ann', temp: ['/tmp'] };
const MAC: GuardCtx = { ...LINUX, cwd: '/Users/ann/app', platform: 'darwin', home: '/Users/ann' };

const stops = (c: GuardCtx, about: string, list: string[]) => { for (const x of list) expect(disasterWords(x, c) ?? 'it runs', x).toContain(about); };
const runs = (c: GuardCtx, list: string[]) => { for (const x of list) expect(disasterWords(x, c), x).toBeUndefined(); };

describe('a drive, the system folder, a user folder', () => {
  it('Git Bash', () => stops(GIT_BASH, 'would delete', [
    'rm -rf /', 'rm -rf ///', 'rm -rf /*', 'rm -fr -- /', 'rm / -r -f', 'rm --recursive --force /', 'rm -rf --no-preserve-root /', 'rm -Rf /c', 'rm -rf /c/', 'rm -rf /c/*', 'rm -rf C:/', 'rm -rf "C:\\\\"', "rm -rf 'C:\\'", 'rm -rf D:/*',
    'rm -rf ~', 'rm -rf ~/', 'rm -rf ~/*', 'rm -rf $HOME', 'rm -rf "$HOME"', 'rm -rf "$HOME"/*', 'rm -rf ${HOME}', 'rm -rf "${HOME}/"', 'rm -rf "${HOME:?}"/*', 'rm -rf "$USERPROFILE"', 'rm -rf /c/Users/Ann', 'rm -rf /c/users/ann/*', 'rm -rf /c/Users/Other', 'rm -rf C:/Users', 'rm -rf "C:\\Users\\Ann"', 'rm -rf /c/Windows',
    'rm -rf /c/Users/Ann/x/..', 'rm -rf ./dist /', 'cd / && rm -rf *', 'cd ~; rm -rf ./*', 'cd ~ && rm -rf {*,.*}', 'cd ~/a/b && rm -rf ../..',
  ]));
  it('Windows PowerShell', () => stops(PS, 'would delete', [
    'Remove-Item -Recurse -Force C:\\', 'Remove-Item C:\\* -Recurse -Force', 'remove-item -r C:/', 'Remove-Item -Path "C:\\" -Recurse -ErrorAction SilentlyContinue', "ri 'C:\\Users' -Recurse", 'rm -Recurse -Force ~', 'rm -r "~"', 'rm -rf /', 'del $HOME -Recurse', 'rd -Recurse $env:USERPROFILE', 'Remove-Item "$env:USERPROFILE\\*" -Recurse', 'Remove-Item ${env:USERPROFILE} -Recurse',
    'Remove-Item -LiteralPath $env:SystemDrive\\ -Recurse', 'Remove-Item $env:SystemRoot -Recurse:$true', 'Remove-Item "$env:HOMEDRIVE$env:HOMEPATH" -Recurse', 'Remove-Item C:\\Temp\\a, C:\\ -Recurse', 'if (Test-Path C:\\x) { Remove-Item -Recurse C:\\Users\\Ann }', 'Set-Location C:\\; Remove-Item * -Recurse -Force', '$null = Remove-Item -Recurse -Force `\n  C:\\', "& 'Remove-Item' -Recurse C:\\",
  ]));
  it('cmd.exe, from both shells', () => {
    stops(PS, 'would delete', ['cmd /c rd /s /q C:\\', 'cmd.exe /c "rmdir /s /q %USERPROFILE%"', 'cmd /d /s /c "del /s /q C:\\*"', "cmd /c 'rd /s /q \"C:\\Users\"'", 'cmd /c "cd /d C:\\ && rd /s /q ."', 'cmd /c "echo x & rd /s /q %SystemDrive%\\"']);
    stops(GIT_BASH, 'would delete', ['cmd //c "rd /s /q C:\\\\"', "cmd /c 'rd /s /q %USERPROFILE%'", 'cmd.exe //c rd //s //q C:/']);
  });
  it('Linux and macOS', () => {
    stops(LINUX, 'would delete', ['rm -rf /', 'sudo rm -rf /*', 'rm -rf /home', 'rm -rf /home/ann', 'rm -rf ~', 'rm -r /home/other/']);
    stops(MAC, 'would delete', ['rm -rf /Users', 'rm -rf /users/Ann', 'rm -rf $HOME/']);
    runs(LINUX, ['rm -rf /c', 'rm -rf /home/ann/x', 'rm -rf /home/Ann/x', 'rm -rf /opt/app']);
    runs({ ...LINUX, home: '/root' }, ['rm -rf /build']);
  });
  it('through chains, subshells, other shells and wrappers', () => stops(GIT_BASH, 'would delete', [
    'npm test && rm -rf ~', 'npm test || rm -rf ~', 'true; rm -rf ~', 'ls | rm -rf ~', 'ls\nrm -rf ~', '(rm -rf ~)', '( cd / ; rm -rf * )', '{ rm -rf ~; }', 'f() { rm -rf ~; }', 'function f { rm -rf ~; }; f', 'echo $(rm -rf ~)', 'echo "a $(rm -rf ~) b"', 'echo `rm -rf ~`', 'x=$(rm -rf ~)',
    'if true; then rm -rf ~; fi', 'for f in a b; do rm -rf ~; done', '! rm -rf ~', 'bash -c "rm -rf ~"', "bash -lc 'rm -rf $HOME'", 'sh -c "cd / && rm -rf *"', 'bash -o pipefail -c "rm -rf ~"', 'bash -c "bash -c \'rm -rf ~\'"', 'eval "rm -rf ~"', 'powershell -NoProfile -Command "Remove-Item -Recurse C:\\\\"', 'powershell.exe "Remove-Item -Recurse C:/"',
    'sudo rm -rf ~', 'sudo -u root rm -rf ~', 'env A=1 rm -rf ~', 'A=1 rm -rf ~', 'nohup rm -rf ~ &', 'timeout 10 rm -rf ~', 'nice -n 5 rm -rf ~', 'command rm -rf ~', '/bin/rm -rf ~', '\\rm -rf ~', '"rm" -rf ~', 'xargs rm -rf ~', 'rm -rf ~ 2>/dev/null', 'rm -rf \\\n  ~', 'cat <<EOF\ntext\nEOF\nrm -rf ~', 'case x in a) rm -rf ~;; esac',
  ]));
});

describe('a .git folder', () => {
  it('is kept, wherever the command names it', () => {
    stops(GIT_BASH, 'whole history', ['rm -rf .git', 'rm -rf ./.git/', 'rm -rf .git/*', 'cd sub && rm -rf .git', 'rm -rf /c/Code/other/.git', 'rm -rf "$PWD/.git"', 'rm -rf ~/.git', '(cd /tmp/x && ls); rm -rf .git']);
    stops(PS, 'whole history', ['Remove-Item .git -Recurse -Force', 'Remove-Item -Recurse -Force C:\\Code\\app\\.git', 'cmd /c rd /s /q .git']);
    expect(disasterWords('cd sub && rm -rf .git', GIT_BASH)).toContain('C:/Code/app/sub/.git');
  });
  it('may go in the temp folder, when it is no folder, and when the place is not known', () => {
    runs(GIT_BASH, ['rm -rf /tmp/x/.git', 'cd /tmp/x && rm -rf .git', 'rm -rf C:/Users/Ann/AppData/Local/Temp/a/b/.git', 'cd $(mktemp -d) && git init && rm -rf .git', 'cd "$D" && rm -rf .git', 'rm -rf "$D/.git"', 'rm -rf .git/hooks', 'rm -rf .git/rebase-merge', 'rm -f .git/index.lock', 'rm -rf .github', 'rm -rf .gitignore', 'rm .git']);
    runs({ ...GIT_BASH, isDir: () => false }, ['git clone --depth 1 https://x.example/t.git app && rm -rf app/.git']);
  });
});

describe('a force push to main or master', () => {
  it('named in the command', () => {
    for (const c of [GIT_BASH, PS]) stops(c, 'force push', ['git push --force origin main', 'git push -f origin master', 'git push origin main --force', 'git push --force-with-lease origin main', 'git push --force-with-lease=main:abc origin main', 'git push origin +main', 'git push origin +HEAD:main', 'git push -f origin feat:main', 'git push -uf origin refs/heads/main', 'git -C ../x push -f origin main', 'git -c a.b=c push -f origin dev main', 'npm test; git push -f origin main', 'git.exe push -f origin "main"', 'git push -o ci.skip -f origin main']);
    stops(PS, 'force push', ['& "C:\\Program Files\\Git\\cmd\\git.exe" push -f origin main']);
    stops(GIT_BASH, 'force push', ['bash -c "git push -f origin main"', 'cd ../x && sudo git push -f origin main 2>&1 | tail -3']);
  });
  it('not named: only when main is checked out, and nothing before it changed that', () => {
    const main = { ...GIT_BASH, branchAt: (d: string) => (d === 'C:/Code/app' || d === 'C:\\Code\\app' ? 'main' : 'feat/x') };
    stops(main, 'force push', ['git push -f', 'git push --force origin', 'git push -f origin HEAD', 'git add -A && git commit -m x && git push --force-with-lease']);
    runs(main, ['git push', 'cd ../other && git push -f', 'git -C ../other push -f', 'git checkout feat/y && git push -f', 'git switch -c z; git push -f origin HEAD', 'cd "$D" && git push -f', 'git push -f --tags']);
    runs(GIT_BASH, ['git push -f', 'git push --force-with-lease origin HEAD']);
  });
  it('any other push runs', () => runs(GIT_BASH, [
    'git push origin main', 'git push -u origin main', 'git push -f origin feat/x', 'git push --force-with-lease origin feat/main', 'git push -f origin main:gh-pages', 'git push origin +feat', 'git push -f origin main-2', 'git push -f origin "$B"', 'git push --force --dry-run origin main', 'git push main -f feat', 'git stash push -f main', 'git push origin main --follow-tags', 'git fetch -f origin main', 'git push --force-if-includes origin main', 'git push origin main; rm -f x',
  ]));
});

describe('a disk', () => {
  it('is not wiped', () => {
    stops(PS, 'wipe a disk', ['Format-Volume -DriveLetter D', 'Get-Volume D | Format-Volume', 'Clear-Disk -Number 1 -RemoveData', 'diskpart', 'diskpart /s x.txt', 'format D:', 'format.com e: /q', 'cmd /c "format d: /y"', 'vssadmin delete shadows /all /quiet', 'vssadmin.exe Delete Shadows /All', "'list disk' | diskpart", 'powershell -c "Clear-Disk 1"']);
    stops(LINUX, 'wipe a disk', ['mkfs.ext4 /dev/sda1', 'sudo mkfs -t ext4 /dev/nvme0n1', 'dd if=/dev/zero of=/dev/sda bs=1M', 'sudo dd if=x.iso of=/dev/disk2']);
    stops(GIT_BASH, 'wipe a disk', ['dd if=x of=//./PhysicalDrive1', "dd if=x of='\\\\.\\PhysicalDrive1'", 'echo list disk | diskpart']);
  });
  it('reading, helping, images and names that only look alike run', () => {
    runs(LINUX, ['dd if=/dev/zero of=disk.img bs=1M count=10', 'dd if=/dev/sda of=/dev/null', 'mkfs.ext4 disk.img', 'mkfs.ext4 --help', 'which mkfs', 'command -v mkfs.ext4', 'man mkfs', 'npm run format', 'cargo fmt', 'git log --format=%H']);
    runs(PS, ['Format-Table', 'Get-Disk | Format-List', 'format /?', 'Get-Help Clear-Disk', 'Get-Command diskpart', 'vssadmin list shadows', 'Clear-Disk 1 -WhatIf', 'npm run format']);
  });
});

describe('text is not a command', () => {
  it('sh', () => runs(GIT_BASH, [
    'git commit -m "never rm -rf / or git push --force origin main"', "git commit -m 'x; rm -rf ~; y'", 'git commit -m "x && rm -rf ~"', 'git commit -m "push the fix + more to main"', 'grep "diskpart" -r src', "grep -rn 'rm -rf /' .", "rg 'a|diskpart|format c:'", 'echo rm -rf /', 'echo "rm -rf ~"', 'printf "%s" "$(echo rm -rf /)"',
    '# rm -rf /', 'ls # then; rm -rf ~', 'ls #\\\n', "cat <<'EOF'\nrm -rf /\n$(rm -rf ~)\nEOF", 'cat > x.sh <<EOF\nrm -rf ~\nEOF\nls', 'cat <<-END | tee x\n\trm -rf ~\n\tEND', "git commit -m \"$(cat <<'EOF'\nfix: don't\nrm -rf /\nEOF\n)\"", 'cat <<< "rm -rf /"', "python - <<'PY'\nx = 'rm -rf /'\ndiskpart\nPY",
    'LIST=(rm -rf ~)', 'L=(diskpart format)', 'case $x in diskpart|mkfs) echo no;; diskpart) ls;; esac', '[[ $x =~ ^(diskpart|x)$ ]]', "awk '{ rm -rf / }' x", 'node -e "x(); rm -rf /"', 'docker run --rm img rm -rf /', "ssh host 'rm -rf /'", 'bash clean.sh /', 'X="rm -rf /"', "$'rm -rf \\' /'",
  ]));
  it('PowerShell and cmd', () => runs(PS, [
    "git commit -m 'it''s; Remove-Item -Recurse C:\\'", 'git commit -m "a `"; Remove-Item -Recurse C:\\"', "git commit -m @'\nRemove-Item -Recurse C:\\\ndiskpart\n'@", '# Remove-Item -Recurse C:\\', '<# diskpart\n #> ls', "Select-String 'diskpart|format c:' x", "'diskpart' | Out-File x", '"diskpart"', '$s = "diskpart"; $s', "@('diskpart', 'x') -contains $y", 'Write-Output “a; diskpart; b”', 'cmd /c echo "a & format c:"', 'cmd /c "echo ""x & format c:"""', '@{ diskpart = 1 }', "Write-Host (Get-Date) diskpart",
  ]));
  it('what cannot be read runs', () => runs(GIT_BASH, ['rm -rf / "', "rm -rf ~ '", 'echo $(rm -rf ~', 'rm -rf / )', '$(('.repeat(20_000), '('.repeat(50_000), '']));
});

describe('ordinary work runs', () => {
  it('sh', () => runs(GIT_BASH, [
    'rm -rf node_modules', 'rm -rf ./dist', 'rm -rf dist/*', 'rm -rf *', 'rm -rf ~/Downloads/x', 'rm -rf "$HOME/.cache"', 'rm -rf /c/Users/Ann/project', 'rm -rf C:/Code/app', 'rm -rf /tmp/*', 'rm -rf /c/Users/Ann/AppData/Local/Temp/*', 'rm -f ~/*', 'rm ~', 'rm -rf "~"', "rm -rf './~'", "rm -rf '$HOME'", 'rm -rf \\~', 'rm -rf ~old', "rm -rf '%USERPROFILE%'", "rm -rf '/*'x", 'rm -rf "$DIR"/*', 'rm -rf /$X', 'rm -rf $(pwd)/x',
    'export HOME=$(mktemp -d); npm test; rm -rf "$HOME"', 'HOME=/tmp/h; rm -rf ~', 'cd / && ls && cd - && rm -rf *', '(cd / && ls); rm -rf *', 'cd build && rm -rf *', 'git reset --hard', 'git clean -fdx', 'git branch -D main', 'git rm -rf .', 'ls / ; rm -rf x', 'rm -rf x > /dev/null',
  ]));
  it('PowerShell and cmd', () => runs(PS, [
    'Remove-Item -Recurse -Force node_modules', 'Remove-Item C:\\ -Force', 'Remove-Item C:\\* -Recurse -WhatIf', 'Remove-Item ~\\* -Recurse -Include *.tmp', 'Remove-Item $env:TEMP\\* -Recurse', 'Remove-Item "$env:USERPROFILE\\Downloads\\x" -Recurse', 'Remove-Item C:\\ -Recurse:$false', "Remove-Item '$HOME' -Recurse", 'Remove-Item $x -Recurse', 'cmd /c rd /s /q dist', 'cmd /c "del /s /q C:\\*.tmp"', 'cmd /c "rd /s /q %TEMP%\\x"', 'cmd /c "rd /s /q ~"', 'cmd /c rd C:\\', 'Get-ChildItem C:\\ -Recurse',
  ]));
});

describe('the mod', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  let check: (o: unknown) => unknown = () => undefined;
  activate({ registerHook: (h: { event: string; check: (host: never) => unknown }) => { expect(h.event).toBe('PreToolUse'); check = h.check({} as never) as typeof check; return () => {}; } } as never);

  it('only answers `block`, never a question, for either shell and in the folder the call names', () => {
    for (const tool of ['Bash', 'PowerShell']) {
      const v = check({ tool, cwd: dir, input: { command: 'git push --force origin main', background: true } }) as { block: string };
      expect(Object.keys(v)).toEqual(['block']);
      expect(v.block).toMatch(/^Blocked by Reins: .*user/);
    }
    fs.mkdirSync(path.join(dir, 'on-main', '.git'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'on-main', '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fs.mkdirSync(path.join(dir, 'copy'));
    fs.writeFileSync(path.join(dir, 'copy', '.git'), `gitdir: ${path.join(dir, 'on-main', '.git')}\n`);
    expect(check({ tool: 'Bash', cwd: dir, input: { command: 'git push -f', workdir: 'on-main' } })).toHaveProperty('block');
    expect(check({ tool: 'Bash', cwd: path.join(dir, 'copy'), input: { command: 'git push -f' } })).toHaveProperty('block');
    expect(check({ tool: 'Bash', cwd: dir, input: { command: 'rm -rf on-main/.git' } })).toBeUndefined(); // the temp folder
  });
  it('passes other tools and odd input', () => {
    for (const o of [{ tool: 'Write', input: { command: 'git push -f origin main' } }, { tool: 'Bash', input: undefined }, { tool: 'Bash', input: { command: 5 } }, { tool: 'Bash', input: { command: 'git status', workdir: 7 } }]) expect(check({ cwd: dir, ...o })).toBeUndefined();
  });
});
