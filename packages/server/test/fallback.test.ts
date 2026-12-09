// W34 F1: the fallback's cooldown map, pick and due (spec D2); and the engine's one-try option.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createFallback } from '../src/fallback.js';
import { loopTmp, rig, type Rig } from './loop-harness.js';

const A = { provider: 'claude-sub', model: 'opus' };
const always = () => true;
const clock = () => {
  const c = { t: 1_000_000, now: () => c.t };
  return c;
};

describe('pick', () => {
  it('takes the first entry in order; a bare model keeps the chat provider; a provider prefix moves it', () => {
    const f = createFallback({ now: clock().now });
    expect(f.pick(A, 'limit', undefined, true, ['gpt-5', 'chatgpt-sub:x'], always)).toMatchObject({ provider: 'claude-sub', model: 'gpt-5' });
    const g = createFallback({ now: clock().now });
    expect(g.pick(A, 'limit', undefined, true, ['chatgpt-sub:gpt-5'], always)).toMatchObject({ provider: 'chatgpt-sub', model: 'gpt-5' });
  });

  it('skips itself, cooling entries and unusable providers', () => {
    const c = clock();
    const f = createFallback({ now: c.now });
    f.pick({ provider: 'chatgpt-sub', model: 'g1' }, 'limit', undefined, true, [], always);   // arms g1
    const usable = (p: string) => p !== 'nokey';
    const got = f.pick(A, 'limit', undefined, true, ['claude-sub:opus', 'chatgpt-sub:g1', 'nokey:z', 'chatgpt-sub:g2'], usable);
    expect(got).toMatchObject({ provider: 'chatgpt-sub', model: 'g2' });
    expect(createFallback({}).pick(A, 'limit', undefined, true, ['nokey:z'], usable)).toBeUndefined();
    expect(f.pick(A, 'limit', undefined, true, ['claude-sub:opus'], always)).toBeUndefined();
  });

  it('says what happened, with a clock time only when the reset is known', () => {
    const f = createFallback({ now: clock().now });
    const known = f.pick(A, 'limit', 18_000_000, true, ['chatgpt-sub:g'], always)!.words;
    expect(known).toMatch(/^opus \(claude-sub\) hit its usage limit\. This chat goes on with g on chatgpt-sub until about \d\d:\d\d\.$/);
    const g = createFallback({ now: clock().now });
    expect(g.pick(A, 'overloaded', undefined, true, ['chatgpt-sub:g'], always)!.words).toBe('opus (claude-sub) is overloaded. This chat goes on with g on chatgpt-sub.');
    expect(createFallback({}).pick(A, 'rate', undefined, true, ['g'], always)!.words).toContain('is rate limiting');
  });
});

describe('cooldown', () => {
  it('doubles from 60 s per level, up to 4 h', () => {
    const c = clock();
    const f = createFallback({ now: c.now });
    const span = () => {
      const t0 = c.t;
      f.pick(A, 'limit', undefined, true, ['g'], always);
      let ms = 0;
      while (!f.due(A)) { c.t += 1000; ms += 1000; if (ms > 5 * 3_600_000) break; }
      expect(c.t - t0).toBe(ms);
      return ms;
    };
    expect([span(), span(), span()]).toEqual([60_000, 120_000, 240_000]);
    for (let i = 0; i < 10; i++) f.pick(A, 'limit', undefined, true, ['g'], always);
    c.t += 4 * 3_600_000 - 1;
    expect(f.cooling('claude-sub', 'opus')).toBe(true);
    c.t += 1;
    expect(f.cooling('claude-sub', 'opus')).toBe(false);
  });

  it('a named reset of 18,000 s wins over the level', () => {
    const c = clock();
    const f = createFallback({ now: c.now });
    f.pick(A, 'limit', 18_000_000, true, ['g'], always);
    c.t += 17_999_000;
    expect(f.due(A)).toBe(false);
    c.t += 1000;
    expect(f.due(A)).toBe(true);
  });

  it('arms only when leaving the primary', () => {
    const f = createFallback({ now: clock().now });
    f.pick(A, 'limit', undefined, false, ['g'], always);
    expect(f.cooling(A.provider, A.model)).toBe(false);
    expect(f.due(A)).toBe(true);
  });

  it('due is false while cooling and true after; an unknown model is due', () => {
    const c = clock();
    const f = createFallback({ now: c.now });
    expect(f.due(A)).toBe(true);
    f.pick(A, 'limit', undefined, true, ['g'], always);
    expect(f.due(A)).toBe(false);
    expect(f.cooling('claude-sub', 'opus')).toBe(true);
    c.t += 60_000;
    expect(f.due(A)).toBe(true);
    expect(f.backWords(A)).toBe('Back on opus (claude-sub).');
  });
});

describe('the engine one-try option', () => {
  const rigs: Rig[] = [];
  const dirs: string[] = [];
  afterEach(async () => {
    for (const r of rigs.splice(0)) await r.cleanup();
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const run = async (oneTry: boolean) => {
    const r = await rig('anthropic-messages');
    rigs.push(r);
    const cwd = loopTmp('reins-onetry-');
    dirs.push(cwd);
    r.push(...Array.from({ length: 4 }, () => ({ status: 529, body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }) })));
    const s = await r.open({ cwd, ...(oneTry ? { oneTry: () => true } : {}) });
    await expect(s.turn('go')).rejects.toBeTruthy();
    return r.fake.requests.length;
  };
  it('a failed call is tried once when asked, four times otherwise', async () => {
    expect(await run(true)).toBe(1);
    expect(await run(false)).toBe(4);
  });
});
