// Git Bash as the Windows shell (setting `shell.windows`): how it is found, how the command reaches it, how every guard reads the command, and how
// its processes are ended. The runs are real; they need Windows with Git for Windows in a usual place, else they say SKIPPED.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkTool, globMatcher, isValidGlob, msysPath, relPath, type Policy } from '@reins/core';
import { fenceAnswer, gitSafe, shellOk } from '../src/approve-fence.js';
import { createBackground } from '../src/background.js';
import { matches } from '../src/hooks.js';
import { NO_GIT_BASH_WORDS, chooseShell, findGitBash, namesHome, runShell, type ShellCtx } from '../src/loop/shell.js';
import { writeTargets } from '../src/loop/shell-guard.js';
import { offered, shellToolName, toolSpecs } from '../src/loop/tools.js';
import { checkRules, type Rule } from '../src/mods/rules/rules.js';
import { stopsReins } from '../src/proc.js';
import { alive, until } from './helpers.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { loopTmp, rig, toolResults } from './loop-harness.js';

const win = process.platform === 'win32';
const bash = win ? findGitBash() : undefined;
const real = it.skipIf(!bash);

const dirs: string[] = [];
const tmp = () => { const d = loopTmp('git-bash-'); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } });

const ctxOf = (cwd: string, extra: Partial<ShellCtx> = {}): ShellCtx => ({
  cwd, env: () => ({ ...process.env, NODE: process.execPath }), redactStream: () => ({ push: (s) => s, end: () => '' }), platform: process.platform, gitBash: true,
  signal: new AbortController().signal, redact: (t) => t, redactAll: (t) => t, ...extra,
});
const run = (command: string, extra: Partial<ShellCtx> = {}) => runShell({ command }, ctxOf(tmp(), extra));

describe('which bash', () => {
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
  const PLACES = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe', 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'];
  it('the three places of Git for Windows, in order, by absolute path', () => {
    const asked: string[] = [];
    expect(findGitBash((p) => { asked.push(p); return false; }, env)).toBeUndefined();
    expect(asked).toEqual(PLACES);
    for (const p of PLACES) expect(findGitBash((x) => x === p, env)).toBe(p);
  });
  it('never the WSL bash, never a bare or relative name', () => {
    const asked: string[] = [];
    findGitBash((p) => { asked.push(p); return false; }, { ...env, ProgramFiles: '', LOCALAPPDATA: 'local', SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows\\System32' });
    expect(asked).toEqual([PLACES[1]]);
  });
  it('the computer tools still get PowerShell', () => {
    expect(chooseShell('win32', () => true, 'D:\\Win')?.file).toMatch(/powershell\.exe$/);
  });
  it('the agent is offered Bash in place of PowerShell, on Windows only and only when asked', () => {
    expect(shellToolName('win32')).toBe('PowerShell');
    expect(shellToolName('win32', true)).toBe('Bash');
    expect(shellToolName('linux', true)).toBe('Bash');
    const names = offered('win32', true).map((t) => t.name);
    expect(names).toContain('Bash');
    expect(names).not.toContain('PowerShell');
    expect(toolSpecs('win32', true).find((t) => t.name === 'Bash')!.description).toContain('Git Bash');
    expect(toolSpecs('linux').find((t) => t.name === 'Bash')!.description).not.toContain('Git Bash');
  });
  it('not installed: the words say so, and nothing is run in its place', async () => {
    const out = await run('echo hi', { platform: 'win32', exists: (p) => p.endsWith('powershell.exe') });
    expect(out).toEqual({ text: NO_GIT_BASH_WORDS, isError: true });
    expect(NO_GIT_BASH_WORDS).toMatch(/Git Bash/);
  });
});

describe('a command in Git Bash (real)', () => {
  real.each<[string, string, string]>([
    ['&& and quotes', 'echo hi && echo "a \\"q\\" \'b\'"', 'hi\na "q" \'b\'\nexit 0'],
    ['exit 3', 'exit 3', 'exit 3'],
    ['the last command fails', 'echo a; false', 'a\nexit 1'],
    ['a heredoc', 'cat <<EOF\nx $((1+1)) "y" \\\\ z\nEOF', 'x 2 "y" \\ z\nexit 0'],
    ['a quoted heredoc', "cat <<'EOF'\n$HOME `id` \\n\nEOF\n", '$HOME `id` \\n\nexit 0'],
    ['export', 'export A=1\nsh -c \'echo $A\'', '1\nexit 0'],
    ['a loop', 'for i in 1 2; do echo "n$i"; done', 'n1\nn2\nexit 0'],
    ['2>/dev/null', 'ls /nope 2>/dev/null || echo none', 'none\nexit 0'],
    ['stdin is empty, not the script', 'cat; echo after', 'after\nexit 0'],
    ['the first $? is 0', 'echo $?', '0\nexit 0'],
    ['a text that starts with a dash', '-x || echo no', '/usr/bin/bash: line 1: -x: command not found\nno\nexit 0'],
  ])('%s', async (_n, command, text) => {
    expect((await run(command)).text).toBe(text);
  }, 60_000);
  real('a syntax error is not a success', async () => {
    const out = await run('if (');
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/syntax error[\s\S]*exit [12]$/);
  }, 60_000);
  real('Vietnamese text goes in and out whole, with and without a LANG', async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE: process.execPath };
    delete env.LANG; delete env.LC_ALL; delete env.LC_CTYPE;
    for (const e of [env, { ...env, LANG: 'en_US.UTF-8' }]) {
      const out = await run('A="Tiếng Việt ế 😀"; echo "$A"; "$NODE" -e "console.log(process.argv[1])" "$A"; echo "Đường" > đ.txt; cat đ.txt; echo "${A:0:4}"', { env: () => e });
      expect(out.text).toBe('Tiếng Việt ế 😀\nTiếng Việt ế 😀\nĐường\nTiến\nexit 0');
    }
  }, 60_000);
  real('a command over 40,000 characters', async () => {
    expect((await run(`echo ${'x'.repeat(45_000)} | wc -c`)).text).toBe('45001\nexit 0');
  }, 60_000);
  real('a NUL would cut the command short, so nothing is run', async () => {
    const out = await run('echo a\0; echo b');
    expect(out.isError).toBe(true);
    expect(out.text).not.toMatch(/^a/m);
  }, 60_000);
});

describe('the engine uses the setting', () => {
  real('a call to Bash runs in Git Bash; PowerShell is no tool; a change of the setting waits for the next open', async () => {
    const settings = { maxCallsPerTurn: 0, windowsShell: 'bash' as 'bash' | 'powershell' };
    const r = await rig('anthropic-messages', { host: { settings, shellEnv: () => ({ ...process.env }) } });
    try {
      const s = await r.open({ cwd: tmp(), policy: () => ({ mode: 'write', guards: [], allowShell: true }) });
      settings.windowsShell = 'powershell';
      const call = (id: string, name: string, command: string) => ({ id, name, args: JSON.stringify({ command }) });
      r.push({ toolCalls: [call('a', 'Bash', 'echo one && echo $BASH_VERSION'), call('b', 'PowerShell', 'echo x')] }, { text: 'done' });
      await s.turn('go');
      const names = (r.fake.requests[0]!.body as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(names).toContain('Bash');
      expect(names).not.toContain('PowerShell');
      const outs = toolResults(r.fake.requests[1]!.body).map((x) => x.content);
      expect(outs[0]).toMatch(/^one\n\d+\.\d+/);
      expect(outs[1]).toMatch(/no tool PowerShell/);
    } finally { await r.cleanup(); }
  }, 60_000);
});

describe('the setting, from Settings to a chat (server)', () => {
  afterEach(async () => { await cleanup(); });
  real('a new chat gets Bash; a word off the list is refused; the page is told that Git Bash is here', async () => {
    const w = await bootLoop([{ tools: [{ name: 'Bash', input: { command: 'export A=hi && echo "$A there"' } }], text: 'done' }]);
    w.store.putSetting('autoApprove', true);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'shell.windows', value: 'zsh' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'shell.windows', value: 'bash' } })).status).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json).toMatchObject({ 'shell.windows': 'bash', gitBash: true });
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1, 40_000);
    expect(JSON.stringify(w.fake.requests.at(-1))).toContain('hi there');
  }, 60_000);
});

describe('a chat keeps the shell it first opened with', () => {
  afterEach(async () => { await cleanup(); });
  type World = Awaited<ReturnType<typeof bootLoop>>;
  const shellsIn = (req: unknown) => (req as { body: { tools?: Array<{ name: string }> } }).body.tools?.map((t) => t.name).filter((n) => n === 'Bash' || n === 'PowerShell') ?? [];
  const put = (w: World, value: string) => w.api('PUT', '/api/restore/settings', { body: { key: 'shell.windows', value } });
  const turn = async (w: World, id: string, n: number) => {
    await w.say(id, `go ${n}`);
    await w.settled(id, n, 30_000);
    return shellsIn(w.fake.requests.at(-1));
  };
  const restart = async (w: World) => { await w.srv.close(); return bootLoop([{ text: 'ok' }, { text: 'ok' }], { store: w.store, dir: w.dir, provider: w.fake }); };

  it.skipIf(!win)('a reopen, a chat from before and a branch keep it; a new chat takes the setting', async () => {
    let w = await bootLoop([{ text: 'ok' }, { text: 'ok' }]);
    const id = await w.session();
    const old = await w.session();
    expect(await turn(w, id, 1)).toEqual(['PowerShell']);
    await turn(w, old, 1);
    w.store.setShell?.(old, null);   // as a chat saved before the shell was stored
    await put(w, 'bash');
    w = await restart(w);
    expect(await turn(w, id, 2)).toEqual(['PowerShell']);
    expect(await turn(w, old, 2)).toEqual(['PowerShell']);
    const seq = w.rows(id, 'message')[0]!.seq;
    const branch = (await w.post(id, 'branch', { seq })).json.id as string;
    w.fake.push({ text: 'ok' });
    expect(await turn(w, branch, 1)).toEqual(['PowerShell']);
    w.fake.push({ text: 'ok' });
    expect(await turn(w, await w.session(), 1)).toEqual(['Bash']);
  }, 90_000);

  it.skipIf(!win)('a subagent has its chat\'s shell', async () => {
    const tasks = [{ name: 'look', prompt: 'Look around.' }, { name: 'more', prompt: 'Look again.' }];
    const w = await bootLoop([{ text: 'ok' }]);
    w.store.putSetting('autoApprove', true);
    await put(w, 'bash');
    const id = await w.session();
    await turn(w, id, 1);
    await put(w, 'powershell');
    const before = w.fake.requests.length;
    w.fake.push({ toolCalls: [{ id: 'toolu_h', name: 'reins_helpers', args: JSON.stringify({ tasks }) }] }, { text: 'ok' }, { text: 'ok' }, { text: 'ok' }, { text: 'ok' }, { text: 'ok' });
    await w.say(id, 'go 2');
    const helper = () => w.fake.requests.slice(before).find((r) => JSON.stringify((r.body as { messages: unknown[] }).messages[0]).includes('Look around.'));
    await until(() => !!helper(), 30_000);
    expect(shellsIn(helper())).toEqual(['Bash']);
    await w.settled(id, 2, 30_000);
  }, 90_000);
});

describe('the file tools read a Git Bash path', () => {
  const posix = (p: string) => `/${p[0]!.toLowerCase()}${p.slice(2).replace(/\\/g, '/')}`;
  const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
  const results = async (windowsShell: 'bash' | 'powershell', calls: (cwd: string, home: string) => Array<ReturnType<typeof call>>) => {
    const r = await rig('anthropic-messages', { host: { settings: { maxCallsPerTurn: 0, windowsShell } } });
    try {
      const cwd = tmp();
      fs.writeFileSync(path.join(cwd, 'a.ts'), 'const found = 1;\n');
      fs.writeFileSync(path.join(r.host.home, 'card-key'), 'closed');
      const s = await r.open({ cwd, policy: () => ({ mode: 'write', guards: ['migrations/**'], allowShell: true, inside: true }) });
      r.push({ toolCalls: calls(cwd, r.host.home) }, { text: 'done' });
      await s.turn('go');
      return toolResults(r.fake.requests[1]!.body).map((x) => String(x.content));
    } finally { await r.cleanup(); }
  };

  it.skipIf(!win)('Read, Write, Grep and Glob, with the guards on the same path', async () => {
    const out = await results('bash', (cwd, home) => [
      call('a', 'Read', { file_path: `${posix(cwd)}/a.ts` }),
      call('b', 'Grep', { pattern: 'found', path: posix(cwd) }),
      call('c', 'Glob', { pattern: '*.ts', path: posix(cwd) }),
      call('d', 'Write', { file_path: `${posix(cwd)}/new.txt`, content: 'x' }),
      call('e', 'Write', { file_path: `/.${posix(cwd)}/migrations/a.sql`, content: 'x' }),
      call('f', 'Read', { file_path: `${posix(home)}/card-key` }),
    ]);
    expect(out[0]).toContain('const found = 1;');
    expect(out[1]).toContain('a.ts');
    expect(out[2]).toContain('a.ts');
    expect(out[3]).not.toMatch(/Blocked|failed/);
    expect(out[4]).toMatch(/guarded/);
    expect(out[5]).not.toContain('closed\n');
    expect(out[5]).toMatch(/Blocked|closed to/);
  }, 60_000);

  it.skipIf(!win)('a PowerShell chat reads it as before', async () => {
    const out = await results('powershell', (cwd) => [call('a', 'Read', { file_path: `${posix(cwd)}/a.ts` })]);
    expect(out[0]).not.toContain('const found = 1;');
  }, 60_000);
});

describe('the closed files of the Reins home, as bash spells them', () => {
  const at = { home: 'C:\\Users\\x\\.reins', platform: 'win32' as const, gitBash: true };
  it.each(['cat /c/Users/x/.reins/card-key', 'cat /cygdrive/c/Users/x/.reins/card-key', 'cat $HOME/.reins/card-key', 'cat ~/.reins/card-key', 'cat "C:\\Users\\x\\.reins\\card-key"', 'cat ~/.re\\ins/card-key', 'cat ~/.reins/secr\\ets.json', 'cat ~/.rei\\\nns/card-key', 'cd /c/Users/x/.reins && cat card-key'])('%j is refused', (c) => {
    expect(namesHome(c, at)).toBe(true);
  });
  it('a home of another name is known by its bash paths', () => {
    for (const p of ['/c/My Data/rh', '/C/my data/RH', '/cygdrive/c/My Data/rh', '/proc/cygdrive/c/My Data/rh', 'c:/My Data/rh']) expect(namesHome(`cat "${p}/card-key"`, { ...at, home: 'C:\\My Data\\rh' }), p).toBe(true);
    expect(namesHome('cat /c/My\\ Data/rh/card-key', { ...at, home: 'C:\\My Data\\rh' })).toBe(true);
    expect(namesHome('cat /c/My/card-key.txt', { ...at, home: 'C:\\My Data\\rh' })).toBe(false);
  });
});

describe('the guards of a step read bash paths', () => {
  const cwd = 'C:\\proj';
  const guarded: Policy = { mode: 'write', guards: ['migrations/**'], allowShell: true };
  const fenced: Policy = { mode: 'write', guards: [], allowShell: true, inside: true };
  it.each(['rm /c/proj/migrations/a.sql', 'rm /cygdrive/c/proj/migrations/a.sql', 'x --out=/c/proj/migrations/a.sql', 'rm migra\\tions/a.sql', 'rm "/C/Proj/migrations/a.sql"'])('%j touches a guarded file', (command) => {
    expect(checkTool(guarded, 'Bash', { command }, cwd)).toMatch(/guarded/);
  });
  it('outside the folder, and not', () => {
    for (const command of ['rm /c/other/a', 'rm .\\./other/a', 'cat --f=/d/x/y', 'cat "/c/other dir/a"']) expect(checkTool(fenced, 'Bash', { command }, cwd), command).toMatch(/outside/);
    for (const command of ['cat /c/proj/a.txt', 'tasklist //v', 'ls src/a']) expect(checkTool(fenced, 'Bash', { command }, cwd), command).toBeNull();
  });
  it.each(['rm ///c/proj/migrations/a.sql', 'rm /./c/proj/migrations/a.sql', 'rm /x/../c/proj/migrations/a.sql'])('%j is normalised first', (command) => {
    expect(checkTool(guarded, 'Bash', { command }, cwd)).toMatch(/guarded/);
  });
  it('two leading slashes stay a UNC path; a `..` out of the drive is followed', () => {
    expect(msysPath('//c/proj/a')).toBe('//c/proj/a');
    expect(msysPath('/c')).toBe('/c');
    expect(msysPath('/c/proj/..')).toBe('c:/');
    expect(msysPath('/c/../tmp/a')).toBe('/tmp/a');
  });
  it('a root folder of one part is outside; a flag is not', () => {
    for (const command of ['cd /tmp && rm -rf x', 'cd /c && rm -rf x', 'pushd "/d"; rm x', 'cd / && ls', 'rm -rf /tmp', 'ls /usr/', 'bash -c "cd /tmp && rm x"']) {
      for (const tool of ['Bash', 'PowerShell']) expect(checkTool(fenced, tool, { command }, cwd), command).toMatch(/outside/);
    }
    for (const command of ['cmd /c dir', 'cmd //c dir', 'cmd /c "cd /d C:\\proj"', 'cd /d C:\\proj', 'cd /c/proj && ls', 'taskkill /IM a.exe /F', 'git commit -m "clean /tmp now"']) expect(checkTool(fenced, 'Bash', { command }, cwd), command).toBeNull();
  });
  it('a workdir and Linux folders are read as before', () => {
    expect(checkTool({ ...fenced }, 'Bash', { command: 'cat /c/proj/a' }, '/c/proj')).toBeNull();
    expect(checkTool({ ...fenced }, 'PowerShell', { command: 'cat /c/proj/a' }, cwd)).toMatch(/outside/);
  });
  it.skipIf(!win)('the keep guard finds the file', () => {
    expect(writeTargets('cd /c/proj && rm /c/proj/big.bin sub\\x', 'C:\\else', undefined, true)).toEqual(expect.arrayContaining(['c:\\proj\\big.bin', 'c:\\proj\\subx', 'c:\\proj\\sub\\x']));
  });
});

describe('the fence reads the command as the shell of the tool', () => {
  it.skipIf(!win)('Bash on Windows is bash, PowerShell is PowerShell', () => {
    const cwd = tmp();
    const home = path.join(cwd, 'home');
    const say = (tool: string, command: string) => fenceAnswer({ tool, input: { command } }, cwd, home);
    const cat = 'git commit -m "$(cat <<\'EOF\'\nFix `d`\n\nmore\nEOF\n)"';
    expect(say('Bash', cat)).toBe('y');
    expect(say('PowerShell', cat)).toBeUndefined();
    const curly = 'git commit -m "a” ; ni p.txt ; echo “b"';
    expect(say('Bash', curly)).toBe('y');
    expect(say('PowerShell', curly)).toBeUndefined();
    // A backslash is a separator for one and nothing for the other.
    expect(say('PowerShell', 'npx eslint src\\a.ts')).toBe('y');
    expect(say('Bash', 'npx eslint src\\a.ts')).toBeUndefined();
    expect(say('Bash', 'npx eslint src/a.ts')).toBe('y');
    const posix = `/${cwd[0]!.toLowerCase()}${cwd.slice(2).replace(/\\/g, '/')}`;
    expect(say('Bash', `cd ${posix} && npm test`)).toBe('y');
    expect(say('Bash', 'cd /c/ && npm test')).toBeUndefined();
    expect(say('Bash', `npx eslint ${posix}/x/../a.ts`)).toBeUndefined();
    expect(say('PowerShell', `cd ${posix} && npm test`)).toBeUndefined();
    expect(gitSafe('git commit -m x\\; git stash', cwd, home, 'sh')).toBe(false);
    expect(shellOk('cat x', cwd, home, undefined, 'sh')).toBe(false);
  });
});

describe('what names the shell', () => {
  const h = { relPath, globMatcher, isValidGlob };
  it.skipIf(!win)('a rule or a hook for PowerShell holds for Git Bash too', () => {
    const rule: Rule = { id: 'a', words: 'no push', on: true, do: 'block', check: { tool: 'PowerShell', command: 'git push' } };
    expect(checkRules([rule], { tool: 'Bash', input: { command: 'git push' }, cwd: 'C:\\p' }, h)).toEqual({ block: 'Blocked by rule: no push' });
    expect(matches({ event: 'PreToolUse', label: 'x', matcher: 'PowerShell' }, 'PreToolUse', 'Bash')).toBe(true);
    expect(matches({ event: 'PreToolUse', label: 'x', matcher: 'Write' }, 'PreToolUse', 'Bash')).toBe(false);
  });
  it('taskkill and cmd as Git Bash writes them cannot end Reins', () => {
    const me = { pid: 4321, exec: 'C:\\x\\node.exe' };
    for (const c of ['taskkill //PID 4321 //F', 'taskkill //F //IM node.exe', 'cmd //c "taskkill /im node.exe /f"']) expect(stopsReins(c, me), c).toBeDefined();
    expect(stopsReins('taskkill //PID 99 //F', me)).toBeUndefined();
  });
});

describe('ending a Git Bash command ends all of it (real)', () => {
  // A program that bash starts is no child of that bash for Windows, so `taskkill /T` alone leaves it: each command below holds one. TOKEN is in the
  // command line of every process that must end (`sleep 3000.123`); the command itself reaches bash through stdin, so no other process shows it.
  const node = (body = '') => `"$NODE" -e "${body}setTimeout(()=>{},1e8)//TOKEN"`;
  const KINDS: Array<[string, string, number]> = [
    ['a pipe', 'sleep TOKEN | cat', 1],
    ['a node child', node(), 1],
    ['a node child in a pipe', `${node()} | cat`, 1],
    ['a program in the background', 'sleep TOKEN & sleep TOKEN', 2],
    ['a script that runs a program', "bash -c 'sleep TOKEN; :' | cat", 2],
    ['bash under node', node("require('child_process').spawn(process.env.B,['-c','sleep TOKEN; :'],{stdio:'ignore'});").replace(/^/, 'export B="$(cygpath -w /usr/bin/bash.exe)"; '), 3],
    ['a program with a cleared environment', 'env -i /usr/bin/sleep TOKEN & sleep TOKEN', 2],
    ['nohup and disown', 'nohup sleep TOKEN >/dev/null 2>&1 & disown; sleep TOKEN', 2],
  ];
  const kind = (i: number) => { const token = `3000.${String(Math.random()).slice(2, 12)}`; return { token, command: KINDS[i]![1].replaceAll('TOKEN', token), n: KINDS[i]![2] }; };
  const pidsOf = async (token: string, n: number) => {
    const read = () => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${token}*' } | ForEach-Object { $_.ProcessId }`], { windowsHide: true }).toString().split(/\s+/).map(Number).filter((p) => p > 0);
    let got: number[] = [];
    await until(() => (got = read()).length >= n, 20_000);
    return got;
  };
  const gone = async (pids: number[]) => {
    try { await until(() => !pids.some(alive), 6_000); } catch {
      const left = pids.filter(alive);
      for (const p of left) try { process.kill(p); } catch { /* gone now */ }
      throw new Error(`${left.length} of ${pids.length} processes were left running`);
    }
  };

  real.each(KINDS.map(([name], i) => [name, i] as const))('Stop: %s', async (_name, i) => {
    const { command, token, n } = kind(i);
    const ac = new AbortController();
    const p = runShell({ command }, ctxOf(tmp(), { signal: ac.signal }));
    const pids = await pidsOf(token, n);
    ac.abort();
    expect((await p).text).toBe('Interrupted.');
    await gone(pids);
  }, 60_000);

  real('the time limit', async () => {
    const { command, token, n } = kind(0);
    const p = runShell({ command, timeout: 6 }, ctxOf(tmp()));
    const pids = await pidsOf(token, n);
    expect((await p).text).toMatch(/timed out after 6 s/);
    await gone(pids);
  }, 60_000);

  real('moved to the background, then stopped', async () => {
    const cwd = tmp();
    const bg = createBackground({ log: () => {} }).forChat('c1');
    const { command, token, n } = kind(3);
    const out = await runShell({ command, background: true }, ctxOf(cwd, { background: bg, outDir: path.join(cwd, 'out') }));
    const id = /as (b\d+)/.exec(out.text)![1]!;
    const pids = await pidsOf(token, n);
    bg.stop(id, 'person');
    await gone(pids);
  }, 60_000);

  real('a hard kill of the server', async () => {
    const cwd = tmp();
    const { command, token, n } = kind(0);
    const script = path.join(cwd, 'server.mjs');
    const entry = path.join(cwd, 'entry.ts');
    fs.writeFileSync(entry, `export { runShell } from ${JSON.stringify(path.resolve(import.meta.dirname, '../src/loop/shell.ts').replace(/\\/g, '/'))};\n`);
    const { build } = await import('esbuild');
    await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: path.join(cwd, 'shell.mjs'), packages: 'external', logLevel: 'silent' });
    fs.writeFileSync(script, `import { runShell } from './shell.mjs';\nvoid runShell({ command: ${JSON.stringify(command)} }, { cwd: ${JSON.stringify(cwd)}, env: () => process.env, redactStream: () => ({ push: (s) => s, end: () => '' }), platform: 'win32', gitBash: true, signal: new AbortController().signal, redact: (t) => t, redactAll: (t) => t });\n`);
    const server = spawn(process.execPath, [script], { stdio: 'ignore', windowsHide: true, cwd });
    const pids = await pidsOf(token, n);
    server.kill('SIGKILL');
    await gone(pids);
  }, 60_000);
});
