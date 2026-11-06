import { describe, expect, it } from 'vitest';
import { problemOf, statusItems, STATUS_WORD } from '../src/shell.js';
import { UNKNOWN_TITLE } from '../src/unknown.js';

const caps = { midTurnSteer: 'none', preToolDeny: false, resume: false } as const;
const sess = (more: object = {}) => ({ status: 'idle', cost: 0.31, costUnknown: false, ...more }) as any;
const keys = (a: Array<{ key: string }>) => a.map((i) => i.key);

describe('the status bar', () => {
  it('has no session: only what the connection says', () => {
    expect(statusItems(undefined, false, {})).toEqual({ left: [], right: [] });
    expect(keys(statusItems(undefined, true, {}).right)).toEqual(['reconnecting']);
  });
  it('the Agents view has no session: the board totals fill the left, so the bar is never blank', () => {
    const { left } = statusItems(undefined, false, { totals: { need: 2, running: 1, spentToday: 0.5 } });
    expect(left.map((i) => i.text)).toEqual(['2 need you', '1 running', '$0.50 today']);
    expect(statusItems(undefined, false, { totals: { need: 0, running: 0, spentToday: 0 } }).left.map((i) => i.text)).toEqual(['Nothing needs you', 'None running', '$0.00 today']);
  });
  it('left: the status word with its data-status, then the context, then the cost', () => {
    const { left } = statusItems(sess({ status: 'running' }), false, { context: { text: 'Context 31k / 1M', title: 'the window' } });
    expect(keys(left)).toEqual(['status', 'context', 'cost']);
    expect(left[0]).toMatchObject({ text: STATUS_WORD.running, status: 'running' });
    expect(left[1]).toMatchObject({ text: 'Context 31k / 1M', title: 'the window' });
    expect(left[2]).toMatchObject({ text: '$0.3100', label: 'Session cost' });
  });
  it('the context item is left out when there is no figure', () => {
    expect(keys(statusItems(sess(), false, {}).left)).toEqual(['status', 'cost']);
  });
  it('a cost that leaves a reply out says so, in the figure and in the title', () => {
    const cost = statusItems(sess({ cost: 1, costUnknown: true }), false, {}).left.find((i) => i.key === 'cost')!;
    expect(cost.text).toBe('about $1.0000 so far, final cost unknown');
    expect(statusItems(sess({ cost: 0, costUnknown: true }), false, {}).left.find((i) => i.key === 'cost')!.text).toBe('about $0.0000 so far, final cost unknown');
    expect(statusItems(sess({ cost: 1 }), false, {}).left.find((i) => i.key === 'cost')!.text).toBe('$1.0000');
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
  const engines = [
    { id: 'a', installed: false, loggedIn: false, capabilities: caps, problems: ['a is broken', 'second'] },
    { id: 'b', installed: true, loggedIn: true, capabilities: caps, problems: [] },
    { id: 'c', installed: true, loggedIn: false, capabilities: caps, problems: [] },
  ];
  it('is the problems of the session\'s provider, joined', () => {
    expect(problemOf(engines, 'a')).toBe('a is broken second');
  });
  it('says so when the provider has no words of its own', () => {
    expect(problemOf(engines, 'c')).toBe('The engine is not ready.');
  });
  it('is nothing for a healthy, unknown or absent provider', () => {
    expect(problemOf(engines, 'b')).toBeUndefined();
    expect(problemOf(engines, 'zzz')).toBeUndefined();
    expect(problemOf(engines, undefined)).toBeUndefined();
  });
});
