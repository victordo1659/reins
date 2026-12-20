import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { settle, type Pending } from '../src/sending.js';
import { feed } from '../src/feed.js';
import { runView } from '../src/runState.js';
import { reduceAll, type State } from '../src/state.js';

const row = (seq: number, type: string, data: Record<string, unknown> = {}): LogRow => ({ sessionId: 's', seq, ts: seq, type, data });
const p = (id: number, text: string, after: number, more: Partial<Pending> = {}): Pending => ({ id, text, media: [], after, at: 1, ...more });

describe('settle', () => {
  it('the first user row after `after` replaces a pending one, whatever its text', () => {
    expect(settle([p(1, 'yo', 3)], [row(4, 'message', { text: 'yo' })], 4, false)).toEqual([]);
    expect(settle([p(1, 'key sk-123', 3)], [row(4, 'message', { text: 'key [hidden]' })], 4, false)).toEqual([]);
  });
  it('a row at or before `after`, or an engine row, does not replace it', () => {
    expect(settle([p(1, 'yo', 3)], [row(3, 'message', { text: 'yo' }), row(4, 'engine')], 4, false)).toHaveLength(1);
  });
  it('two sends of the same text take two rows, never one or three', () => {
    const ps = [p(1, 'yo', 3), p(2, 'yo', 3)];
    expect(settle(ps, [row(4, 'message', { text: 'yo' })], 4, false).map((x) => x.id)).toEqual([2]);
    expect(settle(ps, [row(4, 'message', { text: 'yo' }), row(5, 'message', { text: 'yo' })], 5, false)).toEqual([]);
  });
  it('a queued card (a send during a reply) replaces it too', () => {
    expect(settle([p(1, 'more', 3)], [row(4, 'card_queued', { card: 'more' })], 4, false)).toEqual([]);
  });
  it('after the post answered OK it goes when the turn has ended and rows came; before that it stays', () => {
    const ok = p(1, 'yo', 3, { ok: true });
    expect(settle([ok], [], 3, true)).toHaveLength(1);
    expect(settle([ok], [row(4, 'engine')], 4, false)).toHaveLength(1);
    expect(settle([ok], [row(4, 'engine')], 4, true)).toEqual([]);
    expect(settle([p(1, 'yo', 3)], [row(4, 'engine')], 4, true)).toHaveLength(1);
  });
});

// W49 review 10: the rows of a chat replayed into reduceAll and feed(). The owner's real chat log is in his home folder, which a builder never reads,
// so this is the same shape built by hand: a message row, then the engine's rows.
describe('replay of a first message', () => {
  it('draws nothing until the user row arrives, then the message and the working line', () => {
    const s = { sessions: { s: { id: 's', rows: [], open: [], status: 'idle', lastSeq: 0, detached: [] } } } as unknown as State;
    const view = (st: State) => { const sess = st.sessions.s!; return feed(sess.rows, runView(sess), new Set(sess.open), true); };
    expect(view(s).pieces).toHaveLength(0);
    const after = reduceAll(s, [row(1, 'message', { text: 'yo' })], 1);
    expect(view(after).pieces.length).toBeGreaterThan(0);
    expect(view(after).pending).toBe(true);
  });
});
