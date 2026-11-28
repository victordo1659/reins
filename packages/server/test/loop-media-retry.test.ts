import { afterEach, expect, it } from 'vitest';
import { rig, type Rig } from './loop-harness.js';
import { ok, PNG, scripted, stash } from './loop-media-harness.js';
import { ProviderError } from '../src/send.js';

const rigs: Rig[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
});

it('a "too long" refusal with an image in the tail: the compacted second request still carries the image bytes', async () => {
  const wire = scripted(ok('a1'), new ProviderError('Fake answered 400: prompt is too long: 250000 tokens > 200000 maximum', 400), ok('the summary'), ok('done'));
  const r = await rig('anthropic-messages', { wire, deps: { protocolAccepts: { user: ['image/png'] } } });
  rigs.push(r);
  const m = await stash(r, PNG(7), 'shot.png');
  const s = await r.open();
  await s.turn('first');
  const res = await s.turn('look', [m]);
  expect(res.isError).toBeUndefined();
  expect(res.text).toBe('done');
  const [, tooLong, summary, last] = wire.reqs;
  const data = (req: typeof tooLong) => JSON.stringify(req!.messages).includes(PNG(7).toString('base64'));
  expect(data(tooLong)).toBe(true);
  expect(JSON.stringify(summary!.messages)).toContain('first');
  expect(data(summary)).toBe(false);
  // The history was compacted: the first turn is a summary now, and the image rides on in the tail.
  expect(JSON.stringify(last!.messages)).toContain('the summary');
  expect(JSON.stringify(last!.messages)).not.toContain('"first"');
  expect(data(last)).toBe(true);
});
