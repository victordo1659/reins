// W49 T9: a frozen event loop leaves a trace, and the stream has a beat the app can see.
import { afterEach, describe, expect, it } from 'vitest';
import { requestTrail, watchLoop } from '../src/stall.js';
import { bootLoop, cleanup, openStream } from './http-helpers.js';
import { until } from './helpers.js';

afterEach(async () => { await cleanup(); });

describe('the event loop watch', () => {
  it('a block of the loop over the limit is reported once, with its length', async () => {
    const seen: number[] = [];
    const stop = watchLoop({ limitMs: 300, onStall: (ms) => seen.push(ms) });
    await new Promise((r) => setTimeout(r, 50));
    const t = Date.now();
    while (Date.now() - t < 600) { /* a frozen loop */ }
    await until(() => seen.length > 0, 3000);
    stop();
    expect(seen[0]).toBeGreaterThanOrEqual(500);
    await new Promise((r) => setTimeout(r, 700));
    expect(seen).toHaveLength(1);
  });

  it('the trail names the requests that ran during a stall', () => {
    const trail = requestTrail();
    const finish = trail.start('GET /api/state');
    const before = Date.now();
    finish();
    expect(trail.during(1000, before + 10)).toContain('GET /api/state');
  });
});

describe('the stream beat', () => {
  it('sends a named beat event the page can see, not only a comment', async () => {
    const w = await bootLoop([], { heartbeatMs: 60 });
    const s = openStream(w.srv);
    await s.ready;
    await until(() => s.events.filter((e) => e.event === 'beat').length >= 2, 3000);
  });
});
