// The money of background helper sets: what a set may spend is held back from the chat limit while it runs, and a set that is stopped, runs over its time or is cut
// by a crash books its cost, or says that it is not known.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { createBackground, type BgItem } from '../src/background.js';
import { spentOf } from '../src/parallel.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore, type LogRow } from '../src/store.js';

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-bh-'))); tmps.push(d); return d; };
afterEach(() => { vi.useRealTimers(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const two = (p: string) => [{ name: `${p}1`, prompt: 'Look.' }, { name: `${p}2`, prompt: 'Look.' }];

/** The first engine is the chat (free), the others are helpers: each waits for `finish()` or its close, and costs `cost` either way. */
async function setup(o: { cap?: number; cost?: number; crash?: boolean; maxMinutes?: number } = {}) {
  const store = openStore(':memory:');
  const cwd = tmp(), home = tmp();
  if (o.cap) store.putSetting('chatCapUsd', o.cap);
  store.putSetting('autoApprove', true);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const inTurn: Array<() => Promise<void>> = [];
  const gates: Array<() => void> = [];
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        let cut = false;
        let release: () => void = () => {};
        const gate = new Promise<void>((r) => { release = r; });
        if (k > 0) gates.push(release);
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} },
          close: async () => { cut = true; release(); },
          turn: async () => {
            if (k === 0) { await inTurn.shift()?.(); return { text: 'ok', events: [], cost: 0 }; }
            await gate;
            await new Promise((r) => setTimeout(r, 20));   // a real close takes a moment
            if (cut || o.crash) throw Object.assign(new Error('cut'), { paid: { cost: o.cost ?? 0.1 } });
            return { text: `done ${k}`, events: [], cost: o.cost ?? 0.1 };
          },
        };
        return s;
      },
    };
  };
  const ended: BgItem[] = [];
  const background = createBackground({ log: (id, type, data) => { store.appendLog(id, { type, data }); }, onEnd: (i) => { ended.push(i); }, ...(o.maxMinutes ? { maxMinutes: () => o.maxMinutes! } : {}) });
  const deps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true, background,
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
    },
  } as SessionDeps;
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const message = async (f: () => Promise<void> = async () => {}) => { inTurn.push(f); expect(s.message('go')).toEqual({ ok: true }); await s.idle(); };
  const start = async (p: string): Promise<string> => {
    const input = { tasks: two(p), background: true };
    expect((await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' })).behavior).toBe('allow');
    const a = await opens[0]!.onAgentTool!('reins_helpers', input);
    return typeof a === 'string' ? a : a.text;
  };
  return {
    s, store, opens, background, ended, message, start,
    left: () => opens[0]!.usdRoom!()!,
    helperRooms: () => opens.slice(1).map((x) => x.usdRoom!()!),
    finish: () => { for (const g of gates.splice(0)) g(); },
    allEnded: () => vi.waitFor(() => expect(background.count()).toBe(0)),
    spent: () => spentOf(store.readLog('s1')),
    endRow: () => store.readLog('s1').filter((r) => r.type === 'bg_ended').map((r) => r.data as Record<string, unknown>),
  };
}

describe('background helpers and the chat limit', () => {
  it('sets that run at once share the limit, the chat keeps a share, and the end of a set gives back what it did not spend', async () => {
    const w = await setup({ cap: 1 });
    await w.message(async () => { await w.start('a'); await w.start('b'); });
    await vi.waitFor(() => expect(w.opens).toHaveLength(5));
    expect(w.helperRooms().reduce((a, b) => a + b, 0)).toBeLessThan(1);
    expect(w.left()).toBeGreaterThan(0.05);
    expect(w.left() + w.helperRooms().reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    w.finish();
    await w.allEnded();
    expect(w.left()).toBeCloseTo(1 - 4 * 0.1, 9);
  });

  for (const [how, stop] of [
    ['stopped by the person', (w) => { w.background.stop('b1', 'person'); }],
    ['stopped by the agent', (w) => { w.background.stop('b1', 'agent'); }],
    ['failed', (w) => { w.finish(); }],
  ] as Array<[string, (w: Awaited<ReturnType<typeof setup>>) => void]>) {
    it(`a set that was ${how} gives its money back and books what it cost`, async () => {
      const w = await setup({ cap: 1, crash: true });
      await w.message(async () => { await w.start('a'); });
      await vi.waitFor(() => expect(w.opens).toHaveLength(3));
      expect(w.left()).toBeCloseTo(1 / 3, 9);
      stop(w);
      await w.allEnded();
      expect(w.spent().usd).toBeCloseTo(0.2, 9);
      expect(w.left()).toBeCloseTo(0.8, 9);
    });
  }

  it('a pause at the limit says what the chat spent and what its helpers keep', async () => {
    const w = await setup({ cap: 1 });
    await w.message(async () => { await w.start('a'); });
    w.store.appendLog('s1', { type: 'turn_ended', data: { text: '', cost: 0.4 } });
    expect(w.s.message('go')).toEqual({ ok: true });
    await vi.waitFor(() => expect(w.s.open()).toHaveLength(1));
    const q = w.store.readLog('s1').find((r) => r.type === 'question')!.data as { detail: string };
    expect(q.detail).toContain('has spent $0.40 of its $1.00 limit and keeps $0.67 for its background helpers');
    await w.s.close();
  });
});

describe('the cost of a set that did not end by itself', () => {
  it('the time limit: the item ends with its cost and the reason', async () => {
    const w = await setup({ maxMinutes: 0.002 });
    await w.message(async () => { await w.start('a'); });
    await w.allEnded();
    expect(w.endRow()).toEqual([expect.objectContaining({ why: 'ran over 0.002 minutes', failed: true, cost: 0.2 })]);
    expect(w.ended[0]!.stoppedBy).toBeUndefined();   // the chat is told, as for any end it did not ask for
  });

  it('closing the chat and stopping the server wait for the cost', async () => {
    for (const how of ['close', 'shutdown'] as const) {
      const w = await setup();
      await w.message(async () => { await w.start('a'); });
      await vi.waitFor(() => expect(w.opens).toHaveLength(3));
      w.background.stopAll('Reins closed');
      await w.s[how]();
      expect(w.endRow(), how).toEqual([expect.objectContaining({ cost: 0.2 })]);
    }
  });

  it('helpers that never close: the set ends after a while, and its cost is not known', () => {
    vi.useFakeTimers();
    const rows: LogRow[] = [];
    const bg = createBackground({ log: (_s, type, data) => { rows.push({ type, data } as LogRow); } });
    const { id } = bg.forChat('s').start({ kind: 'helpers', name: 'h', cwd: '/x', outDir: tmp(), held: { stop: () => {} } });
    bg.stop(id, 'person');
    expect(bg.count()).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(bg.count()).toBe(0);
    expect(spentOf(rows)).toMatchObject({ usd: 0, unknown: true });
  });

  it('a crash: the row that recover writes has no cost, and that is not free', () => {
    const row = (type: string, data: unknown) => ({ type, data }) as LogRow;
    expect(spentOf([row('bg_started', { bg: 'b1', kind: 'helpers' }), row('bg_ended', { bg: 'b1', why: 'Reins stopped' })]).unknown).toBe(true);
    // only the crash is unknown: a limit can still hold the rest. With another unknown cost it cannot.
    const cut = [row('bg_started', { bg: 'b1', kind: 'helpers' }), row('bg_ended', { bg: 'b1', why: 'Reins stopped' })];
    expect(spentOf(cut).onlyCrash).toBe(true);
    expect(spentOf([...cut, row('turn_ended', { unknown: true })]).onlyCrash).toBeUndefined();
    expect(spentOf([row('bg_started', { bg: 'b1', kind: 'shell' }), row('bg_ended', { bg: 'b1', why: 'Reins stopped' })]).unknown).toBe(false);
    expect(spentOf([row('bg_started', { bg: 'b1', kind: 'helpers' }), row('bg_ended', { bg: 'b1', cost: 0 })]).unknown).toBe(false);
  });
});
