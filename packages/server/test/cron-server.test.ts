// W32 S2: the scheduler in the server. The tick logic runs against a scripted host (exact clock, exact chat states); the chat-level cases
// run a real server with the fake engine and an injected clock and timer.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { connect } from '../src/cli-host.js';
import type { CliCtx } from '../src/cli-command.js';
import { makeEngineFrom, redactEnvNames, shellEnvFrom, startMods } from '../src/engines.js';
import { deliver } from '../src/mods/scheduler/deliver.js';
import { readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { createRunner, pruneOutput } from '../src/mods/scheduler/run.js';
import { Redactor, setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { shellToolName } from '../src/loop/tools.js';
import { openStore } from '../src/store.js';
import type { SchedulerHost } from '../src/scheduler-host.js';
import { startFakeProvider } from './fake-provider.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { FAKE_PROVIDER, repliesOf, until, type LoopTurn } from './helpers.js';
import { readSetting } from '../src/settings.js';
import { askedQuestion, cleanup, idleMachine, openQuestions, PROBE, request, tmpDir } from './http-helpers.js';

vi.mock('../src/mods/scheduler/deliver.js', () => ({ deliver: vi.fn(async () => undefined) }));
vi.setConfig({ testTimeout: 30_000 });
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.mocked(deliver).mockClear();
  for (const f of closers.splice(0).reverse()) await f();
  await cleanupAll();
  await cleanup();
});

const T0 = new Date(2026, 5, 10, 12, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const job = (cwd: string, o: Partial<Job> = {}): Job => ({ id: 'j1', name: 'probe', schedule: 'every 10m', prompt: 'hello', cwd, deliver: [], paused: false, by: 'user', nextAt: T0, runs: [], ...o });
const SHELL = { name: shellToolName(process.platform), input: { command: 'echo ran > ran.txt' } };

type Chat = ReturnType<SchedulerHost['chatState']>;
/** A host whose chats are whatever the test says: exact states, a clock the test moves. */
function scripted(dir: string) {
  const h = {
    t: T0, started: [] as Array<Record<string, unknown>>, stops: [] as string[], settings: {} as Record<string, unknown>,
    chats: new Map<string, Chat>(), throws: false, error: undefined as string | undefined,
  };
  const host: SchedulerHost = {
    dir, now: () => h.t, every: () => () => undefined, setting: (k) => h.settings[k],
    startChat: async (j) => {
      h.started.push(j);
      if (h.throws) throw new Error('boom');
      if (h.error) return { error: h.error };
      const id = `c${h.started.length}`;
      h.chats.set(id, { status: 'running' });
      return { sessionId: id };
    },
    chatState: (id) => h.chats.get(id),
    stop: (id) => { h.stops.push(id); },
    note: () => undefined,
  };
  const book = { read: () => readJobs(dir).jobs, write: (j: Job[]) => writeJobs(dir, j) };
  return { h, host, book, runner: createRunner(host, book), jobs: () => readJobs(dir).jobs };
}

describe('the scheduler mod', () => {
  it('ends a run within seconds of its chat going idle, not at the next 30 s tick', async () => {
    const { default: activate } = await import('../src/mods/scheduler/index.js');
    let factory: ((h: SchedulerHost) => { start(): void; stop(): void }) | undefined;
    activate({ registerTool: () => undefined, registerScheduler: (f: never) => { factory = f; } } as never);
    const x = scripted(tmpDir());
    const timers: Array<{ ms: number; fn: () => unknown }> = [];
    x.host.every = (ms, fn) => { timers.push({ ms, fn }); return () => undefined; };
    writeJobs(x.host.dir, [job(tmpDir())]);
    factory!(x.host).start();
    await x.runner.tick();
    x.h.chats.set('c1', { status: 'idle', costUsd: 0.01 });
    const quick = timers.filter((t) => t.ms <= 2000 && t.ms !== 5000);
    expect(quick.length).toBeGreaterThan(0);
    for (const t of quick) await t.fn();
    expect(x.jobs()[0]!.runs[0]).toMatchObject({ status: 'done' });
  });
});

describe('the tick, against a scripted host', () => {
  it('a second tick while the run goes gives skipped, and the next run starts only after it ended', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir())]);
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);
    expect(x.jobs()[0]!.runs.map((r) => r.status)).toEqual(['running', 'skipped']);
    expect(x.jobs()[0]!.runs[1]!.why).toContain('still going');
    x.h.chats.set('c1', { status: 'idle', costUsd: 0.02 });
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.jobs()[0]!.runs.map((r) => r.status)).toEqual(['done', 'skipped', 'running']);
    expect(x.jobs()[0]!.runs[0]!.costUsd).toBe(0.02);
  });

  it('every 1m, server off 4.5 min: exactly one run in the first 50 s after the start', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1m' })]);
    x.h.t = T0 + 4.5 * MIN;
    await x.runner.tick();
    x.h.chats.set('c1', { status: 'idle' });
    for (const s of [1, 5, 10, 20, 30, 40, 50]) { x.h.t = T0 + 4.5 * MIN + s * 1000; await x.runner.tick(); }
    expect(x.h.started).toHaveLength(1);
    expect(x.jobs()[0]!.runs.map((r) => r.status)).toEqual(['done']);
  });

  it('a third tick with the first run still going starts nothing: a skipped row does not hide a live run', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir())]);
    await x.runner.tick();
    x.h.t += 10 * MIN;
    await x.runner.tick();
    x.h.t += 10 * MIN;
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);
    expect(x.jobs()[0]!.runs.map((r) => [r.status, r.count])).toEqual([['running', undefined], ['skipped', 2]]);
    expect(await x.runner.runNow('j1')).toEqual({ error: 'The last run is still going.' });
    expect(x.h.started).toHaveLength(1);
  });

  it('writes the run row before the chat starts, so a crash during a fire never fires it twice', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir())]);
    let seen: Job | undefined;
    x.host.startChat = async () => { seen = x.jobs()[0]; return { sessionId: 'c1' }; };
    await x.runner.tick();
    expect(seen!.runs.map((r) => r.status)).toEqual(['running']);
    expect(seen!.nextAt).toBe(T0 + 10 * MIN);
  });

  it('a throw in startChat fails the run; a tick that is not due does not fire it again, one that is due fires the next', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir())]);
    x.h.throws = true;
    await x.runner.tick();
    await x.runner.tick();                   // not due
    expect(x.h.started).toHaveLength(1);
    x.h.t += 10 * MIN;                       // the next time is due now
    await x.runner.tick();
    expect(x.h.started).toHaveLength(2);
    expect(x.jobs()[0]!.runs).toMatchObject([{ status: 'failed', why: 'boom' }, { status: 'failed', why: 'boom' }]);
  });

  it('a chat cut by Reins stopping ends the run stopped with the words, not failed', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1d' })]);
    await x.runner.tick();
    x.h.chats.set('c1', { status: 'idle', cut: true });
    await x.runner.tick();
    expect(x.jobs()[0]!.runs[0]).toMatchObject({ status: 'stopped', why: 'Reins stopped before it ended.' });
  });

  it('a late fire is marked caughtUp on its run row', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir())]);
    x.h.t = T0 + 3 * HOUR;
    await x.runner.tick();
    expect(x.jobs()[0]!.runs[0]).toMatchObject({ status: 'running', caughtUp: true });
  });

  it('a usd or budget question stops the run with a stop card; a gate question makes it needs-you, told once', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1d' })]);
    await x.runner.tick();
    x.h.chats.set('c1', { status: 'waiting', question: { kind: 'usd', line: 'The $1 limit is reached.' } });
    await x.runner.tick();
    expect(x.h.stops).toEqual(['c1']);
    expect(x.jobs()[0]!.runs[0]).toMatchObject({ status: 'stopped' });
    expect(x.jobs()[0]!.runs[0]!.why).toContain('limit');

    const y = scripted(tmpDir());
    writeJobs(y.host.dir, [job(tmpDir(), { schedule: 'every 1d' })]);
    await y.runner.tick();
    y.h.chats.set('c1', { status: 'waiting', question: { kind: 'gate', line: 'Run the tests?' } });
    vi.mocked(deliver).mockClear();
    await y.runner.tick();
    await y.runner.tick();
    expect(y.h.stops).toEqual([]);
    expect(y.jobs()[0]!.runs[0]).toMatchObject({ status: 'needs-you', why: 'Run the tests?' });
    expect(vi.mocked(deliver).mock.calls.map((c) => c[1].status)).toEqual(['needs-you']);
  });

  it('cron.maxMinutes 0: a 2-hour run is not stopped; 30: it is, and time in needs-you does not count', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1d' })]);
    await x.runner.tick();
    x.h.t += 2 * HOUR;
    await x.runner.tick();
    expect(x.h.stops).toEqual([]);
    expect(x.jobs()[0]!.runs[0]!.status).toBe('running');

    const y = scripted(tmpDir());
    y.h.settings['cron.maxMinutes'] = 30;
    writeJobs(y.host.dir, [job(tmpDir(), { schedule: 'every 1d' })]);
    await y.runner.tick();
    y.h.t += 5 * MIN;
    await y.runner.tick();
    y.h.chats.set('c1', { status: 'waiting', question: { kind: 'gate', line: 'ok?' } });
    y.h.t += 40 * MIN;                       // 40 minutes waiting on the user
    await y.runner.tick();
    y.h.chats.set('c1', { status: 'running' });
    y.h.t += 5 * MIN;                        // 50 minutes since the start, 10 of them running
    await y.runner.tick();
    expect(y.h.stops).toEqual([]);
    expect(y.jobs()[0]!.runs[0]!.status).toBe('running');
    y.h.t += 25 * MIN;                       // 35 minutes running
    await y.runner.tick();
    expect(y.h.stops).toEqual(['c1']);
    expect(y.jobs()[0]!.runs[0]).toMatchObject({ status: 'stopped', why: 'ran over 30 minutes' });
  });

  it('cron.dayUsd 0: no skip; 1 reached: the next due one is skipped; the next local day it fires', async () => {
    const spent = { at: T0 - 5 * MIN, endedAt: T0 - 4 * MIN, status: 'done' as const, costUsd: 2 };
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1h', runs: [spent] })]);
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);

    const y = scripted(tmpDir());
    y.h.settings['cron.dayUsd'] = 1;
    writeJobs(y.host.dir, [job(tmpDir(), { schedule: 'every 1h', runs: [spent] })]);
    await y.runner.tick();
    expect(y.h.started).toHaveLength(0);
    expect(y.jobs()[0]!.runs.at(-1)).toMatchObject({ status: 'skipped' });
    expect(y.jobs()[0]!.runs.at(-1)!.why).toContain('$1');
    y.h.t += 24 * HOUR;
    await y.runner.tick();
    expect(y.h.started).toHaveLength(1);
  });

  it('cron.maxRunning waits the next tick, with no skipped row', async () => {
    const x = scripted(tmpDir());
    x.h.settings['cron.maxRunning'] = 1;
    const cwd = tmpDir();
    writeJobs(x.host.dir, [job(cwd, { id: 'a' }), job(cwd, { id: 'b' })]);
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);
    const b = x.jobs().find((j) => j.id === 'b')!;
    expect(b.runs).toEqual([]);
    expect(b.nextAt).toBe(T0);
    x.h.chats.set('c1', { status: 'idle' });
    await x.runner.tick();
    expect(x.h.started).toHaveLength(2);
  });

  it('a 3-hour clock jump on an hourly job gives one run', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1h' })]);
    x.h.t = T0 + 3 * HOUR;
    await x.runner.tick();
    await x.runner.tick();
    expect(x.h.started).toHaveLength(1);
    expect(x.jobs()[0]!.nextAt).toBeGreaterThan(x.h.t);
  });

  it('a run still going at start whose chat is idle or gone becomes failed with the words', () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { runs: [{ at: T0 - HOUR, status: 'running', sessionId: 'old' }, { at: T0 - 2 * HOUR, status: 'running', sessionId: 'gone' }] })]);
    x.h.chats.set('old', { status: 'idle' });
    x.runner.recover();
    expect(x.jobs()[0]!.runs.map((r) => [r.status, r.why])).toEqual([['failed', 'Reins closed during the run'], ['failed', 'Reins closed during the run']]);
  });

  it('a playbook job hands the playbook to startChat, not a prompt', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { prompt: undefined, playbook: 'nightly' })]);
    await x.runner.tick();
    expect(x.h.started[0]).toMatchObject({ playbook: 'nightly' });
    expect(x.h.started[0]).not.toHaveProperty('prompt');
  });

  it('a job whose folder was deleted fails with words and makes no chat', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(path.join(tmpDir(), 'gone'))]);
    await x.runner.tick();
    expect(x.h.started).toHaveLength(0);
    expect(x.jobs()[0]!.runs[0]).toMatchObject({ status: 'failed', why: 'The folder is gone.' });
  });

  it('each end, skip and miss is handed to deliver', async () => {
    const x = scripted(tmpDir());
    writeJobs(x.host.dir, [job(tmpDir(), { schedule: 'every 1h', catchUp: false })]);
    x.h.t = T0 + 5 * HOUR;                   // past the grace, no catch-up: a miss
    await x.runner.tick();
    x.h.t += HOUR;
    await x.runner.tick();                   // fires
    x.h.chats.set('c1', { status: 'idle' });
    await x.runner.tick();                   // ends
    expect(vi.mocked(deliver).mock.calls.map((c) => c[1].status)).toEqual(['missed', 'done']);
  });

  it('the sweep removes cron output older than 14 days and keeps a 13-day-old file', () => {
    const dir = tmpDir();
    const out = path.join(dir, 'cron', 'output', 'j1');
    fs.mkdirSync(out, { recursive: true });
    const old = path.join(out, 'old.md');
    const fresh = path.join(out, 'fresh.md');
    fs.writeFileSync(old, 'x');
    fs.writeFileSync(fresh, 'x');
    const now = Date.now();
    fs.utimesSync(old, new Date(now - 15 * 24 * HOUR), new Date(now - 15 * 24 * HOUR));
    fs.utimesSync(fresh, new Date(now - 13 * 24 * HOUR), new Date(now - 13 * 24 * HOUR));
    pruneOutput(dir, now);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });
});

describe('a damaged jobs file (W58 F1)', () => {
  const put = (dir: string, text: string) => { fs.mkdirSync(path.join(dir, 'cron'), { recursive: true }); fs.writeFileSync(path.join(dir, 'cron', 'jobs.json'), text); };
  const kept = (dir: string) => fs.readdirSync(path.join(dir, 'cron')).filter((n) => n.startsWith('jobs.json.bad-'));
  const logOf = (dir: string) => fs.readFileSync(path.join(dir, 'server.log'), 'utf8');

  it('the server starts and ticks with `[{}]` in it', async () => {
    const x = await boot([]);
    put(x.dir, '[{}]');
    await x.restart();
    await x.tick();
    expect(kept(x.dir)).toHaveLength(1);
    expect(x.jobs()).toEqual([]);
  });

  it('a bad job does not take the good ones with it', () => {
    const dir = tmpDir();
    const good = job(dir);
    const text = JSON.stringify([good, {}, null, { id: 'j2', schedule: 'every 1h', cwd: dir, runs: [null] }]);
    put(dir, text);
    expect(readJobs(dir).jobs).toEqual([good]);
    expect(kept(dir)).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, 'cron', kept(dir)[0]!), 'utf8')).toBe(text);
    expect(readJobs(dir).jobs).toEqual([good]);
    expect(kept(dir)).toHaveLength(1);
    expect(logOf(dir)).toContain('3 jobs in the jobs file could not be read');
  });

  it('a file that is not JSON is said as that, with none of its text', () => {
    const dir = tmpDir();
    put(dir, 'made-up-text-in-the-file');
    expect(readJobs(dir).jobs).toEqual([]);
    expect(logOf(dir)).toContain('it is not valid JSON');
    expect(logOf(dir)).not.toContain('made-up');
  });

  it('a read error leaves the file where it is', () => {
    const dir = tmpDir();
    // A folder where the file should be: it is there and reading it fails, on every platform.
    fs.mkdirSync(path.join(dir, 'cron', 'jobs.json'), { recursive: true });
    expect(() => readJobs(dir)).toThrow(/EISDIR/);
    expect(kept(dir)).toHaveLength(0);
    expect(fs.existsSync(path.join(dir, 'cron', 'jobs.json'))).toBe(true);
  });

  it('a watch or a recover that throws is said, not thrown', () => {
    const x = scripted(tmpDir());
    const runner = createRunner(x.host, { read: () => { throw new Error('disk is full'); }, write: () => undefined });
    expect(() => runner.watch()).not.toThrow();
    expect(() => runner.recover()).not.toThrow();
    expect(logOf(x.host.dir)).toContain('Jobs are not running: disk is full');
  });
});

/** A real server (real loop, fake Messages server) with the scheduler's clock and timer in the test's hands. */
async function boot(turns: LoopTurn[], o: { consent?: boolean } = {}) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const store = openStore(':memory:');
  const fake = await startFakeProvider();
  for (const t of turns) fake.push(...repliesOf(t));
  const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 };
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] }, defaultModel: 'fake-model', models: [{ id: 'fake-model', context: 200_000, maxOutput: 8_000, price }],
  }));
  setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
  if (o.consent !== false) store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
  store.putSetting('defaultProvider', FAKE_PROVIDER);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' };
  const mods = await startMods({ dir, env: {} });
  const clock = { t: T0, timers: [] as Array<{ ms: number; fn: () => unknown }> };
  const start = () => startServer({
    store, dir, mods, env, probe: async () => PROBE, makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => store.hasConsent(id, origin)), machine: idleMachine,
    schedulerClock: {
      now: () => clock.t,
      every: (ms, fn) => { const e = { ms, fn }; clock.timers.push(e); return () => { clock.timers = clock.timers.filter((x) => x !== e); }; },
    },
  });
  const w = { srv: await start() };
  closers.push(async () => { await w.srv.close(); await mods.dispose(); await fake.close(); store.close(); });
  return {
    store, dir, cwd, clock, get srv() { return w.srv; },
    // A restart: the server is closed and made again on the same store and home.
    restart: async () => { await w.srv.close(); w.srv = await start(); },
    tick: async () => { await clock.timers.find((x) => x.ms === 30_000)!.fn(); },
    jobs: () => readJobs(dir).jobs,
    chats: () => store.listSessions().filter((s) => s.title?.startsWith('Scheduled:')),
    idle: (id: string) => until(() => { const rows = store.readLog(id); return rows.some((r) => r.type === 'turn_ended') && (rows.at(-1)?.data as { status?: string } | undefined)?.status === 'idle'; }, 25_000),
  };
}

describe('scheduled chats in a real server', () => {
  it('a due prompt job makes a chat with the title and the prompt, no cap and no fence, and ends done with cost', async () => {
    const w = await boot([{ text: 'REINS: done' }]);
    writeJobs(w.dir, [job(w.cwd)]);
    await w.tick();
    const [chat] = w.chats();
    expect(chat!.title).toBe('Scheduled: probe');
    expect(JSON.stringify(w.store.readLog(chat!.id))).toContain('hello');
    expect(w.store.readLog(chat!.id).filter((r) => r.type === 'settings').map((r) => JSON.stringify(r.data)).join('')).not.toMatch(/capUsd|fence/);
    expect(w.jobs()[0]!.runs[0]).toMatchObject({ status: 'running', sessionId: chat!.id });
    await w.idle(chat!.id);
    await w.tick();
    const run = w.jobs()[0]!.runs[0]!;
    expect(run.status).toBe('done');
    expect(typeof run.costUsd).toBe('number');
    expect(w.jobs()[0]!.nextAt).toBe(T0 + 10 * MIN);
  });

  it('a job cap, or cron.capUsd when the job has none, sets the chat cap', async () => {
    const w = await boot([{ text: 'REINS: done' }, { text: 'REINS: done' }]);
    writeJobs(w.dir, [job(w.cwd, { capUsd: 0.5 })]);
    await w.tick();
    expect(w.store.readLog(w.chats()[0]!.id).some((r) => r.type === 'settings' && (r.data as { capUsd?: number }).capUsd === 0.5)).toBe(true);
    w.store.putSetting('cron.capUsd', 0.25);
    writeJobs(w.dir, [job(w.cwd, { id: 'j2', name: 'second' })]);
    await w.tick();
    const second = w.chats().find((c) => c.title === 'Scheduled: second')!;
    expect(w.store.readLog(second.id).some((r) => r.type === 'settings' && (r.data as { capUsd?: number }).capUsd === 0.25)).toBe(true);
  });

  it('auto-approve off: the first tool card makes the run needs-you; on: the same run is done with no card', async () => {
    const off = await boot([{ tools: [SHELL] }]);
    writeJobs(off.dir, [job(off.cwd)]);
    await off.tick();
    const id = off.chats()[0]!.id;
    await askedQuestion(off.store, id, 'tool');
    await off.tick();
    expect(off.jobs()[0]!.runs[0]).toMatchObject({ status: 'needs-you' });

    const on = await boot([{ tools: [SHELL] }]);
    on.store.putSetting('autoApprove', true);
    writeJobs(on.dir, [job(on.cwd)]);
    await on.tick();
    const id2 = on.chats()[0]!.id;
    await on.idle(id2);
    expect(openQuestions(on.store.readLog(id2))).toEqual([]);
    expect(fs.existsSync(path.join(on.cwd, 'ran.txt'))).toBe(true);   // the shell call ran: no fence
    await on.tick();
    expect(on.jobs()[0]!.runs[0]!.status).toBe('done');
  });

  describe('a job\'s own approval rule', () => {
    const say = (w: Awaited<ReturnType<typeof boot>>, id: string, text: string) => request(w.srv, 'POST', `/api/sessions/${id}/message`, { body: { text } });
    const chatAuto = (w: Awaited<ReturnType<typeof boot>>, id: string) => w.store.readLog(id).filter((r) => r.type === 'settings' && 'chatAuto' in (r.data as object)).map((r) => (r.data as { chatAuto: unknown }).chatAuto);

    it('true with the global setting off: its shell call runs with no card, a plain chat still asks, and nothing global or logged as autoApprove moves', async () => {
      const w = await boot([{ tools: [SHELL] }, { tools: [SHELL] }]);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: true })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      await w.idle(id);
      expect(openQuestions(w.store.readLog(id))).toEqual([]);
      expect(fs.existsSync(path.join(w.cwd, 'ran.txt'))).toBe(true);
      const plain = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: tmpDir() } })).json.id as string;
      expect((await say(w, plain, 'go')).status).toBe(200);
      await askedQuestion(w.store, plain, 'tool');
      expect(readSetting(w.store, 'autoApprove')).toBe(false);
      expect((await request(w.srv, 'GET', '/api/state')).json.autoApprove).toBe(false);
      expect(w.store.readLog(id).some((r) => r.data && typeof r.data === 'object' && 'autoApprove' in r.data)).toBe(false);
      expect(chatAuto(w, id)).toEqual([true]);
    });

    it('false with the global setting on: its shell call opens a card and the run becomes needs-you', async () => {
      const w = await boot([{ tools: [SHELL] }]);
      w.store.putSetting('autoApprove', true);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: false })]);
      await w.tick();
      await askedQuestion(w.store, w.chats()[0]!.id, 'tool');
      await w.tick();
      expect(w.jobs()[0]!.runs[0]).toMatchObject({ status: 'needs-you' });
    });

    it('false with the global setting on keeps asking after a person answers the first card (only an approve-all rule ends)', async () => {
      const w = await boot([{ tools: [SHELL, { ...SHELL, input: { command: 'echo two > two.txt' } }] }]);
      w.store.putSetting('autoApprove', true);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: false })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      const first = await askedQuestion(w.store, id, 'tool');
      expect((await request(w.srv, 'POST', `/api/sessions/${id}/answer`, { body: { questionId: first.id, answer: 'y' } })).status).toBe(200);
      await until(() => openQuestions(w.store.readLog(id)).some((q) => q.kind === 'tool' && q.id !== first.id), 20_000);
      expect(chatAuto(w, id)).toEqual([false]);
    });

    it('a person taking over (a message) ends the rule: the next tool call asks, also after a restart', async () => {
      const w = await boot([{ tools: [SHELL] }, { text: 'REINS: ok' }, { tools: [SHELL] }]);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: true })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      await w.idle(id);
      expect((await say(w, id, 'hi')).status).toBe(200);   // Watch, Take back control and a channel all send ordinary messages
      await until(() => w.store.readLog(id).filter((r) => r.type === 'turn_ended').length >= 2, 20_000);
      expect(chatAuto(w, id)).toEqual([true, null]);
      await w.restart();
      expect((await say(w, id, 'again')).status).toBe(200);
      await askedQuestion(w.store, id, 'tool');
    });

    it('the run ending ends the rule', async () => {
      const w = await boot([{ tools: [SHELL] }]);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: true })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      await w.idle(id);
      await w.tick();
      expect(w.jobs()[0]!.runs[0]!.status).toBe('done');
      expect(chatAuto(w, id)).toEqual([true, null]);
    });

    it('a restart ends the run it cut, so it ends the rule too (an open rule is read again by the session: cron-tool)', async () => {
      const w = await boot([{ tools: [SHELL] }]);
      writeJobs(w.dir, [job(w.cwd, { autoApprove: true })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      await w.idle(id);
      await w.restart();
      expect(chatAuto(w, id)).toEqual([true, null]);
      expect(openQuestions(w.store.readLog(id))).toEqual([]);
    });

    it('a chatAuto sent over HTTP to a plain chat changes nothing', async () => {
      const w = await boot([{ tools: [SHELL] }]);
      const plain = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: tmpDir() } })).json.id as string;
      await request(w.srv, 'POST', `/api/sessions/${plain}/settings`, { body: { chatAuto: true } });
      expect(chatAuto(w, plain)).toEqual([]);
      await say(w, plain, 'go');
      await askedQuestion(w.store, plain, 'tool');
    });

    it('a playbook job with true and the global setting off still asks to trust the commands, and trusts nothing', async () => {
      const w = await boot([{ text: 'REINS: done' }]);
      const trust = vi.spyOn(w.store, 'trust');
      const file = path.join(w.cwd, 'nightly.reins.md');
      fs.writeFileSync(file, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n');
      writeJobs(w.dir, [job(w.cwd, { prompt: undefined, playbook: file, autoApprove: true })]);
      await w.tick();
      const id = w.chats()[0]!.id;
      await askedQuestion(w.store, id, 'trust');
      await w.tick();
      expect(w.jobs()[0]!.runs[0]).toMatchObject({ status: 'needs-you' });
      expect(trust).not.toHaveBeenCalled();
    });

    it('a provider consent question is not answered by the job\'s rule either', async () => {
      const w = await boot([{ text: 'REINS: done' }], { consent: false });
      const grant = vi.spyOn(w.store, 'grantConsent');
      writeJobs(w.dir, [job(w.cwd, { autoApprove: true })]);
      await w.tick();
      await askedQuestion(w.store, w.chats()[0]!.id, 'trust');
      await w.tick();
      expect(w.jobs()[0]!.runs[0]).toMatchObject({ status: 'needs-you' });
      expect(grant).not.toHaveBeenCalled();
    });
  });

  it('a playbook job runs the file in a chat (runFile), by its path', async () => {
    const w = await boot([{ text: 'REINS: done' }]);
    w.store.putSetting('autoApprove', true);   // the playbook's trust question is answered, as for any run
    const file = path.join(w.cwd, 'nightly.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n');
    writeJobs(w.dir, [job(w.cwd, { prompt: undefined, playbook: file })]);
    await w.tick();
    const id = w.chats()[0]!.id;
    await until(() => w.store.readLog(id).some((r) => r.type === 'run_finished'), 20_000);
    expect(w.store.readLog(id).some((r) => r.type === 'run_started')).toBe(true);
  });

  it('a playbook id that no folder has fails the run with words', async () => {
    const w = await boot([]);
    writeJobs(w.dir, [job(w.cwd, { prompt: undefined, playbook: 'no-such-playbook' })]);
    await w.tick();
    expect(w.chats()).toHaveLength(0);
    expect(w.jobs()[0]!.runs[0]).toMatchObject({ status: 'failed' });
    expect(w.jobs()[0]!.runs[0]!.why).toContain('no-such-playbook');
  });

  it('closing the server stops the timers', async () => {
    const w = await boot([]);
    expect(w.clock.timers.map((t) => t.ms).sort((a, b) => a - b)).toEqual([1000, 5000, 30_000]);   // the 1 s watch, and the 5 s first tick until it runs
    await w.srv.close();
    expect(w.clock.timers).toEqual([]);
  });

  it('a due job fires in a server started the way connect starts one', async () => {
    const f = await fakeHome([{ text: 'REINS: done' }]);
    const env = { ...process.env, REINS_HOME: f.home, CLAUDE_CONFIG_DIR: path.join(f.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' };
    const mods = await startMods({ dir: f.dir, env });
    closers.push(() => mods.dispose());
    const redactor = new Redactor({ home: f.dir, env, keyEnvNames: () => redactEnvNames(mods) });
    const c: CliCtx = {
      pos: [], flags: {}, argv: [], home: f.home, dir: f.dir, mods, redactor, cwd: f.cwd,
      io: { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), env },
      out: () => undefined, err: () => undefined, usage: () => 1, children: shellEnvFrom(mods, env, redactor.has),
    };
    writeJobs(f.dir, [job(f.cwd, { schedule: 'every 1d', nextAt: Date.now() - 1000 })]);
    const host = await connect(c, { start: true, stepMs: 50 });
    if (host === 'none' || host === 'dead') throw new Error(`connect gave ${host}`);
    closers.push(() => host.close());
    await until(() => readJobs(f.dir).jobs[0]!.runs.length > 0, 15_000);   // the first tick is 5 s after start
    expect(readJobs(f.dir).jobs[0]!.runs[0]).toMatchObject({ status: 'running' });
  }, 40_000);
});
