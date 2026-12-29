// W48 final review non-blocking 5: what a Resume does to parked, with a fake host.
import { describe, it, expect, afterEach } from 'vitest';
import { createPark, type ParkHost } from '../src/mods/park/park.js';
import type { Cut } from '../src/park/cuts.js';
import { tmpDir, cleanup } from './http-helpers.js';

afterEach(cleanup);

type Ack = { ok: true } | { ok: false; status: number; error: string };
const OK: Ack = { ok: true };
const BUSY: Ack = { ok: false, status: 409, error: 'busy' };

function hostOf(resume: Ack = OK) {
  const calls: string[] = [];
  const h: ParkHost = {
    dir: tmpDir(), now: () => 1000, pollMs: 5,
    sessions: () => ['a', 'b'].map((id) => ({ id, title: id, cwd: '/', status: 'idle', asks: [] })),
    rows: () => [],
    row: () => {}, stopCard: () => {}, stopBackground: () => {}, tell: () => {}, askWrapUp: () => {}, dropWrapUp: () => false, scheduled: () => false, parallelOf: () => undefined,
    scheduler: { stop: () => {}, start: () => {} },
    message: () => resume,
    resumeRun: (id) => { calls.push(`resumeRun ${id}`); return resume; },
    resumeParallel: (pid) => { calls.push(`resumeParallel ${pid}`); return resume; },
    missed: () => [], redact: (s) => s, changed: () => {}, settled: () => {},
  };
  return { h, calls };
}

const RUN: Cut = { key: 'run:a:r1:3', sessionId: 'a', what: 'run', runId: 'r1' };
const PAR: Cut = { key: 'parallel:p1:0', sessionId: 'a', what: 'parallel', parallelId: 'p1' };

describe('park dismiss all', () => {
  it('F1 NB7: Dismiss all clears the missed scheduled jobs too, so the card can go', () => {
    const asked: number[] = [];
    let t = 1_000;   // the start; a missed run is kept only while the "since" time is at or before it
    const h: ParkHost = { ...hostOf().h, now: () => t, missed: (since: number) => { asked.push(since); return since <= 1_000 ? [{ job: 'j', name: 'nightly', at: 900, done: 'skipped' as const }] : []; } };
    const p = createPark(h);
    expect(p.view().missed).toHaveLength(1);
    t = 2_000;
    expect(p.dismissAll().missed).toEqual([]);
    expect(p.view().missed).toEqual([]);
  });
});

describe('a manual park lets the agent wrap up (W66)', () => {
  /** One chat `a` in a turn. `told`: the agent has read the park words. */
  function busyChat(told: boolean) {
    const s = { status: 'running', stops: 0, settled: [] as string[], log: [{ type: 'status', seq: 1, sessionId: 'a', data: {} }] as Array<Record<string, unknown>> };
    const h = {
      ...hostOf().h, wrapMs: 60,
      sessions: () => [{ id: 'a', title: 'a', cwd: '/', status: s.status, asks: [] }],
      rows: () => s.log, dropWrapUp: () => !told,
      stopCard: () => { s.stops++; s.status = 'idle'; },
      settled: (id: string) => { s.settled.push(id); },
    } as unknown as ParkHost;
    const end = (type: string, data = {}) => { s.log.push({ type, seq: s.log.length + 1, sessionId: 'a', data }); s.status = 'idle'; };
    return { s, end, park: createPark(h) };
  }

  it('a Resume pressed too early fails, and the time limit still holds', async () => {
    const { s, park } = busyChat(true);
    const { done } = park.park();
    expect(park.act(park.view().items[0]!.key, 'resume').ok).toBe(false);
    expect(park.parked()).toBe(true);
    await done;
    expect(s.stops).toBe(1);
  });

  it('Unpark before the agent was told: the turn goes on, with no item left', async () => {
    const { s, park } = busyChat(false);
    const { done } = park.park();
    park.unpark();
    await done;
    expect(park.view().items).toEqual([]);
    expect(s).toMatchObject({ stops: 0, settled: ['a'] });
  });

  it('Unpark after it was told: the item stays, for the agent ends its turn', async () => {
    const { s, park } = busyChat(true);
    const { done } = park.park();
    park.unpark();
    await done;
    expect(park.view().items).toEqual([expect.objectContaining({ wrapped: true })]);
    expect(s.stops).toBe(0);
  });

  it.each([['turn_ended', {}, true], ['turn_ended', { stopped: true }, undefined], ['turn_failed', { error: 'x' }, undefined]])('%s %j: wrapped is %s', async (type, data, wrapped) => {
    const { end, park } = busyChat(true);
    const { done } = park.park();
    end(type, data);
    await done;
    expect(park.view().items[0]!.wrapped).toBe(wrapped);
  });

  it('a second park in the same busy stretch is a new item', () => {
    const { park } = busyChat(true);
    park.parkChat('a');
    park.wentOn('a');
    expect(park.view().items).toEqual([]);
    park.parkChat('a');
    expect(park.view().items).toHaveLength(1);
  });
});

describe('a turn cut by a sudden stop (W66)', () => {
  const TURN: Cut = { key: 'turn:a:1', sessionId: 'a', what: 'turn' };

  it('is an open item until the person writes in the chat: then its goal and wakes go on', () => {
    const park = createPark(hostOf().h);
    park.boot(true, [TURN]);
    expect(park.cut('a')).toBe(true);
    park.wentOn('a');
    expect(park.cut('a')).toBe(false);
  });

  it('is not dropped when an older item of the same busy stretch is done', () => {
    const { h } = hostOf();
    const first = createPark(h);
    first.boot(true, [TURN]);
    expect(first.act(TURN.key, 'resume').ok).toBe(true);
    const next = createPark(h);
    next.boot(true, [TURN]);
    expect(next.view().items).toHaveLength(1);
  });
});

describe('one chat alone, and a message that goes on (W67)', () => {
  function two() {
    const s = { a: 'running', b: 'running', stopped: [] as string[], bg: [] as Array<string | undefined>, scheduler: 0 };
    const h = {
      ...hostOf().h, wrapMs: 20,
      sessions: () => (['a', 'b'] as const).map((id) => ({ id, title: id, cwd: '/', status: s[id], asks: [] })),
      rows: (id: string) => [{ type: 'status', seq: 1, sessionId: id, data: {} }],
      dropWrapUp: () => true,
      stopBackground: (_why: string, only?: string) => { s.bg.push(only); },
      stopCard: (id: 'a' | 'b') => { s.stopped.push(id); s[id] = 'idle'; },
      scheduler: { stop: () => { s.scheduler++; }, start: () => {} },
    } as unknown as ParkHost;
    return { s, park: createPark(h) };
  }

  it('parks only that chat: the other one, its background work and the scheduler go on', async () => {
    const { s, park } = two();
    await park.park({ only: 'a' }).done;
    expect(s).toMatchObject({ stopped: ['a'], b: 'running', bg: ['a'], scheduler: 0 });
    expect(park.parked()).toBe(false);
    expect([park.cut('a'), park.cut('b')]).toEqual([true, false]);
  });

  it('a message ends a park of all chats; the other chat keeps its item', async () => {
    const { s, park } = two();
    await park.park().done;
    s.a = 'idle';
    park.wrote('a');
    expect(park.parked()).toBe(false);
    park.wentOn('a');   // the server calls it when the message row is written
    expect([park.cut('a'), park.cut('b')]).toEqual([false, true]);
  });

  it('a message does not end the park of a closing Reins', async () => {
    const { park } = two();
    await park.park({ auto: true }).done;
    park.wrote('a');
    expect(park.parked()).toBe(true);
  });
});

describe('park act', () => {
  it('NB5: a Resume that fails leaves Reins parked and the item open', () => {
    const { h } = hostOf(BUSY);
    const park = createPark(h);
    park.boot(false, [RUN]);
    park.park();
    expect(park.parked()).toBe(true);
    const r = park.act(RUN.key, 'resume');
    expect(r.ok).toBe(false);
    expect(park.parked()).toBe(true);
    expect(park.view().items.map((i) => i.key)).toEqual([RUN.key]);
  });

  it('a Resume after a sudden stop resumes the run, or the whole parallel run', () => {
    const { h, calls } = hostOf();
    const park = createPark(h);
    park.boot(true, [RUN, PAR]);
    expect(park.act(RUN.key, 'resume').ok).toBe(true);
    expect(park.act(PAR.key, 'resume').ok).toBe(true);
    expect(calls).toEqual(['resumeRun a', 'resumeParallel p1']);
  });
});
