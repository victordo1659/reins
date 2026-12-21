// W48 final review non-blocking 5 and 6: what a Resume does to parked and to auto-approve, with a fake host.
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
    row: () => {}, stopCard: () => {}, stopBackground: () => {}, scheduled: () => false, parallelOf: () => undefined,
    parallelChats: () => ['a', 'b'],
    scheduler: { stop: () => {}, start: () => {} },
    message: () => resume,
    resumeRun: (id) => { calls.push(`resumeRun ${id}`); return resume; },
    resumeParallel: (pid) => { calls.push(`resumeParallel ${pid}`); return resume; },
    autoOff: (id) => { calls.push(`autoOff ${id}`); }, autoBack: (id) => { calls.push(`autoBack ${id}`); },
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

  it('NB6: after a sudden stop, a run Resume runs with auto-approve off, and it comes back when the chat is idle', () => {
    const { h, calls } = hostOf();
    const park = createPark(h);
    park.boot(true, [RUN]);
    expect(park.act(RUN.key, 'resume').ok).toBe(true);
    expect(calls).toEqual(['autoOff a', 'resumeRun a']);
    park.idle('a');
    expect(calls.at(-1)).toBe('autoBack a');
  });

  it('NB6: after a sudden stop, a parallel Resume turns auto-approve off in every task chat first', () => {
    const { h, calls } = hostOf();
    const park = createPark(h);
    park.boot(true, [PAR]);
    expect(park.act(PAR.key, 'resume').ok).toBe(true);
    expect(calls).toEqual(['autoOff a', 'autoOff b', 'resumeParallel p1']);
  });

  it('NB6: a failed sudden Resume gives auto-approve back at once', () => {
    const { h, calls } = hostOf(BUSY);
    const park = createPark(h);
    park.boot(true, [RUN]);
    park.act(RUN.key, 'resume');
    expect(calls).toEqual(['autoOff a', 'resumeRun a', 'autoBack a']);
  });

  it('a run Resume after a plain park leaves auto-approve as it is (the run paused at a step)', () => {
    const { h, calls } = hostOf();
    const park = createPark(h);
    park.boot(false, [RUN]);
    park.act(RUN.key, 'resume');
    expect(calls).toEqual(['resumeRun a']);
  });
});
