// `/btw` (a side question beside the work) and Branch (a new chat from a message), on the real loop and the fake Messages server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '../src/store.js';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, openStream, type LoopWorld } from './http-helpers.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanup);

const data = (r: LogRow) => r.data as Record<string, any>;
const sent = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).map((r) => JSON.stringify((r.body as { messages: unknown }).messages));
const seqOf = (w: LoopWorld, id: string, text: string) => w.rows(id).find((r) => data(r)?.text === text)!.seq;
async function chat(turns: LoopTurn[]) {
  const w = await bootLoop(turns);
  w.store.putSetting('autoApprove', true);
  return { w, id: await w.session() };
}
async function turn(w: LoopWorld, id: string, text: string, more: object = {}) {
  const n = w.rows(id, 'turn_ended').length;
  const r = await w.post(id, 'message', { text, ...more });
  expect(r.status, r.text).toBe(200);
  await w.settled(id, n + 1);
}

describe('/btw', () => {
  it('answers while the turn runs, does not end it, and stays out of the context', async () => {
    const { w, id } = await chat([{ text: 'reply-one' }]);
    await turn(w, id, 'alpha-one');
    w.fake.push({ on: 'bravo-two', text: 'reply-two', hangMs: 4000 }, { on: 'side-ask', text: 'side-reply' }, { on: 'charlie-three', text: 'reply-three' });
    await w.say(id, 'bravo-two');
    expect((await w.say(id, '/btw side-ask')).status).toBe(200);
    await until(() => w.rows(id, 'btw_answer').length === 1);
    expect(data(w.rows(id, 'btw_answer')[0]!)).toEqual({ text: 'side-reply' });
    expect(w.rows(id, 'turn_ended')).toHaveLength(1);
    expect(sent(w).find((s) => s.includes('side-ask'))).toContain('alpha-one');
    await w.settled(id, 2);
    await turn(w, id, 'charlie-three');
    expect(sent(w).at(-1)).toContain('reply-two');
    expect(sent(w).at(-1)).not.toContain('side-');
    expect((await w.post(id, 'btw', { text: ' ' })).status).toBe(400);
  });
});

describe('Branch', () => {
  const THREE: LoopTurn[] = [{ text: 'reply-one' }, { text: 'reply-two' }, { text: 'reply-three' }];
  async function three(more: LoopTurn[]) {
    const { w, id } = await chat([...THREE, ...more]);
    for (const t of ['alpha-one', 'bravo-two', 'charlie-three']) await turn(w, id, t);
    return { w, id };
  }

  it('from a message: the new chat remembers what came before it, and the old one is not touched', async () => {
    const { w, id } = await three([{ text: 'reply-new' }]);
    const old = w.rows(id);
    const page = openStream(w.srv);
    const r = await w.post(id, 'branch', { seq: seqOf(w, id, 'bravo-two') });
    expect(r.status, r.text).toBe(200);
    const b = r.json.id as string;
    expect(w.rows(b, 'message').map((x) => data(x).text)).toEqual(['alpha-one']);
    expect(w.rows(b, 'turn_ended').map((x) => data(x).cost)).toEqual([0]);
    await turn(w, b, 'delta-new');
    expect(sent(w).at(-1)).toContain('reply-one');
    expect(sent(w).at(-1)).not.toContain('bravo-two');
    // what the old chat paid is not paid again
    expect(data(w.rows(b, 'turn_ended').at(-1)!).cost).toBeLessThan(2 * data(w.rows(id, 'turn_ended')[0]!).cost + 0.01);
    expect(w.rows(id)).toEqual(old);
    page.close();
  });

  it('from a reply: that reply stays, and a message in the new chat can still be edited', async () => {
    const { w, id } = await three([{ text: 'reply-new' }, { text: 'reply-edit' }]);
    const b = (await w.post(id, 'branch', { seq: seqOf(w, id, 'reply-two') })).json.id as string;
    await turn(w, b, 'delta-new');
    expect(sent(w).at(-1)).toContain('reply-two');
    expect(sent(w).at(-1)).not.toContain('charlie-three');
    await turn(w, b, 'bravo-edited', { replaces: seqOf(w, b, 'bravo-two') });
    expect(sent(w).at(-1)).toContain('reply-one');
    expect(sent(w).at(-1)).not.toContain('bravo-two');
  });

  it('from the message that replaced another: the replaced one does not come back', async () => {
    const { w, id } = await three([{ text: 'reply-edit' }, { text: 'reply-new' }]);
    await turn(w, id, 'bravo-edited', { replaces: seqOf(w, id, 'bravo-two') });
    const b = (await w.post(id, 'branch', { seq: seqOf(w, id, 'bravo-edited') })).json.id as string;
    await turn(w, b, 'delta-new');
    expect(sent(w).at(-1)).toContain('reply-one');
    expect(sent(w).at(-1)).not.toContain('bravo');
    expect(sent(w).at(-1)).not.toContain('charlie');
  });

  it('from the first message: an empty chat; a wrong seq is refused', async () => {
    const { w, id } = await three([{ text: 'reply-new' }]);
    const b = (await w.post(id, 'branch', { seq: seqOf(w, id, 'alpha-one') })).json.id as string;
    expect(w.rows(b, 'message')).toEqual([]);
    await turn(w, b, 'delta-new');
    expect(sent(w).at(-1)).not.toContain('alpha-one');
    expect((await w.post(id, 'branch', { seq: 9999 })).status).toBe(400);
  });
});
