// W13 T4: followRun, the wait for setup, the follow and Ctrl-C, against a scripted host (no server, no model).
import { describe, it, expect, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import type { CliCtx } from '../src/cli-command.js';
import type { Host } from '../src/cli-host.js';
import { followRun } from '../src/cli/parallel.js';

vi.setConfig({ testTimeout: 30_000 });

/** A host whose one run goes through `phases` (one per poll, the last one stays); the stop route ends it `failed`. */
function scripted(phases: Array<{ phase: string; tasks?: number; ended?: boolean; words?: string }>) {
  const calls: string[] = [];
  let at = 0;
  let stopped = false;
  const host = {
    own: false, url: '', rows: () => () => {}, release: async () => {}, close: async () => {},
    async call(method: string, path: string) {
      calls.push(`${method} ${path}`);
      if (method === 'POST' && path.endsWith('/stop')) { stopped = true; return { status: 200, json: { stopped: [], idle: [] } }; }
      if (method === 'POST' && path.endsWith('/merge')) { at = phases.length - 1; return { status: 200, json: {} }; }
      const p = stopped ? { phase: 'failed', tasks: 0, words: 'Stopped before the tasks started.' } : phases[Math.min(at++, phases.length - 1)]!;
      return { status: 200, json: { runs: [{ id: 'r1', phase: p.phase, ended: p.ended ?? false, tasks: Array.from({ length: p.tasks ?? 0 }, (_, i) => ({ name: `t${i}`, sessionId: `s${i}` })), job: { words: p.words, merged: [], notMerged: [] } }] } };
    },
  } as unknown as Host;
  return { host, calls, stops: () => calls.filter((x) => x.endsWith('/stop')).length };
}

function ctx() {
  const out: string[] = [];
  let press = () => {};
  const c = {
    out: (s: string) => out.push(s), err: (s: string) => out.push(s),
    io: { stdin: new PassThrough(), tty: false },
  } as unknown as CliCtx;
  const interrupts = (h: () => void) => { press = h; return () => {}; };
  return { c, out, interrupts, press: () => press() };
}

describe('followRun', () => {
  it('a run that reaches done: the same lines as today and exit 0', async () => {
    const s = scripted([{ phase: 'setup' }, { phase: 'running', tasks: 2 }, { phase: 'done', tasks: 2 }]);
    const t = ctx();
    expect(await followRun(s.host, t.c, 'r1', { interrupts: t.interrupts })).toBe(0);
    expect(t.out).toEqual(['Done.']);
  });

  it('the first Ctrl-C posts the stop route once and says so; the run ends failed; the second Ctrl-C returns 130', async () => {
    const s = scripted([{ phase: 'running', tasks: 2 }]);
    const t = ctx();
    const done = followRun(s.host, t.c, 'r1', { interrupts: t.interrupts });
    await new Promise((r) => setTimeout(r, 100));
    t.press();
    expect(await done).toBe(1);
    expect(s.stops()).toBe(1);
    expect(t.out).toContain('Stopping the tasks. Press Ctrl-C again to leave; they still stop.');
    expect(t.out.join('\n')).toContain('The run failed.');
    // a second run: a stop that never ends it, two presses leave with 130
    const stuck = scripted([{ phase: 'running', tasks: 2 }]);
    (stuck.host as unknown as { call: unknown }).call = async (_m: string, p: string) => ({ status: 200, json: p.endsWith('/stop') ? {} : { runs: [{ id: 'r1', phase: 'running', ended: false, tasks: [{ name: 'a', sessionId: 's' }], job: { merged: [], notMerged: [] } }] } });
    const u = ctx();
    const left = followRun(stuck.host, u.c, 'r1', { interrupts: u.interrupts });
    await new Promise((r) => setTimeout(r, 100));
    u.press();
    u.press();
    expect(await left).toBe(130);
  });

  it('a Ctrl-C while the run is still in setup posts the stop route and the run ends failed with the setup words', async () => {
    const s = scripted([{ phase: 'setup' }]);
    const t = ctx();
    const done = followRun(s.host, t.c, 'r1', { interrupts: t.interrupts });
    await new Promise((r) => setTimeout(r, 100));
    t.press();
    expect(await done).toBe(1);
    expect(s.stops()).toBe(1);
    expect(t.out.join('\n')).toContain('Stopped before the tasks started.');
  });

  it('done with a task that did not land exits 1; a task with no changes is fine', async () => {
    const ended = (notMerged: Array<{ name: string; why: string }>) => ({
      own: false, url: '', rows: () => () => {}, release: async () => {}, close: async () => {},
      call: async () => ({ status: 200, json: { runs: [{ id: 'r1', phase: 'done', ended: true, tasks: [{ name: 'a', sessionId: 's' }], job: { merged: [], notMerged } }] } }),
    }) as unknown as Host;
    const t = ctx();
    expect(await followRun(ended([{ name: 'a', why: 'no changes' }]), t.c, 'r1', { interrupts: t.interrupts })).toBe(0);
    expect(await followRun(ended([{ name: 'a', why: 'failed' }, { name: 'b', why: 'no changes' }]), t.c, 'r1', { interrupts: t.interrupts })).toBe(1);
    expect(t.out.join('\n')).toContain('Not merged: a (failed), b (no changes).');
    // the person stopped it here: that end is what they asked for
    const u = ctx();
    const done = followRun(ended([{ name: 'a', why: 'run_stopped' }]), u.c, 'r1', { interrupts: u.interrupts });
    u.press();
    expect(await done).toBe(0);
  });

  it('a stream that is lost is not opened again and again; the look at the run says what happened', async () => {
    let opened = 0;
    let looks = 0;
    const run = { id: 'r1', phase: 'running', ended: false, tasks: [{ name: 'a', sessionId: 's' }], job: { merged: [], notMerged: [] } };
    const host = {
      own: false, url: '', release: async () => {}, close: async () => {},
      rows: (_o: string[], _r: unknown, _a: unknown, onLost?: () => void) => { opened++; setTimeout(() => onLost?.(), 5); return () => {}; },
      call: async () => { if (looks++) throw new Error('gone'); return { status: 200, json: { runs: [run] } }; },
    } as unknown as Host;
    const t = ctx();
    await expect(followRun(host, t.c, 'r1', { since: 0, interrupts: t.interrupts })).rejects.toThrow('gone');
    expect(opened).toBe(1);
  });

  it('merging: true presses Merge with no question', async () => {
    const s = scripted([{ phase: 'running', tasks: 1, ended: true }, { phase: 'running', tasks: 1, ended: true }, { phase: 'running', tasks: 1, ended: true }, { phase: 'done', tasks: 1 }]);
    const t = ctx();
    expect(await followRun(s.host, t.c, 'r1', { merging: true, interrupts: t.interrupts })).toBe(0);
    expect(t.out.join('\n')).not.toContain('Merge now?');
    expect(s.calls.some((x) => x.endsWith('/merge'))).toBe(true);
  });
});
