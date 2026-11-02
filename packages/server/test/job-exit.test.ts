import { describe, it, expect } from 'vitest';
import { createJobQueue } from '../src/job-queue.js';
import { createSampler, type CpuTimes } from '../src/job-machine.js';
import { readJobSettings } from '../src/settings.js';
import { openStore } from '../src/store.js';

const GB = 2 ** 30;
const CORES = 8;

// Real queue, sampler and store; fake clock, CPU counters, memory, app list and timer.
function rig(setup: (s: ReturnType<typeof openStore>) => void = () => {}) {
  const store = openStore(':memory:');
  setup(store);
  const m = { at: 0, idle: 0, total: 0, load: 0, freeGb: 30, apps: [] as string[] };
  let beat: () => void = () => {};
  const sampler = createSampler({
    clock: () => m.at,
    cpus: (): CpuTimes[] => Array.from({ length: CORES }, () => ({ idle: m.idle, total: m.total })),
    freeBytes: () => m.freeGb * GB,
    totalBytes: () => 32 * GB,
    listApps: () => Promise.resolve([...m.apps]),
    wantApps: () => readJobSettings(store).limitApps.length > 0,
    caseless: false,
  });
  const queue = createJobQueue({
    limits: () => readJobSettings(store),
    sample: () => sampler.read(),
    every: (_ms, f) => { beat = f; return () => {}; },
  });
  // One 5 s step: the counters move by the current load, then the timer fires.
  const tick = (extra = 0) => {
    m.at += 5000 + extra;
    m.total += 100;
    m.idle += (1 - m.load) * 100;
    beat();
  };
  return { store, m, queue, tick };
}

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

interface Held { name: string; release: () => void }
// A job whose work stays open until released; `held` lists those started and not yet released.
function holder() {
  const held: Held[] = [];
  const make = (name: string) => () => new Promise<void>((res) => {
    const entry: Held = { name, release: () => { held.splice(held.indexOf(entry), 1); res(); } };
    held.push(entry);
  });
  return { held, make };
}

describe('exit: 20 fake jobs', () => {
  it('never exceed the ceiling or a group cap, and keep every needs order', async () => {
    const { queue, store } = rig((s) => s.putSetting('jobs.groups', { heavy: 1 }));
    expect(readJobSettings(store).groups).toEqual({ heavy: 1 });
    const ceiling = 4; // 8 cores: 50 % is 4, inside 2..16
    const weightOf = (i: number) => (i % 3) + 1;
    const groupOf = (i: number) => (i % 2 === 0 && i <= 10 ? 'heavy' : undefined);
    const needsOf: Record<number, string[]> = { 10: ['j2'], 15: ['j7'], 19: ['j4'] };

    const live = new Map<string, { taken: number; group?: string }>();
    const releases = new Map<string, () => void>();
    const order: string[] = [];
    const ended = new Set<string>();
    const results: Promise<void>[] = [];
    const check = () => {
      const sum = [...live.values()].reduce((n, e) => n + e.taken, 0);
      expect(sum).toBeLessThanOrEqual(ceiling);
      expect([...live.values()].filter((e) => e.group === 'heavy').length).toBeLessThanOrEqual(1);
    };

    for (let i = 0; i < 20; i++) {
      const id = `j${i}`;
      const needs = needsOf[i];
      results.push(queue.add({
        id,
        name: id,
        weight: weightOf(i),
        group: groupOf(i),
        needs,
        work: () => {
          for (const n of needs ?? []) expect(ended.has(n)).toBe(true);
          live.set(id, { taken: Math.min(weightOf(i), ceiling), group: groupOf(i) });
          order.push(id);
          check();
          return new Promise<void>((res) => releases.set(id, () => { live.delete(id); ended.add(id); res(); }));
        },
      }));
    }
    await flush();
    check();
    while (live.size) {
      const id = live.keys().next().value as string;
      releases.get(id)!();
      await flush();
      check();
    }
    await Promise.all(results);
    expect(order).toHaveLength(20);
    expect(queue.state().waiting).toEqual([]);
    queue.close();
  });
});

describe('exit: a listed app', () => {
  it('drops slots to limited and back, without killing a running job', async () => {
    const { queue, m, tick } = rig((s) => s.putSetting('jobs.limitApps', ['game.exe']));
    const { held, make } = holder();
    const all: Promise<void>[] = [];
    const add = (name: string) => all.push(queue.add({ name, work: make(name) }));
    for (const n of ['a', 'b', 'c', 'd']) add(n);
    await flush();
    expect(queue.state().slots).toBe(4);
    expect(held).toHaveLength(4);

    m.apps = ['game.exe'];
    tick(30000);
    await flush();
    tick();
    expect(queue.state().slots).toBe(1);
    expect(queue.state().limiting).toBe('game.exe');
    expect(queue.state().running).toHaveLength(4);

    add('e');
    add('f');
    for (const h of [...held].slice(0, 3)) h.release();
    await flush();
    expect(queue.state().running).toHaveLength(1);
    held[0].release();
    await flush();
    expect(queue.state().running.map((j) => j.name)).toEqual(['e']);
    expect(queue.state().waiting.map((j) => j.name)).toEqual(['f']);

    m.apps = [];
    tick(30000);
    await flush();
    tick();
    expect(queue.state().slots).toBe(4);
    expect(queue.state().limiting).toBeUndefined();
    expect(queue.state().running.map((j) => j.name)).toEqual(['e', 'f']);
    for (const h of [...held]) h.release();
    await Promise.all(all);
    queue.close();
  });
});

describe('exit: a busy reading', () => {
  const cases = [
    { label: 'CPU over the line', load: 1, freeGb: 30, words: 'Machine busy (CPU 100 %, 30.0 GB free). Start x now?' },
    { label: 'RAM under the line', load: 0, freeGb: 0.5, words: 'Machine busy (CPU 0 %, 0.5 GB free). Start x now?' },
  ];

  it.each(cases)('asks when auto-approve is off ($label), and Wait then a quiet reading starts it', async (c) => {
    const { queue, m, tick } = rig();
    queue.state(); // first reading: the CPU counters need an earlier one
    m.load = c.load;
    m.freeGb = c.freeGb;
    tick();
    const { held, make } = holder();
    const p = queue.add({ name: 'x', auto: () => false, work: make('x') });
    await flush();
    const ask = queue.state().ask;
    expect(ask?.words).toBe(c.words);
    expect(held).toHaveLength(0);
    expect(queue.answer(ask!.id, 'wait')).toBe(true);
    expect(queue.state().ask).toBeUndefined();
    expect(held).toHaveLength(0);

    m.load = 0;
    m.freeGb = 30;
    tick();
    await flush();
    expect(held.map((h) => h.name)).toEqual(['x']);
    held[0].release();
    await p;
    queue.close();
  });

  it.each(cases)('starts with no ask when auto-approve is on ($label)', async (c) => {
    const { queue, m, tick } = rig();
    queue.state();
    m.load = c.load;
    m.freeGb = c.freeGb;
    tick();
    const { held, make } = holder();
    const p = queue.add({ name: 'x', auto: () => true, work: make('x') });
    await flush();
    expect(queue.state().ask).toBeUndefined();
    expect(held.map((h) => h.name)).toEqual(['x']);
    held[0].release();
    await p;
    queue.close();
  });
});
