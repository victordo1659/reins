// W66: text before a long tool call. The wire tells nothing while the call is written, so the end of the text must not wait for its next event.
import { afterEach, describe, expect, it } from 'vitest';
import { WIRES, rig, type Rig } from './loop-harness.js';

const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const WORDS = 'Loaded. The last hunt left a brief and a wrapper behind.';

describe.each(WIRES)('text before a tool call on %s', (wireId) => {
  it('is told whole while the call is still being written', async () => {
    const heard: Array<{ text?: string; at: number }> = [];
    const r = await rig(wireId, { host: { onText: (text) => heard.push({ text, at: Date.now() }) } });
    rigs.push(r);
    r.push({ text: WORDS, toolCalls: [{ name: 'Read', args: JSON.stringify({ file_path: 'there-is-no-such-file-in-here.txt' }) }], split: 14, delayMs: 40 }, { text: 'done' });
    await (await r.open()).turn('hi');
    const over = heard.findIndex((h) => h.text === undefined);
    const first = heard.slice(0, over);
    expect(first.map((h) => h.text).join('')).toBe(WORDS);
    // the call takes about 500 ms to write
    expect(heard[over]!.at - first.at(-1)!.at).toBeGreaterThan(250);
  });
});
