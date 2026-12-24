// W32 S5: deliveries (spec D5). A real loader for the bundled data rows and the toy code delivery; a fake host for the chat and the notes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadMods } from '../src/mods/loader.js';
import type { Mods } from '../src/mods/types.js';
import type { SchedulerHost } from '../src/scheduler-host.js';
import { deliver } from '../src/mods/scheduler/deliver.js';
import { readJobs, writeJobs, type Job, type Run } from '../src/mods/scheduler/jobs.js';
import { usePack } from './pack-helper.js';
import { tempHome } from './mods-harness.js';

usePack();

const SRC = path.join(import.meta.dirname, '..', 'src', 'mods');
const FIX = path.join(import.meta.dirname, 'fixtures', 'mods');
type Toy = { job: { id: string }; run: { status: string; text: string }; target?: string };
const calls = (): Toy[] => ((globalThis as { __toyDeliveries?: Toy[] }).__toyDeliveries ??= []);

let h: ReturnType<typeof tempHome>;
let dir: string;
let mods: Mods;
let notes: Array<[string, string]>;
let chat: { status: 'idle'; text?: string; costUsd?: number; question?: { kind: string; line: string } };
const host = (): SchedulerHost => ({
  dir, now: () => 0, every: () => () => undefined, setting: () => undefined, stop: () => undefined,
  startChat: async () => ({ error: 'no' }),
  chatState: () => chat as unknown as ReturnType<SchedulerHost['chatState']>,
  note: (id, text) => { notes.push([id, text]); },
});
const AT = new Date(2026, 11, 7, 9, 30, 5).getTime();
const job = (deliver: string[], runs: Run[]): Job => ({ id: 'j1', name: 'probe', schedule: 'every 1h', prompt: 'p', cwd: '/w', deliver, paused: false, by: 'user', nextAt: 0, runs });
const save = (j: Job) => writeJobs(dir, [j]);
const row = (j: Job, i = j.runs.length - 1): Run => readJobs(dir).jobs[0]!.runs[i]!;

beforeEach(async () => {
  h = tempHome();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-deliver-'));
  const bundled = path.join(h.home, 'bundled');
  fs.mkdirSync(bundled);
  fs.cpSync(path.join(SRC, 'delivery-app'), path.join(bundled, 'delivery-app'), { recursive: true });
  fs.cpSync(path.join(SRC, 'delivery-file'), path.join(bundled, 'delivery-file'), { recursive: true });
  fs.cpSync(path.join(FIX, 'toy-delivery'), path.join(bundled, 'toy-delivery'), { recursive: true });
  mods = await loadMods({ bundledDir: bundled, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
  notes = [];
  chat = { status: 'idle', text: 'Found 3 md files.', costUsd: 0.02 };
  calls().length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  h.cleanup();
  fs.rmSync(dir, { recursive: true, force: true });
});

const done: Run = { at: AT, endedAt: AT + 4000, sessionId: 's1', status: 'done', costUsd: 0.02 };
const outFiles = () => (fs.existsSync(path.join(dir, 'cron', 'output', 'j1')) ? fs.readdirSync(path.join(dir, 'cron', 'output', 'j1')) : []);

describe('deliveries', () => {
  it('a failed job writes a red row in the chat that made it, once for a streak, and not in the run\'s own chat', async () => {
    const watched: Array<[string, string]> = [];
    const h2 = { ...host(), watch: (id: string, text: string) => { watched.push([id, text]); } };
    const bad = (at: number, o: Partial<Run> = {}): Run => ({ at, sessionId: 's1', status: 'failed', why: 'The folder is gone.\nmore', ...o });
    const first = { ...job([], [bad(AT)]), from: 'maker' };
    save(first);
    await deliver(first, bad(AT), h2, { mods });
    const second = { ...first, runs: [bad(AT), bad(AT + 1)] };
    save(second);
    await deliver(second, bad(AT + 1), h2, { mods });
    expect(watched).toEqual([['maker', 'The scheduled job "probe" failed: The folder is gone.']]);
    for (const status of ['stopped', 'skipped', 'missed'] as const) {
      const j = { ...first, runs: [bad(AT, { status })] };
      save(j);
      watched.length = 0;
      await deliver(j, bad(AT, { status, why: status === 'missed' ? undefined : 'w' }), h2, { mods });
      expect(watched).toEqual([['maker', `The scheduled job "probe" failed: ${status === 'missed' ? 'its time passed while Reins was off' : 'w'}.`]]);
    }
    watched.length = 0;
    const own = { ...first, from: 's1' };
    save(own);
    await deliver(own, bad(AT), h2, { mods });
    await deliver({ ...first, runs: [done] }, done, h2, { mods });
    expect(watched).toEqual([]);
  });

  it('the bundled rows load', () => {
    expect(mods.mods.filter((m) => m.kind === 'delivery').map((m) => [m.id, m.problems])).toEqual(expect.arrayContaining([['delivery-app', []], ['delivery-file', []], ['toy-delivery', []]]));
  });

  it('a done run writes the file with the header and the text, and logs one note', async () => {
    const j = job(['delivery-app', 'delivery-file'], [done]);
    save(j);
    await deliver(j, done, host(), { mods });
    expect(notes).toEqual([['s1', 'Scheduled run of probe: done, $0.02.']]);
    expect(outFiles()).toEqual(['2026-12-07_09-30-05.md']);
    const text = fs.readFileSync(path.join(dir, 'cron', 'output', 'j1', outFiles()[0]!), 'utf8');
    expect(text).toContain('# probe');
    expect(text).toContain('- Status: done');
    expect(text).toContain('- Chat: s1');
    expect(text).toContain('Found 3 md files.');
    expect(row(j).delivered).toEqual(['done:delivery-app', 'done:delivery-file']);
  });

  it('a needs-you run delivers once with the question line; ending later is a second send', async () => {
    const wait: Run = { at: AT, sessionId: 's1', status: 'needs-you' };
    const j = job(['delivery-app'], [wait]);
    save(j);
    chat = { status: 'idle', question: { kind: 'tool', line: 'Run git status?' } };
    await deliver(j, wait, host(), { mods });
    await deliver(j, wait, host(), { mods });
    expect(notes).toEqual([['s1', 'Scheduled run of probe: needs-you (Run git status?).']]);
    chat = { status: 'idle', text: 'ok' };
    await deliver(j, { ...wait, status: 'done' }, host(), { mods });
    expect(notes).toHaveLength(2);
  });

  it('a code delivery gets the run and its target, with no scheduler change', async () => {
    const j = job(['toy-delivery:#general'], [done]);
    save(j);
    await deliver(j, done, host(), { mods });
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toMatchObject({ target: '#general', job: { id: 'j1' }, run: { status: 'done', text: 'Found 3 md files.' } });
  });

  it('a code delivery gets the text and the why with saved keys redacted', async () => {
    chat = { status: 'idle', text: 'key sk-secret-123' };
    const bad: Run = { ...done, status: 'failed', why: 'the model said sk-secret-123' };
    const j = job(['toy-delivery:#general'], [bad]);
    save(j);
    await deliver(j, bad, host(), { mods, redact: (s) => s.replaceAll('sk-secret-123', '***') });
    expect(calls()[0]!.run).toMatchObject({ text: 'key ***', why: 'the model said ***' });
  });

  it('a restart after `delivered` was written does not call it again', async () => {
    const j = job(['toy-delivery:#general'], [done]);
    save(j);
    await deliver(j, done, host(), { mods });
    await deliver(j, done, host(), { mods }); // the same row again, as after a restart
    expect(calls()).toHaveLength(1);
    expect(row(j).delivered).toEqual(['done:toy-delivery:#general']);
  });

  it('a delivery that never answers is cut at 30 s and the next one runs', async () => {
    const j = job(['toy-delivery:hang', 'delivery-app'], [done]);
    save(j);
    vi.useFakeTimers();
    const p = deliver(j, done, host(), { mods });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(notes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500);
    await p;
    expect(notes).toHaveLength(1);
    expect(row(j).why).toContain('delivery toy-delivery failed: it took over 30 seconds');
  });

  it('a throwing delivery records why and the next one runs', async () => {
    const j = job(['toy-delivery:throw', 'delivery-app'], [done]);
    save(j);
    await deliver(j, done, host(), { mods });
    expect(row(j).why).toBe('delivery toy-delivery failed: the channel is closed');
    expect(notes).toHaveLength(1);
  });

  it('three skipped rows in a row deliver once; another status starts a new streak', async () => {
    const skip = (n: number): Run => ({ at: AT + n, endedAt: AT + n, status: 'skipped', why: 'the last run is still going' });
    const j = job(['toy-delivery'], [skip(1), skip(2), skip(3)]);
    save(j);
    for (const r of j.runs) await deliver(j, r, host(), { mods });
    expect(calls()).toHaveLength(1);
    const one = job(['toy-delivery'], [{ ...skip(3), count: 3 }]);   // as the list keeps them since W64
    save(one);
    await deliver(one, skip(3), host(), { mods });
    expect(calls()).toHaveLength(1);
    const j2 = { ...j, runs: [...j.runs, { ...done, at: AT + 4 }, skip(5)] };
    save(j2);
    await deliver(j2, { ...done, at: AT + 4 }, host(), { mods });
    await deliver(j2, j2.runs[4]!, host(), { mods });
    expect(calls().map((c) => c.run.status)).toEqual(['skipped', 'done', 'skipped']);
  });

  it('a path template that climbs out of cron/output is refused at write', async () => {
    const esc = { mods: [{ id: 'esc', kind: 'delivery', enabled: true, problems: [], manifest: { via: 'file', path: '{home}/cron/{job}/x.md' } }], registry: { get: () => undefined } } as unknown as Mods;
    const j = job(['esc'], [done]);
    save(j);
    await deliver(j, done, host(), { mods: esc });
    expect(fs.existsSync(path.join(dir, 'cron', 'j1'))).toBe(false);
    expect(row(j).why).toContain('delivery esc failed: the path leaves');
  });

  it('a key in the run text is redacted in the file', async () => {
    chat = { status: 'idle', text: 'the key is sk-secret-123' };
    const j = job(['delivery-file'], [done]);
    save(j);
    await deliver(j, done, host(), { mods, redact: (s) => s.replaceAll('sk-secret-123', '***') });
    const text = fs.readFileSync(path.join(dir, 'cron', 'output', 'j1', outFiles()[0]!), 'utf8');
    expect(text).toContain('the key is ***');
    expect(text).not.toContain('sk-secret');
  });

  it('a delivery that is not installed says so and the run goes on', async () => {
    const j = job(['nope', 'delivery-app'], [done]);
    save(j);
    await deliver(j, done, host(), { mods });
    expect(row(j).why).toBe('delivery nope is not installed');
    expect(notes).toHaveLength(1);
  });
});
