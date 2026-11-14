// W7: the suggest lane (fake log, fake drafts that records its calls) and one real createDrafts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAutoSuggest } from '../src/auto-suggest.js';
import { createDrafts } from '../src/drafts.js';
import type { AutoIdle, GrowthMemory } from '../src/growth-types.js';
import type { CheckResult, PointChoice, PointFile, PointRow } from '../src/safety-types.js';
import { openStore, type LogRow } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const NOON = new Date(2026, 10, 12, 12, 0, 0).getTime();
const FILE: PointFile = { path: 'src/a.ts', was: 'changed', add: 2, del: 1 };
const PASSED: CheckResult = { command: 'npm test', exitCode: 0, passed: true, ms: 900, tail: '' };

const row = (seq: number, type: string, data: unknown, extra: Partial<LogRow> = {}): LogRow => ({ sessionId: 's1', seq, ts: NOON, type, data, ...extra });
const task = (seq: number, text = 'Fix the login', extra: object = {}) => row(seq, 'message', { role: 'user', text, ...extra });
const answer = (seq: number) => row(seq, 'turn_ended', { text: 'Done.' });
const point = (seq: number, over: Partial<PointRow> = {}, extra: Partial<LogRow> = {}) =>
  row(seq, 'point', { id: 'r_aaaa1111', at: NOON, ms: 5, ended: NOON, before: 'c1', after: 'c2', files: [FILE], check: PASSED, ...over } satisfies PointRow, extra);
const idleRow = (seq: number) => row(seq, 'status', { status: 'idle' });
const choice = (seq: number, to: PointChoice['to'], id = 'r_aaaa1111') => row(seq, 'point_choice', { id, to, at: NOON } satisfies PointChoice);
/** A plain chat job that passed its check, ending in the idle row as real logs do. */
const GOOD = [task(1), answer(2), point(3), idleRow(4)];

function setup(log: LogRow[], over: { fromChat?: () => unknown; fenced?: boolean } = {}) {
  const fromChat = vi.fn(async (_o: unknown) => over.fromChat?.());
  const lane = createAutoSuggest({ store: { readLog: (_id, after = 0) => log.filter((r) => r.seq > after) }, drafts: { fromChat: fromChat as never } });
  const logged: unknown[] = [];
  const idle: AutoIdle = { sessionId: 's1', cwd: '/proj', provider: 'p', fenced: over.fenced ?? false, log: (type, data) => { logged.push([type, data]); } };
  const go = async () => { lane.idle(idle); await lane.settle(); return fromChat.mock.calls; };
  return { go, fromChat, logged, idle };
}

describe('auto suggest lane', () => {
  it('a passed chat job asks once with upTo and by auto', async () => {
    const t = setup(GOOD);
    const calls = await t.go();
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toMatchObject({ cwd: '/proj', sessionId: 's1', upTo: 3, by: 'auto', log: t.idle.log });
  });

  it('refuses a failed check', async () => {
    expect(await setup([task(1), point(2, { check: { ...PASSED, exitCode: 1, passed: false } }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses a stopped check', async () => {
    expect(await setup([task(1), point(2, { check: { ...PASSED, skipped: 'Stopped.' } }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses a moved check', async () => {
    expect(await setup([task(1), point(2, { check: { ...PASSED, exitCode: -1, passed: false, skipped: 'moved', moved: true } }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses no check', async () => {
    expect(await setup([task(1), point(2, { check: undefined }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses no files', async () => {
    expect(await setup([task(1), point(2, { files: [] }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses no before', async () => {
    expect(await setup([task(1), point(2, { before: undefined }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses a shared point', async () => {
    expect(await setup([task(1), point(2, { shared: true }), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses no point', async () => {
    expect(await setup([task(1), answer(2), idleRow(3)]).go()).toHaveLength(0);
  });
  it('refuses a fenced idle', async () => {
    expect(await setup(GOOD, { fenced: true }).go()).toHaveLength(0);
  });

  it('refuses a run by receipt', async () => {
    expect(await setup([task(1), row(2, 'receipt', {}), point(3), idleRow(4)]).go()).toHaveLength(0);
  });
  it('refuses a detached run by runId', async () => {
    expect(await setup([task(1), row(2, 'run_detached', {}, { runId: 'r1' }), point(3), idleRow(4)]).go()).toHaveLength(0);
  });

  it('refuses a user message after the point', async () => {
    expect(await setup([...GOOD, task(5, 'And one more thing')]).go()).toHaveLength(0);
  });
  it('refuses a no-change turn after the point', async () => {
    expect(await setup([...GOOD, task(5, 'What does this do?'), answer(6), idleRow(7)]).go()).toHaveLength(0);
  });
  it('refuses a restored point', async () => {
    expect(await setup([...GOOD, choice(5, 'restored')]).go()).toHaveLength(0);
    // another point's choice, or a kept one, does not refuse
    expect(await setup([...GOOD, choice(5, 'restored', 'r_other'), choice(6, 'kept')]).go()).toHaveLength(1);
  });
  it('refuses a point of an earlier job (another idle lies between it and now)', async () => {
    expect(await setup([task(1), answer(2), point(3), idleRow(4), answer(5), idleRow(6)]).go()).toHaveLength(0);
  });
  it('takes this job\'s point even when the clock stepped back (its time reads earlier than the lane\'s start)', async () => {
    expect(await setup([task(1), answer(2), point(3, {}, { ts: NOON - 60_000 }), idleRow(4)]).go()).toHaveLength(1);
  });

  it('a throwing fromChat does not throw out of idle', async () => {
    const t = setup(GOOD, { fromChat: () => { throw new Error('boom'); } });
    const calls = await t.go();
    expect(calls).toHaveLength(1);
    // the chain goes on after the error
    await t.go();
    expect(t.fromChat).toHaveBeenCalledTimes(2);
  });

  it('two idles back to back make one draft', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-suggest-'));
    try {
      const A = path.join(tmp, 'a');
      fs.mkdirSync(A, { recursive: true });
      const store = openStore(':memory:');
      const memory = { on: () => true, storeOf: async () => 'k' } as unknown as GrowthMemory;
      const drafts = createDrafts({ store, home: path.join(tmp, 'home'), memory, openCwds: () => [A] });
      store.createSession({ id: 's1', cwd: A, engine: 'x' });
      const lane = createAutoSuggest({ store, drafts });
      store.appendLog('s1', { type: 'message', data: { role: 'user', text: 'Add CSV export' } });
      store.appendLog('s1', { type: 'point', data: { id: 'r_aaaa1111', at: NOON, ms: 5, ended: NOON, before: 'c1', after: 'c2', files: [FILE], check: PASSED } });
      const logged: unknown[] = [];
      const idle: AutoIdle = { sessionId: 's1', cwd: A, provider: 'p', fenced: false, log: (type, data) => { logged.push([type, data]); } };
      lane.idle(idle);
      lane.idle(idle);
      await lane.settle();
      expect(store.listDrafts('k', ['open', 'applying', 'approved', 'discarded'])).toHaveLength(1);
      expect(logged).toHaveLength(1);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});

afterEach(() => { vi.useRealTimers(); });