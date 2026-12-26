// W66: the reply's text while the model writes it (`EngineHost.onText`): in pieces, never a key, and nothing left of a try that failed or was stopped.
import { afterEach, describe, expect, it } from 'vitest';
import { KEY, WIRES, rig, types, type Rig, type WireId } from './loop-harness.js';

const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });

/** `heard`: each piece, and `undefined` where the text was over. */
async function make(wireId: WireId, host: Parameters<typeof rig>[1] = {}) {
  const heard: Array<string | undefined> = [];
  const r = await rig(wireId, { ...host, host: { onText: (t) => heard.push(t), ...host.host } });
  rigs.push(r);
  return { r, heard };
}
const WORDS = 'one two three four five six seven eight nine ten';

describe.each(WIRES)('the text of a reply on %s', (wireId) => {
  it('comes in pieces that make the whole, then ends; the saved events stay the same', async () => {
    const { r, heard } = await make(wireId);
    r.push({ text: WORDS, split: 8, delayMs: 60 });
    const res = await (await r.open()).turn('hi');
    expect(heard.at(-1)).toBeUndefined();
    const pieces = heard.slice(0, -1);
    expect(pieces.length).toBeGreaterThan(2);
    expect(pieces.join('')).toBe(WORDS);
    expect(res.text).toBe(WORDS);
    expect(types(res.events)).toEqual(['text', 'usage']);
  });

  it('a key cut in many pieces is never told, whole or in part', async () => {
    const { r, heard } = await make(wireId);
    r.push({ text: `the key is ${KEY} ok`, split: 30, delayMs: 30 });
    await (await r.open()).turn('hi');
    const told = heard.filter((t) => t !== undefined).join('');
    expect(told).toMatch(/^the key is /);
    expect(told).toMatch(/ ok$/);
    expect(told).not.toContain(KEY.slice(0, 10));
    expect(told).not.toContain(KEY.slice(-10));
  });

  it('a Stop in the middle ends the text', async () => {
    const { r, heard } = await make(wireId);
    r.push({ text: WORDS, split: 8, delayMs: 150 });
    const s = await r.open();
    const t = s.turn('hi');
    while (!heard.length) await new Promise((ok) => setTimeout(ok, 10));
    await s.interrupt();
    expect((await t).text).toBe('');
    expect(heard[0]).not.toBeUndefined();
    expect(heard.at(-1)).toBeUndefined();
  });

  it('a reply that broke off is over before the next try is told', async () => {
    const { r, heard } = await make(wireId);
    r.push({ text: 'partial text that must vanish', dropAfter: 520 }, { text: 'whole' });
    expect((await (await r.open()).turn('hi')).text).toBe('whole');
    expect(r.fake.requests).toHaveLength(2);
    expect(heard).toEqual(['partial text that must vanish', undefined, 'whole', undefined]);
  });

  it('nothing is told early without the stream redactor', async () => {
    const { r, heard } = await make(wireId, { host: { redactStream: undefined as never } });
    r.push({ text: WORDS, split: 8, delayMs: 30 });
    expect((await (await r.open()).turn('hi')).text).toBe(WORDS);
    expect(heard.filter((t) => t !== undefined)).toEqual([]);
  });
});
