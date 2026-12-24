// What two windows, a rename, an archive and a failed compression do to a chat that works. The real server and loop, and the fake Messages server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '../src/store.js';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanup);

const data = (r: LogRow) => r.data as Record<string, any>;
const texts = (w: LoopWorld, id: string) => w.rows(id, 'message').map((r) => data(r).text);
const view = async (w: LoopWorld, id: string) => (await w.api('GET', '/api/state')).json.sessions.find((s: { id: string }) => s.id === id);
const asked = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
async function chat(turns: LoopTurn[]) {
  const w = await bootLoop(turns);
  w.store.putSetting('autoApprove', true);
  return { w, id: await w.session() };
}
async function turn(w: LoopWorld, id: string, text: string) {
  const n = w.rows(id, 'turn_ended').length;
  expect((await w.say(id, text)).status).toBe(200);
  await w.settled(id, n + 1);
}

describe('a chat used from two windows, or changed while it works', () => {
  it('two windows that send at once: one turn, and the other text is a card of it, not lost', async () => {
    const { w, id } = await chat([{ text: 'first-reply', delayMs: 40 }, { text: 'second-reply' }]);
    const [a, b] = await Promise.all([w.say(id, 'from-window-a'), w.say(id, 'from-window-b')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await until(() => w.rows(id, 'status').at(-1) !== undefined && data(w.rows(id, 'status').at(-1)!).status === 'idle' && asked(w).length >= 2, 30_000);
    const all = JSON.stringify(asked(w).at(-1)!.body);
    expect(all).toContain('from-window-a');
    expect(all).toContain('from-window-b');
  });

  it('two windows that edit the same message: the second is refused and changes nothing', async () => {
    const { w, id } = await chat([{ text: 'one' }, { text: 'two' }]);
    await turn(w, id, 'alpha');
    const seq = w.rows(id, 'message')[0]!.seq;
    expect((await w.post(id, 'message', { text: 'edit-a', replaces: seq })).status).toBe(200);
    await w.settled(id, 2);
    expect((await w.post(id, 'message', { text: 'edit-b', replaces: seq })).status).toBe(409);
    expect(texts(w, id)).toEqual(['alpha', 'edit-a']);
  });

  it('a rename while the first turn runs stays after the turn', async () => {
    const { w, id } = await chat([{ text: 'slow', hangMs: 400 }, { text: 'again' }]);
    expect((await w.say(id, 'some long first message')).status).toBe(200);
    expect((await w.post(id, 'settings', { title: 'My name' })).status).toBe(200);
    await w.settled(id, 1);
    expect((await view(w, id)).title).toBe('My name');
    await turn(w, id, 'second message');
    expect((await view(w, id)).title).toBe('My name');
  });

  it('archive while a turn runs with a card queued: the turn stops, the chat is archived, the card is unsent, and it works again after', async () => {
    const { w, id } = await chat([{ text: 'never', hangMs: 20_000 }, { text: 'back' }]);
    expect((await w.say(id, 'go')).status).toBe(200);
    await until(() => asked(w).length === 1);
    expect((await w.say(id, 'queued-words')).status).toBe(200);
    expect((await w.post(id, 'close')).status).toBe(200);
    expect(await view(w, id)).toMatchObject({ archived: true, status: 'closed' });
    expect(w.rows(id, 'cards_unsent').map((r) => data(r).cards)).toEqual([['queued-words']]);
    expect((await w.post(id, 'unarchive')).status).toBe(200);
    w.fake.clear();
    w.fake.push({ text: 'back' });
    expect((await w.say(id, 'again')).status).toBe(200);
    await until(() => data(w.rows(id, 'status').at(-1)!).status === 'idle');
    expect(JSON.stringify(asked(w).at(-1)!.body.messages)).toContain('go');
  });

  it('Retry of a failed compression compresses, and does not send the word to the model', async () => {
    const { w, id } = await chat([{ text: `reply-one ${'x'.repeat(200_000)}` }, { text: 'reply-two' }]);
    await turn(w, id, 'alpha');
    await turn(w, id, 'bravo');
    w.fake.push({ status: 400, body: JSON.stringify({ error: { message: 'nope', type: 'invalid_request_error' } }) });
    expect((await w.post(id, 'compress')).status).toBe(200);
    await until(() => w.rows(id, 'turn_failed').length === 1 && data(w.rows(id, 'status').at(-1)!).status === 'idle');
    // what the app's Retry posts: the newest message before the failed turn
    const last = w.rows(id, 'message').at(-1)!;
    w.fake.push({ text: 'THE-SUMMARY' });
    expect((await w.say(id, data(last).text)).status).toBe(200);
    await until(() => w.rows(id, 'engine').some((r) => data(r).type === 'compacted') && data(w.rows(id, 'status').at(-1)!).status === 'idle');
    expect(asked(w).at(-1)!.body.messages.at(-1)).not.toMatchObject({ content: '/compress' });
  });

  it('Retry after a failed compression with words after it posts those words', async () => {
    const { w, id } = await chat([{ text: `reply-one ${'x'.repeat(200_000)}` }, { text: 'reply-two' }, { text: 'THE-SUMMARY' }]);
    await turn(w, id, 'alpha');
    await turn(w, id, 'bravo');
    expect((await w.post(id, 'compress')).status).toBe(200);
    await w.settled(id, 3);
    w.fake.push({ status: 400, body: JSON.stringify({ error: { message: 'nope', type: 'invalid_request_error' } }) });
    expect((await w.say(id, 'charlie')).status).toBe(200);
    await until(() => w.rows(id, 'turn_failed').length === 1 && data(w.rows(id, 'status').at(-1)!).status === 'idle');
    w.fake.push({ text: 'reply-three' });
    await turn(w, id, 'charlie');
    const got = JSON.stringify(asked(w).at(-1)!.body.messages);
    expect(got).toContain('THE-SUMMARY');
    expect(got.split('charlie').length - 1).toBe(1);   // the failed try is not sent twice
  });
});
