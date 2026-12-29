// W66: a message whose call failed is told to the model with the next one. Through the real server: a failed call ends the engine, so a test on one engine proves nothing.
import { describe, it, expect, afterEach } from 'vitest';
import { until } from './helpers.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

afterEach(cleanup);

const REFUSED = { status: 400, body: 'refused' };
async function fails(w: LoopWorld, id: string, text: string) {
  const n = w.rows(id, 'turn_failed').length;
  w.fake.push(REFUSED);
  await w.say(id, text);
  await until(() => w.rows(id, 'turn_failed').length > n && (w.store.readLog(id).at(-1)?.data as { status?: string }).status === 'idle', 20_000);
}
const lastSent = (w: LoopWorld) => JSON.stringify(w.fake.requests.at(-1)!.body.messages);
const times = (all: string, t: string) => all.split(t).length - 1;

describe('a message that got no reply (W66)', () => {
  it('is told once with the next new message', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    await fails(w, id, 'lost words');
    await fails(w, id, 'more gone');
    w.fake.push({ text: 'ok' }, { text: 'ok2' });
    await w.say(id, 'something new');
    await w.settled(id, 1, 20_000);
    await w.say(id, 'and on');
    await w.settled(id, 2, 20_000);
    const all = lastSent(w);
    for (const t of ['lost words', 'more gone', 'something new', 'and on']) expect([t, times(all, t)]).toEqual([t, 1]);
  });

  it('is not doubled when the same text is sent again', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    await fails(w, id, 'only once');
    w.fake.push({ text: 'ok' });
    await w.say(id, 'only once');
    await w.settled(id, 1, 20_000);
    expect(times(lastSent(w), 'only once')).toBe(1);
    expect(lastSent(w)).not.toContain('got no reply');
  });
});
