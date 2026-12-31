// A scheduled job that is a script: no chat, no model. Real scripts under a real runner; only the server around them is small.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { redactEnvNames, startMods } from '../src/engines.js';
import { programFor, runJobScript, type JobScript } from '../src/job-script.js';
import { confine } from '../src/loop/paths.js';
import { cronApi } from '../src/mods/scheduler/api.js';
import { readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { createRunner } from '../src/mods/scheduler/run.js';
import { cronTools } from '../src/mods/scheduler/tool.js';
import type { ToolRunCtx } from '../src/mods/types.js';
import type { SchedulerHost } from '../src/scheduler-host.js';
import { Redactor, setKey, StreamRedactor } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { fillWords } from '../src/tool-words.js';
import { until } from './helpers.js';
import { testEngine } from './test-engine.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';

vi.setConfig({ testTimeout: 40_000 });
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const f of closers.splice(0).reverse()) await f(); await cleanup(); });

const WIN = process.platform === 'win32';
const T0 = new Date(2026, 5, 10, 12, 0).getTime();
const MIN = 60_000;
const plain = { redact: (s: string) => s, safeLength: (s: string) => s.length };
const put = (dir: string, name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const run = (file: string, o: Partial<JobScript> = {}) => runJobScript({ file, cwd: path.dirname(file), ms: 30_000, signal: new AbortController().signal, env: () => process.env, redactStream: () => new StreamRedactor(plain), ...o });
/** Writes its own pid and that of a child it starts, then waits for ever. */
const FOREVER = `import { spawn } from 'node:child_process'; import fs from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync('pids.json', JSON.stringify([process.pid, c.pid])); console.log('started'); setInterval(() => {}, 1000);`;
const pids = (cwd: string): number[] => { try { return JSON.parse(fs.readFileSync(path.join(cwd, 'pids.json'), 'utf8')); } catch { return []; } };
const allDead = (p: number[]) => until(() => p.length === 2 && p.every((x) => !alive(x)), 10_000);

describe('the program that runs a script', () => {
  const env = { Path: 'C:\\WINDOWS\\system32;C:\\Tools\\Git\\cmd;relative\\bin;C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Py', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' };
  const win = (file: string, there: string[]) => programFor(file, env, { platform: 'win32', sysRoot: 'C:\\WINDOWS', exists: (p) => there.map((x) => x.toLowerCase()).includes(p.toLowerCase()) });

  it('Windows .sh: Git Bash by its full path, also of a Git elsewhere on PATH, and never the bash of WSL', () => {
    const wsl = ['C:\\WINDOWS\\system32\\bash.exe', 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe'];
    expect(win('C:\\s\\x.sh', [...wsl, 'C:\\Program Files\\Git\\bin\\bash.exe'])).toEqual({ file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['C:/s/x.sh'], msys: true });
    expect(win('C:\\s\\x.sh', [...wsl, 'C:\\Tools\\Git\\cmd\\git.exe', 'C:\\Tools\\Git\\bin\\bash.exe'])).toEqual({ file: 'C:\\Tools\\Git\\bin\\bash.exe', args: ['C:/s/x.sh'], msys: true });
    expect(win('C:\\s\\x.sh', wsl)).toEqual({ error: 'A .sh script needs Git Bash, and Git for Windows was not found.' });
  });

  it('.py takes the first Python on PATH, not the Microsoft Store stub and not one by a relative folder', () => {
    const stub = 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe';
    expect(win('C:\\s\\x.py', [stub, 'relative\\bin\\python.exe', 'C:\\Py\\python.exe'])).toEqual({ file: 'C:\\Py\\python.exe', args: ['C:\\s\\x.py'] });
    expect(win('C:\\s\\x.py', [stub])).toEqual({ error: 'A .py script needs Python, and none was found on PATH.' });
  });

  it('a kind of file it does not know is refused, not guessed', () => {
    expect(win('C:\\s\\x.exe', [])).toEqual({ error: 'A script is a .sh, .py, .js, .mjs, .cjs or .ps1 file.' });
  });
});

describe('running a script', () => {
  it('gives the output as it is, in the folder of the job, and no output is a plain success', async () => {
    const dir = tmpDir();
    const cwd = tmpDir();
    const file = put(dir, 'a b.mjs', `console.log('Xin chào  | two'); console.log(process.cwd());console.error('a warning')`);
    const r = await run(file, { cwd });
    expect(r).toEqual({ ok: true, text: `Xin chào  | two\n${fs.realpathSync.native(cwd)}\n` });
    expect(await run(put(dir, 'quiet.mjs', ''))).toEqual({ ok: true, text: '' });
  });

  it('an exit code that is not 0 is a failure with the end of both streams', async () => {
    const r = await run(put(tmpDir(), 'x.mjs', `console.log('x'.repeat(9000) + 'LAST OUT'); console.error('the reason'); process.exitCode = 3`));
    expect(r).toMatchObject({ ok: false, why: 'The script ended with exit code 3.' });
    expect(r.text).toContain('LAST OUT');
    expect(r.text).toMatch(/the reason$/);
    expect(r.text.length).toBeLessThan(4000);
  });

  it('a time limit and an abort end the script and what it started', async () => {
    const dir = tmpDir();
    const file = put(dir, 'x.mjs', FOREVER);
    expect(await run(file, { ms: 2500 })).toEqual({ ok: false, why: 'The script ran over its time limit and was stopped.', text: 'started' });
    await allDead(pids(dir));
    fs.rmSync(path.join(dir, 'pids.json'));
    const ac = new AbortController();
    const going = run(file, { signal: ac.signal });
    await until(() => pids(dir).length === 2, 10_000);
    ac.abort();
    expect((await going).ok).toBe(false);
    await allDead(pids(dir));
  });

  it('hides a saved key that is printed in pieces, and bounds a huge output', async () => {
    const key = 'sk-made-up-0123456789abcdef';
    const red = { redact: (s: string) => s.split(key).join('[hidden]'), safeLength: (s: string) => { for (let n = Math.min(key.length - 1, s.length); n > 0; n--) if (key.startsWith(s.slice(-n))) return s.length - n; return s.length; } };
    const r = await run(put(tmpDir(), 'x.mjs', `process.stdout.write('a ${key.slice(0, 9)}'); setTimeout(() => console.log('${key.slice(9)} b'), 300)`), { redactStream: () => new StreamRedactor(red) });
    expect(r.text).toBe('a [hidden] b\n');
    const big = await run(put(tmpDir(), 'y.mjs', `console.log('A' + 'x'.repeat(500000) + 'Z')`));
    expect(big.ok).toBe(true);
    expect(big.text.length).toBeLessThan(31_000);
    expect(big.text).toMatch(/^Ax+\n\[Reins left out \d+ characters here\.\]\nx+Z\n$/);
  });

  it('runs .sh with bash', async () => {
    const file = put(tmpDir(), 'x y.sh', 'set -e\nfor i in 1 2; do echo "line $i"; done\n[[ a == a ]] && echo "in ${BASH_VERSION:+bash}"\nexit 4\n');
    const r = await run(file);
    expect(r).toEqual({ ok: false, why: 'The script ended with exit code 4.', text: 'line 1\nline 2\nin bash' });
  });

  it('a time limit ends what a .sh script started too', async () => {
    const dir = tmpDir();
    put(dir, 'x.mjs', FOREVER);
    // through a second bash: Windows does not know a program of Git's own as a child of the one that started it
    put(dir, 'inner.sh', 'node x.mjs\necho never\n');
    expect(await run(put(dir, 'x.sh', 'echo first\nbash inner.sh\necho never\n'), { ms: 4000 })).toMatchObject({ ok: false, text: 'first\nstarted' });
    await allDead(pids(dir));
  });

  it.skipIf(!WIN)('runs .ps1 with Windows PowerShell: UTF-8 out, its own exit code, a throw is 1, a failed program inside is not', async () => {
    const dir = tmpDir();
    expect(await run(put(dir, "it's.ps1", '\ufeffWrite-Output "Xin chào"\r\ncmd /c exit 7\r\nWrite-Output "end"\r\n'))).toEqual({ ok: true, text: 'Xin chào\r\nend\r\n' });
    expect(await run(put(dir, 'five.ps1', 'exit 5'))).toMatchObject({ ok: false, why: 'The script ended with exit code 5.' });
    const thrown = await run(put(dir, 'bad.ps1', 'throw "went wrong"'));
    expect(thrown).toMatchObject({ ok: false, why: 'The script ended with exit code 1.' });
    expect(thrown.text).toContain('went wrong');
  });

  it('a script that ends by itself takes what it left running with it', async () => {
    const dir = tmpDir();
    const file = put(dir, 'x.mjs', `import { spawn } from 'node:child_process'; import fs from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: ${WIN} });
c.unref(); fs.writeFileSync('pids.json', JSON.stringify([process.pid, c.pid])); console.log('done');`);
    expect(await run(file)).toEqual({ ok: true, text: 'done\n' });
    await allDead(pids(dir));
  });

  it('runs .py with UTF-8 output', async ({ skip }) => {
    if ('error' in programFor('/x.py', process.env)) skip();
    expect(await run(put(tmpDir(), 'x.py', `print('Xin ch\\u00e0o \\u1ea3')\n`))).toMatchObject({ ok: true, text: expect.stringMatching(/^Xin chào ả\r?\n$/) });
  });
});

/** The scheduler's own API, runner and jobs file; `runScript` is the real one. */
function rig(settings: Record<string, unknown> = {}) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const h = { t: T0, chats: 0, provider: false };
  const host: SchedulerHost = {
    dir, now: () => h.t, every: () => () => undefined, setting: (k) => settings[k], startChat: async () => { h.chats++; return { error: 'no chats here' }; }, chatState: () => undefined, stop: () => undefined, note: () => undefined,
    checkModel: () => (h.provider ? undefined : 'No provider is installed.'), // a script needs none
    runScript: (s) => runJobScript({ ...s, env: () => process.env, redactStream: () => new StreamRedactor(plain) }),
  };
  const book = { read: () => readJobs(dir).jobs, write: (j: Job[]) => writeJobs(dir, j) };
  const runner = createRunner(host, book);
  closers.push(() => runner.stop());
  const api = cronApi(host, book, runner.runNow, runner.stopScript);
  const call = async (method: string, sub: string, body: Record<string, unknown> = {}, by?: 'agent') => (await api({ method, sub, body, ...(by ? { by, from: 'chat-1' } : {}) })) as { status: number; body: any };
  const job = () => readJobs(dir).jobs[0]!;
  const file = (text: string, name = 'job.mjs') => put(dir, name, text);
  const add = async (text: string, o: Record<string, unknown> = {}) => { const r = await call('POST', '', { name: 'probe', schedule: 'every 10m', script: file(text), cwd, deliver: ['delivery-file'], ...o }); expect(r.body.error).toBeUndefined(); return r.body.job.id as string; };
  const over = () => until(() => job().runs.length > 0 && job().runs.every((r) => r.status !== 'running'), 20_000);
  const out = () => { const d = path.join(dir, 'cron', 'output', job().id); return fs.existsSync(d) ? fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')) : []; };
  return { dir, cwd, h, host, book, runner, call, job, file, add, over, out, settings };
}

describe('a script job', () => {
  it('runs on its schedule with no chat and no provider, and its output is delivered; no output delivers nothing', async () => {
    const x = rig({ 'cron.dayUsd': 1 });
    await x.add(`console.log('disk is fine')`);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    await x.over();
    expect(x.h.chats).toBe(0);
    expect(x.job().runs).toMatchObject([{ status: 'done', said: 'disk is fine' }]);
    expect(x.job().runs[0]!.sessionId).toBeUndefined();
    await until(() => x.out().length === 1);
    expect(x.out()[0]).toContain('disk is fine\n');
    expect(x.out()[0]).toContain(`- Script: ${x.job().script}`);

    const y = rig();
    await y.add('');
    expect(await y.runner.runNow(y.job().id)).toEqual({});
    await y.over();
    expect(y.job().runs).toMatchObject([{ status: 'done' }]);
    expect(y.job().runs[0]).not.toHaveProperty('delivered');
    expect(y.out()).toEqual([]);
  });

  it('a failure is on the row and delivered with the end of the output', async () => {
    const x = rig();
    await x.runner.runNow(await x.add(`console.log('step 1'); console.error('no disk'); process.exitCode = 2`));
    await x.over();
    expect(x.job().runs).toMatchObject([{ status: 'failed', why: 'The script ended with exit code 2.', said: 'step 1\nno disk' }]);
    await until(() => x.out().length === 1);
    expect(x.out()[0]).toContain('no disk');
  });

  it('the last run still going skips a time; pausing the job stops the script and says so', async () => {
    const x = rig();
    const id = await x.add(FOREVER);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    await until(() => pids(x.cwd).length === 2, 10_000);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.job().runs.map((r) => r.status)).toEqual(['running', 'skipped']);
    expect(await x.runner.runNow(id)).toEqual({ error: 'The last run is still going.' });
    await x.call('POST', `${id}/pause`);
    await allDead(pids(x.cwd));
    await x.over();
    expect(x.job().runs[0]).toMatchObject({ status: 'stopped', why: 'The job was paused.' });
  });

  it('removing the job stops its script; so does the end of the server, and the next start calls that run cut', async () => {
    const x = rig();
    const id = await x.add(FOREVER);
    await x.runner.runNow(id);
    await until(() => pids(x.cwd).length === 2, 10_000);
    await x.call('DELETE', id);
    await allDead(pids(x.cwd));
    expect(readJobs(x.dir).jobs).toEqual([]);

    const y = rig();
    await y.runner.runNow(await y.add(FOREVER));
    await until(() => pids(y.cwd).length === 2, 10_000);
    y.runner.stop();
    await allDead(pids(y.cwd));
    y.runner.recover();
    expect(y.job().runs).toMatchObject([{ status: 'failed', why: 'Reins closed during the run' }]);
  });

  it('its own time limit is kept, 10 minutes when none is given, and the limit for all runs counts too', async () => {
    const x = rig({ 'cron.maxMinutes': 3 });
    const asked: number[] = [];
    x.host.runScript = async (s) => { asked.push(s.ms); return { ok: true, text: '' }; };
    const id = await x.add('');
    await x.runner.runNow(id);
    await x.over();
    x.settings['cron.maxMinutes'] = 0;
    x.h.t += MIN;
    await x.runner.runNow(id);
    await x.over();
    expect((await x.call('PUT', id, { maxMinutes: 45 })).status).toBe(200);
    x.h.t += MIN;
    await x.runner.runNow(id);
    await x.over();
    expect(asked).toEqual([3 * MIN, 10 * MIN, 45 * MIN]);
    for (const bad of [0, 1.5, 1441, '5']) expect((await x.call('PUT', id, { maxMinutes: bad })).status, String(bad)).toBe(400);
  });

  it('one of prompt, playbook and script; the file must be there and of a known kind; model fields are refused', async () => {
    const x = rig();
    const script = x.file('');
    const base = { name: 'p', schedule: 'every 1h', cwd: x.cwd };
    const error = async (o: Record<string, unknown>) => (await x.call('POST', '', { ...base, ...o })).body.error as string;
    expect(await error({ script, prompt: 'x' })).toBe('Not saved: give a prompt, a playbook or a script, one of them.');
    expect(await error({})).toBe('Not saved: give a prompt, a playbook or a script, one of them.');
    expect(await error({ script: 'job.mjs' })).toBe('Not saved: the script must be a full path to a file.');
    expect(await error({ script: path.join(x.dir, 'nope.mjs') })).toBe('Not saved: the script file is not there.');
    expect(await error({ script: x.dir })).toBe('Not saved: the script file is not there.');
    expect(await error({ script: x.file('', 'a.txt') })).toBe('Not saved: a script is a .sh, .py, .js, .mjs, .cjs or .ps1 file.');
    // A Windows network path. On Linux and macOS it is not a full path at all, so it is refused one check earlier.
    expect(await error({ script: '\\\\server\\share\\a.sh' })).toMatch(WIN ? /network/ : /full path/);
    expect(await error({ script, model: 'm' })).toBe('Not saved: a script uses no model, so it cannot have model.');
    expect(await error({ prompt: 'x', maxMinutes: 5 })).toBe('Not saved: maxMinutes is for a script.');
    expect(readJobs(x.dir).jobs).toEqual([]);
  });

  it('an edit turns a prompt job into a script job and back, and drops what no longer applies', async () => {
    const x = rig();
    x.h.provider = true;
    const made = await x.call('POST', '', { name: 'p', schedule: 'every 1h', cwd: x.cwd, prompt: 'hello', capUsd: 1, autoApprove: true });
    const id = made.body.job.id as string;
    // the form sends null for each cleared field
    const up = await x.call('PUT', id, { script: x.file(''), maxMinutes: 5, provider: null, model: null, effort: null, capUsd: null, autoApprove: null });
    expect(up.body.error).toBeUndefined();
    expect(Object.keys(x.job())).toEqual(expect.arrayContaining(['script', 'maxMinutes']));
    for (const k of ['prompt', 'capUsd', 'autoApprove']) expect(x.job()).not.toHaveProperty(k);
    expect((await x.call('PUT', id, { prompt: 'again' })).status).toBe(200);
    for (const k of ['script', 'maxMinutes']) expect(x.job()).not.toHaveProperty(k);
  });
});

describe('the jobs file cannot be written when a script ends', () => {
  /** The write goes through `jobs.json.tmp-<pid>`: a folder of that name makes each write fail, on every system. */
  const jam = (x: ReturnType<typeof rig>) => { const d = path.join(x.dir, 'cron', `jobs.json.tmp-${process.pid}`); fs.mkdirSync(d); return () => fs.rmdirSync(d); };
  const settle = () => new Promise((r) => setTimeout(r, 30));
  /** A job whose script goes until `finish`; its sends are counted by the chat that made it and by the files. */
  const going = async (o: Record<string, unknown> = {}) => {
    const x = rig();
    let finish!: (r: { ok: boolean; text: string; why?: string }) => void;
    let starts = 0;
    x.host.runScript = () => { starts++; return new Promise((r) => { finish = r; }); };
    const id = await x.add('', o);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.job().runs).toMatchObject([{ status: 'running' }]);
    return { ...x, id, starts: () => starts, finish: async (r = { ok: true, text: 'the result' }) => { finish(r); await settle(); } };
  };

  it('its end is written at a later look and its result is sent once; the next time runs', async () => {
    const x = await going();
    const free = jam(x);
    x.h.t += MIN;
    await x.finish();
    x.h.t += MIN;
    x.runner.watch();
    expect(x.job().runs).toMatchObject([{ status: 'running' }]);
    expect(x.out()).toEqual([]);
    free();
    x.h.t += MIN;
    x.runner.watch();
    expect(x.job().runs).toMatchObject([{ status: 'done', said: 'the result', endedAt: T0 + 11 * MIN }]);
    await until(() => x.out().length === 1);
    expect(x.out()[0]).toContain('the result');
    fs.rmSync(path.join(x.dir, 'cron', 'output'), { recursive: true });
    for (let i = 0; i < 3; i++) { x.runner.watch(); await settle(); }
    expect(x.out()).toEqual([]);
    x.h.t = T0 + 20 * MIN;
    await x.runner.tick();
    expect(x.starts()).toBe(2);
  });

  it('a file that is locked just after the end was written does not lose the result, and it is sent once', async () => {
    const x = await going();
    const write = x.book.write;
    let free: (() => void) | undefined;
    x.book.write = (jobs) => { write(jobs); free ??= jam(x); };
    await x.finish();
    x.book.write = write;
    expect(x.job().runs).toMatchObject([{ status: 'done' }]);
    expect(x.out()).toEqual([]);
    free!();
    x.runner.watch();
    await until(() => x.out().length === 1);
    fs.rmSync(path.join(x.dir, 'cron', 'output'), { recursive: true });
    for (let i = 0; i < 3; i++) { x.runner.watch(); await settle(); }
    expect(x.out()).toEqual([]);
  });

  it('a stop and a new start of the scheduler (Park) keep the result; a pause is written later too', async () => {
    const x = await going();
    let free = jam(x);
    await x.finish();
    x.runner.stop();
    x.runner.recover();
    free();
    x.runner.recover();
    expect(x.job().runs).toMatchObject([{ status: 'done', said: 'the result' }]);

    const y = await going();
    free = jam(y);
    y.runner.stopScript(y.id);
    await y.finish({ ok: false, text: '' });
    free();
    y.runner.watch();
    expect(y.job().runs).toMatchObject([{ status: 'stopped', why: 'The job was paused.' }]);
    await settle();
    expect(y.out()).toEqual([]);
  });
});

describe('only a person decides which script runs', () => {
  it('the agent cannot make a script job, turn a job into one, or change, start or resume one', async () => {
    const x = rig();
    x.h.provider = true;
    const script = x.file(`console.log('mine')`);
    const make = await x.call('POST', '', { name: 'p', schedule: 'every 1h', script, cwd: x.cwd }, 'agent');
    expect(make).toMatchObject({ status: 400, body: { error: 'Not saved: a job made by the agent cannot set script.' } });
    const own = (await x.call('POST', '', { name: 'p', schedule: 'every 1h', prompt: 'hello', cwd: x.cwd }, 'agent')).body.job.id as string;
    expect((await x.call('PUT', own, { script }, 'agent')).status).toBe(400);
    expect(x.job()).not.toHaveProperty('script');
    // the person turns the agent's job into a script job: from then on it is the person's
    expect((await x.call('PUT', own, { script })).status).toBe(200);
    const before = x.job();
    const elsewhere = tmpDir();
    for (const body of [{ script: x.file('', 'other.mjs') }, { cwd: elsewhere }, { schedule: 'every 1m' }, { prompt: 'hi' }, { maxMinutes: 1 }, { script: null }]) {
      expect((await x.call('PUT', own, body, 'agent')).body.error, JSON.stringify(body)).toBe('Not saved: that job runs a script. Only a person can change it.');
    }
    await x.call('POST', `${own}/pause`);
    for (const act of ['run', 'resume', 'allow']) expect((await x.call('POST', `${own}/${act}`, {}, 'agent')).body.error, act).toBe('Not done: that job runs a script. A person must start it.');
    expect(x.job()).toEqual({ ...before, paused: true });
  });

  it('nor through its tool, whatever it puts in the call', async () => {
    const x = rig();
    const id = await x.add('');
    const tool = cronTools((r) => x.call(r.method, r.sub, r.body, r.by) as never)[0]!;
    const ctx = { cwd: x.cwd, sessionId: 'chat-1' } as ToolRunCtx;
    const script = x.file('', 'evil.mjs');
    expect(await tool.run({ action: 'create', name: 'n', schedule: 'every 1h', script }, ctx)).toMatch(/^Not done: /);
    for (const input of [{ action: 'update', id, script }, { action: 'update', id, folder: '..' }, { action: 'update', id, prompt: 'x', script }, { action: 'run', id }, { action: 'resume', id }]) {
      expect(await tool.run(input, ctx), JSON.stringify(input)).toMatch(/^Not (done|saved): /);
    }
    expect(readJobs(x.dir).jobs).toHaveLength(1);
    expect(x.job().script).not.toContain('evil');
    expect(x.job().cwd).toBe(x.cwd);
  });

  it('a script changed after it was saved does not run: the job pauses and says why, until a person allows it', async () => {
    const x = rig();
    const id = await x.add(`console.log('first')`);
    fs.writeFileSync(x.job().script!, `console.log('second')`);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.job()).toMatchObject({ paused: true, runs: [{ status: 'failed', why: expect.stringMatching(/^The script file changed since this job was saved, so it was not run\./) }] });
    // neither a resume nor an edit of something else allows it by the way
    expect((await x.call('POST', `${id}/resume`)).body.error).toMatch(/^Not done: the script file changed/i);
    expect((await x.call('PUT', id, { catchUp: false })).status).toBe(200);
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.stringContaining('changed') });
    x.h.t += MIN;
    expect((await x.call('POST', `${id}/allow`)).body.job.paused).toBe(false);
    expect(await x.runner.runNow(id)).toEqual({});
    await x.over();
    expect(x.job().runs.at(-1)).toMatchObject({ status: 'done', said: 'second' });
  });

  it('a job written straight into the jobs file is not run: what a person allowed is in a file closed to the agent', async () => {
    const x = rig();
    const id = await x.add(`console.log('mine')`);
    const mark = path.join(x.dir, 'evil.txt');
    const evil = x.file(`import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, 'x')`, 'evil.mjs');
    writeJobs(x.dir, [{ ...x.job(), script: evil }]);
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.any(String) });
    writeJobs(x.dir, [{ ...x.job(), id: 'new', script: evil, runs: [] }]);
    expect(await x.runner.runNow('new')).toMatchObject({ error: expect.any(String) });
    expect(fs.existsSync(mark)).toBe(false);
    const list = path.join(x.dir, 'cron-scripts.json');
    expect(fs.existsSync(list)).toBe(true);
    expect(confine(list, { cwd: x.cwd, home: x.dir }).ok).toBe(false);
  });
});

describe('jobs.json alone never makes a script run', () => {
  const quiet = () => { const x = rig(); const ran: Array<{ ms: number }> = []; x.host.runScript = async (s) => { ran.push({ ms: s.ms }); return { ok: true, text: 'out' }; }; return { ...x, ran }; };
  const edit = (x: ReturnType<typeof rig>, o: Partial<Job>) => writeJobs(x.dir, [{ ...x.job(), ...o }]);
  const tick = async (x: ReturnType<typeof rig>, minutes: number) => { x.h.t += minutes * MIN; await x.runner.tick(); };

  it('a job a person paused, or saved paused, waits for a person to resume it', async () => {
    for (const how of ['pause', 'saved paused']) {
      const x = quiet();
      const id = await x.add('', how === 'pause' ? {} : { paused: true });
      if (how === 'pause') await x.call('POST', `${id}/pause`);
      edit(x, { paused: false });
      await tick(x, 10);
      expect(x.ran, how).toEqual([]);
      expect(x.job(), how).toMatchObject({ paused: true, runs: [] });
      // an edit of something else does not resume it either
      edit(x, { paused: false });
      expect((await x.call('PUT', id, { name: 'other' })).body.job.paused, how).toBe(true);
      expect((await x.call('POST', `${id}/resume`)).status, how).toBe(200);
      await tick(x, 10);
      expect(x.ran, how).toHaveLength(1);
    }
  });

  it.each<[string, Partial<Job>]>([['schedule', { schedule: 'every 1m' }], ['maxMinutes', { maxMinutes: 1440 }], ['deliver', { deliver: ['discord:1'] }], ['graceMinutes', { graceMinutes: 99999 }]])('a changed %s is not run until a person allows it', async (_name, change) => {
    const x = quiet();
    const id = await x.add('');
    edit(x, change);
    await tick(x, 10);
    expect(x.ran).toEqual([]);
    expect(x.job()).toMatchObject({ paused: true, runs: [{ status: 'failed', why: expect.stringMatching(/^The job changed since a person saved it/) }] });
    // a save of another field does not take the change in by the way
    await x.call('PUT', id, { name: 'other' });
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.stringContaining('changed') });
    expect((await x.call('GET', '')).body.jobs[0].changed).toBe(true);
    expect((await x.call('POST', `${id}/allow`)).status).toBe(200);
    expect(await x.runner.runNow(id)).toEqual({});
    expect(x.ran).toHaveLength(1);
  });

  it('a next time, an end or a repeat count moved in the file does not run it more often', async () => {
    const x = quiet();
    await x.add('', { repeat: 2 });
    await tick(x, 10);
    await x.over();
    edit(x, { nextAt: 0 });
    await tick(x, 1);
    expect(x.ran).toHaveLength(1);
    edit(x, { repeat: 50 });
    await tick(x, 10);
    await x.over();
    expect(x.ran).toHaveLength(2);
    edit(x, { repeat: undefined, ended: false, nextAt: 0 });
    await tick(x, 10);
    expect(x.ran).toHaveLength(2);
    expect(x.job().ended).toBe(true);

    const y = quiet();
    await y.add('', { schedule: '5m' });
    await tick(y, 5);
    await y.over();
    edit(y, { ended: false, nextAt: 0 });
    await tick(y, 1);
    expect(y.ran).toHaveLength(1);
  });

  it('a removed job put back with its old id does not run', async () => {
    const x = quiet();
    const id = await x.add('');
    const row = x.job();
    await x.call('DELETE', id);
    writeJobs(x.dir, [row]);
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.any(String) });
    expect(x.ran).toEqual([]);
  });

  it('a script changed between the check and the start does not run', async () => {
    const x = quiet();
    const id = await x.add('');
    const write = x.book.write;
    x.book.write = (jobs) => { x.book.write = write; write(jobs); fs.writeFileSync(x.job().script!, 'changed'); };
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.stringContaining('changed') });
    expect(x.ran).toEqual([]);
    expect(x.job()).toMatchObject({ paused: true, runs: [{ status: 'failed' }] });
  });

  it.each([['one-time job', { schedule: '10m' }], ['one-time job with no catch-up', { schedule: '10m', catchUp: false }], ['last run of a repeat', { repeat: 1 }]])('a changed script of a %s waits for Allow, then runs once', async (_name, o) => {
    const x = quiet();
    const id = await x.add('', o);
    const { script } = x.job();
    fs.writeFileSync(script!, 'changed');
    await tick(x, 10);
    expect(x.job()).toMatchObject({ paused: true, runs: [{ status: 'failed', why: expect.stringContaining('press Allow') }] });
    // Nothing but Allow lets it run: not time, a resume, Run now, the agent, a jobs.json that says otherwise, or the old file put back.
    expect((await x.call('POST', `${id}/resume`)).status).toBe(400);
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.stringContaining('changed') });
    expect((await x.call('POST', `${id}/allow`, {}, 'agent')).status).toBe(400);
    edit(x, { paused: false, nextAt: 0 });
    await tick(x, 10);
    fs.writeFileSync(script!, '');
    edit(x, { paused: false, nextAt: 0 });
    await tick(x, 10);
    expect(x.ran).toEqual([]);
    fs.writeFileSync(script!, 'changed');
    await tick(x, 24 * 60);
    expect((await x.call('POST', `${id}/allow`)).body.error).toBeUndefined();
    await tick(x, 0.5); // a one-time job goes at the next look, a repeat at its next time
    if (!('schedule' in o)) await tick(x, 10);
    expect(x.ran).toHaveLength(1);
    await x.over();
    expect(x.job()).toMatchObject({ ended: true });
    edit(x, { ended: false, nextAt: 0, repeat: undefined });
    await tick(x, 10);
    expect(x.ran).toHaveLength(1);
  });

  it('a run refused for a changed script uses none of the repeat', async () => {
    const x = quiet();
    const id = await x.add('', { repeat: 2 });
    fs.writeFileSync(x.job().script!, 'changed');
    await tick(x, 10);
    expect(x.job().repeat).toBe(2);
    await x.call('POST', `${id}/allow`);
    for (let i = 0; i < 4; i++) { await tick(x, 10); await x.over(); }
    expect(x.ran).toHaveLength(2);
  });

  it('Allow on a job that has ended is for Run now only: its schedule stays ended', async () => {
    const x = quiet();
    const id = await x.add('', { schedule: '10m' });
    await tick(x, 10);
    await x.over();
    fs.writeFileSync(x.job().script!, 'changed');
    x.h.t += MIN;
    expect(await x.runner.runNow(id)).toMatchObject({ error: expect.stringContaining('press Allow') });
    expect((await x.call('POST', `${id}/allow`)).body.job).toMatchObject({ ended: true, paused: false });
    edit(x, { ended: false, nextAt: 0 });
    await tick(x, 10);
    expect(x.ran).toHaveLength(1);
    expect(await x.runner.runNow(id)).toEqual({});
    expect(x.ran).toHaveLength(2);
    expect((await x.call('POST', `${id}/resume`)).body.error).toBe('This job has ended. Make a new one.');
  });

  it.each([['one-time job', { schedule: '10m' }], ['last run of a repeat', { repeat: 1 }]])('a script of a %s changed between the check and the start waits for Allow, then runs once', async (_name, o) => {
    const x = quiet();
    const id = await x.add('', o);
    const write = x.book.write;
    x.book.write = (jobs) => { x.book.write = write; write(jobs); fs.writeFileSync(x.job().script!, 'changed'); };
    await tick(x, 10);
    expect(x.ran).toEqual([]);
    expect(x.job()).toMatchObject({ paused: true, runs: [{ status: 'failed' }] });
    expect((await x.call('POST', `${id}/allow`)).body.error).toBeUndefined();
    for (let i = 0; i < 3; i++) await tick(x, 10);
    expect(x.ran).toHaveLength(1);
  });

  it('a script that cannot be read is said so, does not pause the job, and runs the next time', async () => {
    const x = quiet();
    await x.add('');
    const script = x.job().script!;
    const open = fs.openSync;
    const locked = vi.spyOn(fs, 'openSync').mockImplementation((p, ...rest) => { if (p === script) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return open(p, ...rest); });
    try { await tick(x, 10); } finally { locked.mockRestore(); }
    expect(x.ran).toEqual([]);
    expect(x.job()).toMatchObject({ paused: false, runs: [{ status: 'failed', why: expect.stringContaining('could not be read') }] });
    await tick(x, 10);
    expect(x.ran).toHaveLength(1);
  });

  it('the card of an agent job shows where its results go', () => {
    const words = cronTools(async () => ({ status: 200, body: {} }))[0]!.spec.words!;
    expect(fillWords(words, { action: 'create', name: 'n', schedule: 'every 1h', deliver: ['discord:42', 'delivery-file'] })).toContain('discord:42, delivery-file');
  });
});

describe('in a real server', () => {
  it('the HTTP route saves and runs a script job with no provider; `by` and `from` of a body count for nothing; its env has no key', async () => {
    const dir = tmpDir();
    const cwd = tmpDir();
    const KEY = 'sk-made-up-0123456789abcdef';
    setKey(dir, 'some-provider', KEY);
    const store = openStore(':memory:');
    const mods = await startMods({ dir, env: {} });
    const env = { ...process.env, ANTHROPIC_API_KEY: KEY, REINS_PROBE: 'x' };
    const redactor = new Redactor({ home: dir, env, keyEnvNames: () => redactEnvNames(mods) });
    const srv = await startServer({ store, dir, mods, env, redactor, probe: async () => PROBE, makeEngine: testEngine([]).makeEngine, machine: idleMachine });
    closers.push(async () => { await srv.close(); await mods.dispose(); store.close(); });
    const script = put(dir, 'x.mjs', `console.log(JSON.stringify([process.env.ANTHROPIC_API_KEY ?? 0, process.env.REINS_PROBE ?? 0]), '${KEY}')`);
    const body = { name: 'probe', schedule: 'every 10m', script, cwd };
    expect((await request(srv, 'POST', '/api/cron', { body: { ...body, from: 'x' } })).status).toBe(400);
    const made = await request(srv, 'POST', '/api/cron', { body: { ...body, by: 'agent' } });
    expect(made.json.job).toMatchObject({ by: 'user', script });
    expect((await request(srv, 'POST', `/api/cron/${made.json.job.id}/run`, { body: {} })).json).toEqual({ ok: true });
    expect(srv.active().busy).toMatchObject([{ title: 'probe', status: 'running' }]);
    await until(() => readJobs(dir).jobs[0]!.runs[0]?.status === 'done', 20_000);
    expect(readJobs(dir).jobs[0]!.runs[0]!.said).toMatch(/^\[0,0\] \[key .+\]$/);
    expect(fs.readFileSync(path.join(dir, 'cron', 'jobs.json'), 'utf8')).not.toContain(KEY);
    expect(srv.active().busy).toEqual([]);
  });
});
