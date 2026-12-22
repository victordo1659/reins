// W55 T1: the engine tells the host about every call it counted (`onCall`), and the saved line carries the call's time.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openConversation } from '../src/loop/store.js';
import type { UsageCall } from '../src/usage-types.js';
import { COST_120, MISSING, USAGE_120, rig, toolReply, type Rig } from './loop-harness.js';

const rigs: Rig[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
});

const usage = USAGE_120['openai-chat'];
/** A rig whose host keeps every reported call, and how many requests had gone out when each one came. */
const make = async (o: Parameters<typeof rig>[1] = {}, onCall?: (c: UsageCall) => void) => {
  const seen: UsageCall[] = [];
  const at: number[] = [];
  const r: Rig = await rig('openai-chat', { ...o, host: { onCall: onCall ?? ((c) => { seen.push(c); at.push(r.fake.requests.length); }) } });
  rigs.push(r);
  return { r, seen, at };
};
const lines = (r: Rig, id: string): any[] =>
  fs.readFileSync(path.join(r.host.home, 'conversations', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const usageLines = (r: Rig, id: string): any[] => lines(r, id).flatMap((l) => (l.usage ? [l.usage] : l.t === 'usage' ? [l] : []));

describe('onCall: one report for every counted call', () => {
  it('three calls in one turn give three reports before the turn ends, with rising times, and their costs are the turn cost', async () => {
    const { r, seen, at } = await make();
    r.push({ ...toolReply(0), usage }, { ...toolReply(1), usage }, { text: 'done', usage });
    const s = await r.open();
    const res = await s.turn('go');
    // Each report came before the next request went out.
    expect(at).toEqual([1, 2, 3]);
    expect(seen[1]!.at).toBeGreaterThan(seen[0]!.at);
    expect(seen[2]!.at).toBeGreaterThan(seen[1]!.at);
    expect(seen.reduce((a, c) => a + c.cost!, 0)).toBeCloseTo(res.cost!, 12);
    expect(seen[0]).toEqual({ id: `${s.sessionId}:${seen[0]!.at}`, at: seen[0]!.at, provider: 'p', model: 'm', input: 60, output: 20, cacheRead: 30, cacheWrite: 10, cost: expect.any(Number), used: 120, window: 1000 });
    expect(seen[0]!.cost).toBeCloseTo(COST_120, 12);
    expect(usageLines(r, s.sessionId).map((u) => u.at)).toEqual(seen.map((c) => c.at));
  });

  it('a reply with no usage has no token fields, no size and no cost', async () => {
    const { r, seen } = await make({ manifest: { usage: { streamOptions: false } } });
    r.push({ text: 'x' });
    const s = await r.open();
    await s.turn('go');
    expect(seen).toEqual([{ id: `${s.sessionId}:${seen[0]?.at}`, at: seen[0]?.at, provider: 'p', model: 'm', window: 1000 }]);
    expect(usageLines(r, s.sessionId)[0].at).toBe(seen[0]!.at);
  });

  it('a dropped call gives one unknown call, with its time on the saved line', async () => {
    const { r, seen } = await make();
    r.push({ text: 'lost', dropAfter: 1 }, { text: 'done', usage });
    const s = await r.open();
    await s.turn('go');
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual({ id: `${s.sessionId}:${seen[0]!.at}`, at: seen[0]!.at, provider: 'p', model: 'm' });
    expect(usageLines(r, s.sessionId).map((u) => u.at)).toEqual(seen.map((c) => c.at));
  });

  it('a compress gives one call with no size, and the copied replies give none', async () => {
    const { r, seen } = await make();
    r.push({ text: 'one', usage }, { text: 'two', usage }, { text: 'the summary', usage });
    const s = await r.open();
    await s.turn('a'.repeat(2000));
    await s.turn('b'.repeat(2000));
    seen.length = 0;
    await s.compact!();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.cost).toBeCloseTo(COST_120, 12);
    expect(seen[0]).not.toHaveProperty('used');
    expect(seen[0]).not.toHaveProperty('window');
    const saved = usageLines(r, s.sessionId);
    // Two replies, the summary, and the copy of the second reply, which was no call and has no time.
    expect(saved).toHaveLength(4);
    expect(saved[2].at).toBe(seen[0]!.at);
    expect(saved[3]).toMatchObject({ input: 0, cost: 0 });
    expect(saved[3]).not.toHaveProperty('at');
  });

  it('an empty summary is one call, with its time on the usage line', async () => {
    const { r, seen } = await make();
    r.push({ text: 'one', usage }, { text: 'two', usage }, { text: '', usage });
    const s = await r.open();
    await s.turn('a'.repeat(2000));
    await s.turn('b'.repeat(2000));
    seen.length = 0;
    await expect(s.compact!()).rejects.toThrow('empty summary');
    expect(seen).toHaveLength(1);
    expect(usageLines(r, s.sessionId).at(-1).at).toBe(seen[0]!.at);
  });

  it('an onCall that throws does not change the turn', async () => {
    let n = 0;
    const { r } = await make({}, () => { n++; throw new Error('boom'); });
    r.push({ ...toolReply(0), usage }, { text: 'done', usage });
    const res = await (await r.open()).turn(`read ${MISSING}`);
    expect(n).toBe(2);
    expect(res.text).toBe('done');
    expect(res.isError).toBeUndefined();
    expect(res.cost).toBeCloseTo(2 * COST_120, 12);
  });
});

describe('the time on a saved line', () => {
  const load = async (ats: unknown[]) => {
    const { r } = await make();
    const id = randomUUID();
    const dir = path.join(r.host.home, 'conversations');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), ats.map((a) => JSON.stringify({ t: 'usage', model: 'm', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0.25, ...(a === undefined ? {} : { at: a }) })).join('\n') + '\n');
    return openConversation(r.host.home, id).load('openai-chat');
  };

  it('guard: a file from before this change loads with the same total', async () => {
    const got = await load([undefined, undefined]);
    expect(got.total).toBe(0.5);
    expect(got.skipped).toBe(0);
  });

  it('guard: a bad time never makes a line damaged', async () => {
    const got = await load([-1, 0, 1.5, 'x', null]);
    expect(got.total).toBe(1.25);
    expect(got.skipped).toBe(0);
  });
});
