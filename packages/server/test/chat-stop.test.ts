// Stop before the first word of a chat's first reply: the chat stays usable and keeps the message, also after a restart. The real server and loop.
import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanup);

const asked = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
const last = (w: LoopWorld) => JSON.stringify(asked(w).at(-1)!.body.messages);

async function stopped(dir: string, file: string) {
  const w = await bootLoop([{ text: 'never', hangMs: 30_000 }], { store: openStore(file), dir });
  const id = await w.session();
  expect((await w.say(id, 'RULE-ONE')).status).toBe(200);
  await until(() => asked(w).length === 1);
  await w.card(id, '', 'stop');
  await w.settled(id, 1);
  w.fake.clear();
  return { w, id };
}
async function restart(w: LoopWorld, dir: string, file: string, text: string) {
  await w.srv.close();
  w.store.close();
  return bootLoop([{ text }], { store: openStore(file), dir, provider: w.fake });
}

describe('a Stop before the first word', () => {
  it('the chat opens again after a restart, and still knows the stopped message', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const { w, id } = await stopped(dir, file);
    const w2 = await restart(w, dir, file, 'answer-two');
    expect((await w2.say(id, 'two')).status).toBe(200);
    await w2.settled(id, 2);
    expect(w2.rows(id, 'turn_failed')).toEqual([]);
    expect(last(w2)).toContain('RULE-ONE');
    expect(last(w2)).toContain('two');
  });

  it('a later restart does not forget the stopped message', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const { w, id } = await stopped(dir, file);
    w.fake.push({ text: 'answer-two' });
    await w.say(id, 'two');
    await w.settled(id, 2);
    expect(last(w)).toContain('RULE-ONE');
    const w2 = await restart(w, dir, file, 'answer-three');
    await w2.say(id, 'three');
    await w2.settled(id, 3);
    expect(last(w2).match(/RULE-ONE/g)).toHaveLength(1);
    expect(last(w2)).toContain('three');
  });

  it('the stopped message can be edited', async () => {
    const dir = tmpDir(), file = path.join(tmpDir(), 'reins.db');
    const { w, id } = await stopped(dir, file);
    w.fake.push({ text: 'answer-edit' });
    expect((await w.post(id, 'message', { text: 'RULE-TWO', replaces: w.rows(id, 'message')[0]!.seq })).status).toBe(200);
    await w.settled(id, 2);
    expect(w.rows(id, 'turn_failed')).toEqual([]);
    expect(last(w)).toContain('RULE-TWO');
    expect(last(w)).not.toContain('RULE-ONE');
  });
});
