import { describe, expect, it } from 'vitest';
import { problemOf, statusItems, STATUS_WORD } from '../src/shell.js';
import { UNKNOWN_TITLE } from '../src/unknown.js';

const sess = (more: object = {}) => ({ status: 'idle', cost: 0.31, costUnknown: false, ...more }) as any;
const keys = (a: Array<{ key: string }>) => a.map((i) => i.key);

describe('the status bar', () => {
  it('has no session: only what the connection says', () => {
    expect(statusItems(undefined, false, {})).toEqual({ left: [], right: [] });
    expect(keys(statusItems(undefined, true, {}).right)).toEqual(['reconnecting']);
  });
  it('the Agents view has no session: the board totals fill the left, so the bar is never blank', () => {
    const { left } = statusItems(undefined, false, { totals: { need: 2, running: 1, spentToday: 0.5 } });
    expect(left.map((i) => i.text)).toEqual(['2 need you', '1 running', '$0.500 today']);
    expect(statusItems(undefined, false, { totals: { need: 0, running: 0, spentToday: 0 } }).left.map((i) => i.text)).toEqual(['Nothing needs you', 'None running', '$0.000 today']);
  });
  it('left: the status word with its data-status, then the context, then the cost', () => {
    const { left } = statusItems(sess({ status: 'running' }), false, { context: { text: 'Context 31k / 1M', title: 'the window' } });
    expect(keys(left)).toEqual(['status', 'context', 'cost']);
    expect(left[0]).toMatchObject({ text: STATUS_WORD.running, status: 'running' });
    expect(left[1]).toMatchObject({ text: 'Context 31k / 1M', title: 'the window' });
    expect(left[2]).toMatchObject({ text: '$0.310 + this reply', label: 'Chat cost' });
  });
  it('a waiting chat that is on screen has no status word: the question is in front of the person', () => {
    const left = (status: string, onScreen?: boolean) => keys(statusItems(sess({ status }), false, onScreen === undefined ? {} : { onScreen }).left);
    expect(left('waiting', true)).toEqual(['cost']);
    expect(left('waiting', false)).toEqual(['status', 'cost']);
    expect(left('waiting')).toEqual(['status', 'cost']);
    expect(left('running', true)).toEqual(['status', 'cost']);
  });
  it('while busy the cost says the reply is not in it yet; idle it is the plain figure', () => {
    const cost = (s: object) => statusItems(sess(s), false, {}).left.find((i) => i.key === 'cost')!;
    expect(cost({ status: 'running', cost: 0 }).text).toBe('Cost shows after this reply');
    expect(cost({ status: 'waiting', cost: 1 }).text).toBe('$1.00 + this reply');
    expect(cost({ status: 'idle', cost: 1 }).text).toBe('$1.00');
    expect(cost({ status: 'idle', cost: 1 }).title).toBeUndefined();
    expect(cost({ status: 'running', cost: 1 }).title).toBe("Reins adds a reply's cost when the reply ends.");
    expect(cost({ status: 'running', cost: 0, costUnknown: true }).text).toBe('cost not reported');
    expect(cost({ status: 'running', cost: 1, costUnknown: true }).text).toBe('about $1.00 so far, final cost unknown');
  });
  it('a live cost is added to the saved one and says "so far"; idle it is ignored', () => {
    const cost = (s: object, live: { cost: number; noCost?: true }) => statusItems(sess(s), false, { live }).left.find((i) => i.key === 'cost')!;
    expect(cost({ status: 'running', cost: 1 }, { cost: 0.24 })).toMatchObject({ text: '$1.24 so far', title: 'What this chat has cost so far. The reply is still going.' });
    expect(cost({ status: 'waiting', cost: 0 }, { cost: 0.01 }).text).toBe('$0.010 so far');
    expect(cost({ status: 'running', cost: 1 }, { cost: 0.24, noCost: true })).toMatchObject({ text: 'about $1.24 so far, final cost unknown', title: UNKNOWN_TITLE });
    expect(cost({ status: 'running', cost: 1, costUnknown: true }, { cost: 0.24 }).text).toBe('about $1.24 so far, final cost unknown');
    expect(cost({ status: 'running', cost: 0 }, { cost: 0, noCost: true }).text).toBe('cost not reported');
    expect(cost({ status: 'idle', cost: 1 }, { cost: 0.24 }).text).toBe('$1.00');
  });
  it('the context item is left out when there is no figure', () => {
    expect(keys(statusItems(sess(), false, {}).left)).toEqual(['status', 'cost']);
  });
  it('a cost that leaves a reply out says so, in the figure and in the title', () => {
    const cost = statusItems(sess({ cost: 1, costUnknown: true }), false, {}).left.find((i) => i.key === 'cost')!;
    expect(cost.text).toBe('about $1.00 so far, final cost unknown');
    expect(statusItems(sess({ cost: 0, costUnknown: true }), false, {}).left.find((i) => i.key === 'cost')!.text).toBe('cost not reported');
    expect(statusItems(sess({ cost: 1 }), false, {}).left.find((i) => i.key === 'cost')!.text).toBe('$1.00');
    expect(cost.title).toBe(UNKNOWN_TITLE);
  });
  it('right: reconnecting first, the model last, each only when there is something to say', () => {
    expect(keys(statusItems(sess(), true, { model: 'Sonnet' }).right)).toEqual(['reconnecting', 'model']);
    expect(statusItems(sess(), false, { model: 'Sonnet' }).right).toEqual([{ key: 'model', text: 'Sonnet' }]);
    expect(statusItems(sess(), false, {}).right).toEqual([]);
  });
  it('every status has a word', () => {
    for (const s of ['idle', 'running', 'waiting', 'closed']) expect(STATUS_WORD[s]).toBeTruthy();
  });
});

describe('the provider problem', () => {
  const providers = [
    { id: 'a', ready: false, words: 'a is broken second' },
    { id: 'b', ready: true, words: 'ready' },
    { id: 'c', ready: false, words: 'The engine is not ready.' },
  ];
  it('is the words the server gave for the session\'s provider', () => {
    expect(problemOf(providers, 'a')).toBe('a is broken second');
    expect(problemOf(providers, 'c')).toBe('The engine is not ready.');
  });
  it('is nothing for a ready, unknown or absent provider', () => {
    expect(problemOf(providers, 'b')).toBeUndefined();
    expect(problemOf(providers, 'zzz')).toBeUndefined();
    expect(problemOf(providers, undefined)).toBeUndefined();
  });
});
