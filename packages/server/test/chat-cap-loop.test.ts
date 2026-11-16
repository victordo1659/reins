// W12 item 1: the chat limit and Reins' own agent loop. The loop reads the room before every model call (`usdRoom`); the chat gives it one only when it can be held.
import { afterEach, describe, expect, it } from 'vitest';
import { openSession, type SessionDeps } from '../src/session.js';
import { spentOf } from '../src/parallel.js';
import { openStore, type Store } from '../src/store.js';
import { usePack } from './pack-helper.js';
import { loopTmp, rig, toolReply, WIRES, type Rig, type WireId } from './loop-harness.js';

usePack();

const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });

/** 1000 USD per million tokens: one input token is 0.001 USD, so a call of 8 tokens costs 0.008. */
const TOKEN_PRICE = { input: 1000, output: 1000 };
const use = (wire: WireId, tokens: number) => (wire === 'openai-chat' ? { prompt_tokens: tokens, completion_tokens: 0 } : { input_tokens: tokens, output_tokens: 0 });
const tool = (wire: WireId, tokens: number, n: number) => ({ ...toolReply(n), usage: use(wire, tokens) });
const text = (wire: WireId, tokens: number, t = 'done') => ({ text: t, usage: use(wire, tokens) });

const spentUnknown = (store: Store) => spentOf(store.readLog('s1')).unknown;

async function chat(wire: WireId, o: { price?: boolean; cap?: number; priced?: boolean }) {
  const r = await rig(wire, { manifest: { models: [{ id: 'm', context: 1_000_000, maxOutput: 100, ...(o.price === false ? {} : { price: TOKEN_PRICE }) }] } });
  rigs.push(r);
  const store = openStore(':memory:');
  if (o.cap !== undefined) store.putSetting('chatCapUsd', o.cap);
  const cwd = loopTmp('reins-capl-');
  const row = store.createSession({ id: 's1', cwd, engine: 'p' });
  const deps: SessionDeps = {
    store, dir: loopTmp('reins-capl-home-'),
    makeEngine: () => ({
      id: 'p',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'none', preToolDeny: false, resume: false }, problems: [] }),
      open: (x) => r.engine.open(x),
    }),
    ...(o.priced === false ? {} : { priced: () => o.price !== false }),
  };
  const s = openSession(deps, row, true);
  const ended = () => store.readLog('s1').filter((x) => x.type === 'turn_ended').map((x) => (x.data as { text: string }).text);
  const say = async (t: string) => { expect(s.message(t)).toEqual({ ok: true }); await s.idle(); };
  return { r, store, s, ended, say, sent: () => r.fake.requests.length };
}

describe.each(WIRES)('the chat limit in the loop (%s)', (wire) => {
  it('a priced model: one reply with several tool calls stops between calls once the room is gone', async () => {
    const x = await chat(wire, { cap: 0.01 });
    x.r.push(tool(wire, 8, 0), tool(wire, 8, 1), text(wire, 8));
    await x.say('go');
    expect(x.sent()).toBe(2);   // 0.016 spent against a limit of 0.01: the third call is not sent
    expect(x.ended()).toEqual(['The USD budget is used up.']);
  });

  it('an unpriced model under the default $2 answers: no "has no price" words', async () => {
    const x = await chat(wire, { price: false });
    x.r.push(text(wire, 8, 'hello'));
    await x.say('go');
    expect(x.ended()).toEqual(['hello']);
    expect(x.sent()).toBe(1);
  });

  it('a chat with a reply of unknown spend under the default still sends the next one', async () => {
    const x = await chat(wire, { cap: 0 });
    // The first call's stream is cut and sent again: the cut call may have been paid, so the spend is not known (for the loop and for the chat's rows).
    // It runs with no limit on; the default $2 is on for the next message.
    x.r.push({ text: 'partial text that must vanish', dropAfter: 520 }, { text: 'one' }, text(wire, 8, 'two'));
    await x.say('first');
    expect(spentUnknown(x.store)).toBe(true);
    x.store.putSetting('chatCapUsd', 2);
    await x.say('second');
    expect(x.ended()).toEqual(['one', 'two']);
    expect(x.sent()).toBe(3);
  });
});
