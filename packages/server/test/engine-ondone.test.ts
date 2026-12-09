// W34 K0a: the engine's done hook (`onDone`), the `instructions: false` option, and one compaction per round.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loopTmp, rig, type Rig } from './loop-harness.js';

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const make = async (...a: Parameters<typeof rig>) => {
  const r = await rig(...a);
  rigs.push(r);
  return r;
};
const tmp = () => {
  const d = loopTmp('reins-ondone-');
  dirs.push(d);
  return d;
};
const text = (body: unknown) => JSON.stringify((body as { messages: unknown }).messages);
const file = (r: Rig, id: string) => fs.readFileSync(path.join(r.host.home, 'conversations', `${id}.jsonl`), 'utf8');

describe('onDone', () => {
  it('a string goes on as a user message: a second call in the same turn, in the request and in the file', async () => {
    const r = await make('anthropic-messages');
    r.push({ text: 'first end' }, { text: 'second end' });
    const seen: string[] = [];
    let n = 0;
    const s = await r.open({ cwd: tmp(), onDone: async (t) => { seen.push(t); return n++ === 0 ? 'CONTINUE-ONE' : undefined; } });
    const res = await s.turn('go');
    expect(res.text).toBe('second end');
    expect(seen).toEqual(['first end', 'second end']);
    expect(r.fake.requests).toHaveLength(2);
    expect(text(r.fake.requests[1]!.body)).toContain('CONTINUE-ONE');
    expect(file(r, s.sessionId)).toContain('CONTINUE-ONE');
  });

  it('a throw ends the turn as it would have ended', async () => {
    const r = await make('anthropic-messages');
    r.push({ text: 'the end' }, { text: 'never used' });
    const s = await r.open({ cwd: tmp(), onDone: async () => { throw new Error('judge broke'); } });
    expect((await s.turn('go')).text).toBe('the end');
    expect(r.fake.requests).toHaveLength(1);
  });

  it('an aborted turn never asks', async () => {
    const r = await make('anthropic-messages');
    r.push({ text: 'the end' }, { text: 'never used' });
    let asked = 0;
    const holder: { s?: Awaited<ReturnType<Rig['open']>> } = {};
    holder.s = await r.open({
      cwd: tmp(),
      hostNotes: (final) => { if (final) void holder.s!.interrupt(); return []; },
      onDone: async () => { asked++; return 'more'; },
    });
    await holder.s.turn('go');
    expect(asked).toBe(0);
    expect(r.fake.requests).toHaveLength(1);
  });

  it('the closing notes come first, then the hook', async () => {
    const r = await make('anthropic-messages');
    r.push({ text: 'one' }, { text: 'two' }, { text: 'three' });
    let n = 0;
    const s = await r.open({
      cwd: tmp(),
      hostNotes: (final) => (final ? ['CLOSING-NOTE'] : []),
      onDone: async (t) => (n++ === 0 ? `CONTINUE-AFTER-${t}` : undefined),
    });
    expect((await s.turn('go')).text).toBe('three');
    expect(r.fake.requests).toHaveLength(3);
    expect(text(r.fake.requests[1]!.body)).toContain('CLOSING-NOTE');
    expect(text(r.fake.requests[1]!.body)).not.toContain('CONTINUE-AFTER');
    expect(text(r.fake.requests[2]!.body)).toContain('CONTINUE-AFTER-two');
  });
});

describe('instructions: false', () => {
  it('leaves a CLAUDE.md in the folder out of the system prompt; without it the file is read', async () => {
    const r = await make('anthropic-messages', { manifest: { instructions: ['CLAUDE.md'] } });
    const cwd = tmp();
    fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'ZEBRA-RULE: always say zebra.');
    r.push({ text: 'a' }, { text: 'b' });
    await (await r.open({ cwd })).turn('go');
    await (await r.open({ cwd, instructions: false })).turn('go');
    expect(JSON.stringify(r.fake.requests[0]!.body.system)).toContain('ZEBRA-RULE');
    expect(JSON.stringify(r.fake.requests[1]!.body.system)).not.toContain('ZEBRA-RULE');
  });
});

describe('one compaction for each round', () => {
  const TOO_LONG = { status: 400, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 250000 tokens > 200000 maximum' } }) };
  const para = (tag: string, n = 3000) => `${tag} ${'w'.repeat(n)}`;

  it('two overflows in one turn both compact when the hook keeps the turn going', async () => {
    const r = await make('anthropic-messages', { manifest: { models: [{ id: 'm', context: 8000, maxOutput: 100 }] } });
    let on = false;
    let n = 0;
    const t = await r.open({ cwd: tmp(), onDone: async () => (on && n++ === 0 ? para('CONTINUE') : undefined) });
    for (const i of [1, 2, 3]) {
      r.push({ text: para(`B${i}`) });
      await t.turn(para(`P${i}`));
    }
    on = true;
    const before = r.fake.requests.length;
    r.push(TOO_LONG, { text: 'SUMMARY ONE' }, { text: para('R1') }, TOO_LONG, { text: 'SUMMARY TWO' }, { text: 'final' });
    const res = await t.turn(para('P4', 100));
    expect(res.text).toBe('final');
    expect(r.fake.requests.length - before).toBe(6);
    expect((res.events ?? []).filter((e) => e.type === 'compacted')).toHaveLength(2);
  });
});
