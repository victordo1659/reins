import { afterEach, describe, expect, it } from 'vitest';
import { rig, type Rig } from './loop-harness.js';
import { ok, PNG, scripted, stash } from './loop-media-harness.js';
import { ProviderError } from '../src/send.js';

const rigs: Rig[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
});
const bad = (words = 'image too large') => new ProviderError(`Fake answered 400: ${words}`, 400);
const open = async (...steps: Parameters<typeof scripted>) => {
  const wire = scripted(...steps);
  const r = await rig('anthropic-messages', { wire, deps: { protocolAccepts: { user: ['image/png'] } } });
  rigs.push(r);
  return { wire, r, s: await r.open() };
};
const sends = (req: any, m: { sha: string }, bytes: Buffer) => JSON.stringify(req.messages).includes(bytes.toString('base64')) && JSON.stringify(req.messages).includes(m.sha);
const noted = (req: any) => JSON.stringify(req.messages).includes('This model cannot see images here');

describe('a refusal of new media', () => {
  it('is tried once more with a note for the new image only; the old image still goes; one note row; later calls keep the note', async () => {
    const { wire, r, s } = await open(ok(), bad(), ok('second'), ok('third'));
    const one = await stash(r, PNG(1), 'one.png');
    const two = await stash(r, PNG(2), 'two.png');
    await s.turn('one', [one]);
    const res = await s.turn('two', [two]);
    expect(res.text).toBe('second');
    const [, refused, retry, later] = [...wire.reqs, undefined];
    expect(sends(refused, one, PNG(1)) && sends(refused, two, PNG(2))).toBe(true);
    expect(sends(retry, one, PNG(1))).toBe(true);
    expect(sends(retry, two, PNG(2))).toBe(false);
    expect(JSON.stringify(retry!.messages)).toContain('two.png');
    expect(noted(retry)).toBe(true);
    const rows = res.events!.filter((e) => e.type === 'hook' && e.event === 'media-refused');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'Fake refused the attachments (Fake refused the request (400): image too large). Reins sent them as notes instead, so the AI did not see them.' });
    // The refused image is a note from now on.
    await s.turn('three');
    expect(noted(later ?? wire.reqs[3])).toBe(true);
    expect(sends(wire.reqs[3], two, PNG(2))).toBe(false);
  });

  it('whose second try fails too is the first error and records nothing', async () => {
    const { wire, r, s } = await open(bad('first words'), bad('second words'), ok('fine'));
    const m = await stash(r, PNG(3), 'x.png');
    await expect(s.turn('look', [m])).rejects.toThrow(/first words|first word/);
    expect(wire.reqs).toHaveLength(2);
    const res = await s.turn('again', [m]);
    expect(res.text).toBe('fine');
    expect(sends(wire.reqs[2], m, PNG(3))).toBe(true);
    expect(res.events!.some((e) => e.type === 'hook' && e.event === 'media-refused')).toBe(false);
  });

  it('with no new media (a long run of screenshots) gives notes for the media of the earlier messages', async () => {
    const { wire, r, s } = await open(ok(), ok(), bad('request too large'), ok('done'));
    const a = await stash(r, PNG(4), 'a.png');
    const b = await stash(r, PNG(5), 'b.png');
    await s.turn('a', [a]);
    await s.turn('b', [b]);
    const res = await s.turn('c');
    expect(res.text).toBe('done');
    expect(sends(wire.reqs[2], a, PNG(4)) && sends(wire.reqs[2], b, PNG(5))).toBe(true);
    expect(sends(wire.reqs[3], a, PNG(4)) || sends(wire.reqs[3], b, PNG(5))).toBe(false);
    expect(res.events!.filter((e) => e.type === 'hook' && e.event === 'media-refused')).toHaveLength(1);
  });
  it('a request with no media is not hooked', async () => {
    const { wire, s } = await open(bad('nope'));
    await expect(s.turn('plain')).rejects.toThrow('nope');
    expect(wire.reqs).toHaveLength(1);
  });

  it('an unpaired 400 is flattened and tried as before, not hooked as a refusal', async () => {
    const { wire, r, s } = await open(new ProviderError('Fake answered 400: tool_use ids were found without tool_result blocks', 400), ok('fine'));
    const m = await stash(r, PNG(6), 'a.png');
    const res = await s.turn('look', [m]);
    expect(res.text).toBe('fine');
    expect(JSON.stringify(wire.reqs[1]!.messages)).toContain('[image a.png]');
    expect(noted(wire.reqs[1])).toBe(false);
    expect(res.events!.some((e) => e.type === 'hook' && e.event === 'media-refused')).toBe(false);
  });
});
