// Engine side of W25: which `accepts` a session uses, what settle does with the media of a tool result, what a hook sees.
import { afterEach, describe, expect, it } from 'vitest';
import type { Media } from '@reins/core';
import { rig, type Rig } from './loop-harness.js';
import { call, ok, PNG, scripted, stash } from './loop-media-harness.js';

const rigs: Rig[] = [];
const make = async (...a: Parameters<typeof rig>) => {
  const r = await rig(...a);
  rigs.push(r);
  return r;
};
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
});
const png = ['image/png'];
const SHOT = { name: 'shot', description: 'a screenshot', schema: { type: 'object', properties: {} } };
const imageOf = (req: any) => JSON.stringify(req.messages).includes('"data"');

describe('accepts order: the model, then the provider, then the protocol', () => {
  const run = async (o: { model?: any; provider?: any; protocol?: any }) => {
    const wire = scripted();
    const r = await make('anthropic-messages', {
      wire,
      manifest: { ...(o.provider ? { accepts: o.provider } : {}), models: [{ id: 'm', context: 1000, maxOutput: 100, ...(o.model ? { accepts: o.model } : {}) }] },
      deps: { protocolAccepts: o.protocol },
    });
    const m = await stash(r, PNG(1), 'a.png');
    await (await r.open()).turn('look', [m]);
    return imageOf(wire.reqs[0]);
  };
  it('a model with its own list wins over a provider list', async () => {
    expect(await run({ model: {}, provider: { user: png } })).toBe(false);
    expect(await run({ model: { user: png }, provider: {} })).toBe(true);
  });
  it('the provider list wins over the protocol list', async () => {
    expect(await run({ provider: {}, protocol: { user: png } })).toBe(false);
    expect(await run({ provider: { user: png }, protocol: {} })).toBe(true);
  });
  it('the protocol list is used when nothing is above it; none at all is text only', async () => {
    expect(await run({ protocol: { user: png } })).toBe(true);
    expect(await run({})).toBe(false);
  });
});

describe('turn(text, media)', () => {
  it('the user message holds the text, then the media, and the file keeps refs only', async () => {
    const wire = scripted();
    const r = await make('anthropic-messages', { wire, deps: { protocolAccepts: { user: png } } });
    const m = await stash(r, PNG(2), 'a.png');
    const s = await r.open();
    await s.turn('look', [m]);
    const blocks = wire.reqs[0]!.messages[0]!.blocks;
    expect(blocks[0]).toEqual({ type: 'text', text: 'look' });
    expect(blocks[1]).toMatchObject({ type: 'media', media: { sha: m.sha, data: expect.any(String) } });
  });
  it('media only, with no text, sends no empty text block', async () => {
    const wire = scripted();
    const r = await make('anthropic-messages', { wire, deps: { protocolAccepts: { user: png } } });
    const m = await stash(r, PNG(3), 'a.png');
    await (await r.open()).turn('', [m]);
    expect(wire.reqs[0]!.messages[0]!.blocks.map((b) => b.type)).toEqual(['media']);
  });
});

describe('settle carries the media of a tool result', () => {
  it('the media is in the tool_result block, in the event and in the next request; a post-tool hook still gets the text only', async () => {
    const wire = scripted(call('c1', 'shot'), ok('seen'));
    const seen: string[] = [];
    const r = await make('anthropic-messages', {
      wire,
      deps: { protocolAccepts: { result: png } },
      host: { postTool: async (_n, _i, out) => (seen.push(out), undefined) },
    });
    const m = await stash(r, PNG(4), 'screen.png');
    const res = await (await r.open({ agentTools: [SHOT], onAgentTool: async () => ({ text: 'a screenshot', media: [m] }) })).turn('go');
    const ev = res.events!.find((e) => e.type === 'tool_result') as { media?: Media[]; output: string };
    expect(ev.media).toEqual([m]);
    expect(ev.output).toBe('a screenshot');
    expect(seen).toEqual(['a screenshot']);
    const block = wire.reqs[1]!.messages.at(-1)!.blocks[0]!;
    expect(block).toMatchObject({ type: 'tool_result', content: 'a screenshot', media: [{ sha: m.sha, data: expect.any(String) }] });
  });
  it('a result with only text carries no media field; a string answer still works', async () => {
    const wire = scripted(call('c1', 'shot'), ok());
    const r = await make('anthropic-messages', { wire });
    const res = await (await r.open({ agentTools: [SHOT], onAgentTool: async () => 'plain' })).turn('go');
    expect(res.events!.find((e) => e.type === 'tool_result')).not.toHaveProperty('media');
    expect(wire.reqs[1]!.messages.at(-1)!.blocks[0]).not.toHaveProperty('media');
  });
  it('a tool image on a model that takes it only in a user message follows the results', async () => {
    const wire = scripted(call('c1', 'shot'), ok());
    const r = await make('anthropic-messages', { wire, deps: { protocolAccepts: { user: png } } });
    const m = await stash(r, PNG(5), 'screen.png');
    await (await r.open({ agentTools: [SHOT], onAgentTool: async () => ({ text: 'shot', media: [m] }) })).turn('go');
    expect(wire.reqs[1]!.messages.at(-1)!.blocks.map((b) => b.type)).toEqual(['tool_result', 'text', 'media']);
  });
});

describe('cards with media', () => {
  it('a card from pendingCards with media rides in the user message after the results', async () => {
    const wire = scripted(call('c1', 'shot'), ok());
    const r = await make('anthropic-messages', { wire, deps: { protocolAccepts: { user: png } } });
    const m = await stash(r, PNG(6), 'steer.png');
    let given = false;
    const pendingCards = () => (given ? [] : ((given = true), [{ text: 'and this', media: [m] }]));
    await (await r.open({ agentTools: [SHOT], onAgentTool: async () => 'plain', pendingCards })).turn('go');
    const b = wire.reqs[1]!.messages.at(-1)!.blocks;
    expect(b.map((x) => x.type)).toEqual(['tool_result', 'text', 'media']);
    expect(JSON.stringify(b[1])).toContain('and this');
    expect(b[2]).toMatchObject({ type: 'media', media: { sha: m.sha, data: expect.any(String) } });
  });
});
