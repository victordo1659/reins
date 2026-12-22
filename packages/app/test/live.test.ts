import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stream } from '../src/api.js';
import { listenLive, liveOf, liveStore } from '../src/live.js';
import { statusItems } from '../src/shell.js';
import { StatusBar } from '../src/StatusBar.js';
import { initial, reduceAll } from '../src/state.js';

let seq = 0;
const row = (type: string, data: object = {}, at?: number) => ({ seq: at ?? ++seq, sessionId: 's1', ts: 1000, type, data }) as any;
const ended = (cost: number, by?: string, at?: number) => row('turn_ended', { cost, ...(by ? { by } : {}) }, at);
const size = (used: number, step?: string, at?: number) => row('engine', { type: 'usage', model: 'm1', used, window: 1000, ...(step ? { step } : {}) }, at);
const live = (more: object = {}) => ({ chat: 's1', seq: 10, model: 'm1', cost: 0.24, used: 430, window: 1000, ...more });
const sessOf = (rows: any[]) => reduceAll(initial(), rows, 0).sessions.s1!;
/** The cost words the bar would show for these rows and this held figure. */
const costText = (rows: any[], l: object | undefined) => {
  const s = sessOf(rows);
  const f = liveOf(s.rows, l as any);
  return statusItems(s, false, f?.cost !== undefined ? { live: { cost: f.cost, ...(f.noCost ? { noCost: true as const } : {}) } } : {}).left.find((i) => i.key === 'cost')!.text;
};
const running = (at: number) => row('status', { status: 'running' }, at);

afterEach(() => { liveStore.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('liveOf', () => {
  it('holds the cost and the size while no newer saved row has replaced them', () => {
    expect(liveOf([ended(1, undefined, 5), size(100, undefined, 6)], live())).toEqual({ model: 'm1', cost: 0.24, used: 430, window: 1000 });
  });
  it('the final row hides the live cost and the total does not jump', () => {
    const before = [ended(1, undefined, 5), running(9)];
    expect(costText(before, live())).toBe('$1.24 so far');
    const after = [...before, ended(0.24, undefined, 11)];
    expect(liveOf(after, live())!.cost).toBeUndefined();
    expect(costText(after, live())).toBe('$1.24 + this reply');
    expect(liveOf([row('turn_failed', { error: 'x' }, 11)], live())!.cost).toBeUndefined();
  });
  it('a review or a learning cost row does not hide it', () => {
    expect(liveOf([ended(0.1, 'review', 11), ended(0.1, 'learn', 12)], live())!.cost).toBe(0.24);
  });
  it('a newer usage or compress row wins over the live size; a helper\'s row does not', () => {
    const compacted = row('engine', { type: 'compacted', trigger: 'auto', before: 900, after: 100 }, 11);
    expect(liveOf([compacted], live())!.used).toBeUndefined();
    expect(liveOf([compacted], live())!.cost).toBe(0.24);
    expect(liveOf([size(5, undefined, 11)], live())!.used).toBeUndefined();
    expect(liveOf([size(5, 'helper-1', 11)], live())!.used).toBe(430);
  });
  it('a figure left from the first message says nothing in the second', () => {
    const rows = [ended(1.24, undefined, 11), running(12)];
    expect(liveOf(rows, live({ noCost: true }))).toEqual({ model: 'm1', used: 430, window: 1000 });
    expect(costText(rows, live({ noCost: true }))).toBe('$1.24 + this reply');
  });
  it('a live call with no price reads as unknown, not as 0', () => {
    expect(costText([running(9)], live({ cost: 0, noCost: true }))).toBe('cost not reported');
    expect(costText([ended(1, undefined, 5), running(9)], live({ noCost: true }))).toBe('about $1.24 so far, final cost unknown');
  });
});

/** An EventSource stand-in: `say` sends one named event. */
class Source {
  on: Record<string, (m: { data: string }) => void> = {};
  constructor(readonly url = '') {}
  addEventListener(name: string, fn: (m: { data: string }) => void) { this.on[name] = fn; }
  say(data: object) { this.on.call!({ data: JSON.stringify(data) }); }
}

describe('the live store', () => {
  it('a call event is held by chat, after the row batch of 16 ms that came before it', () => {
    vi.useFakeTimers();
    const es = listenLive(new Source() as any) as unknown as Source;
    const heard: unknown[] = [];
    const off = liveStore.subscribe(() => heard.push(liveStore.get('s1')));
    let flushed = false;
    setTimeout(() => { flushed = liveStore.get('s1') === undefined; }, 16); // the app's row timer, started first
    es.say(live());
    expect(liveStore.get('s1')).toBeUndefined();
    vi.advanceTimersByTime(16);
    expect(flushed).toBe(true);
    expect(heard).toEqual([live()]);
    off();
  });
  it('a new stream starts with an empty map, and drops what the old one had on the way', () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', Source);
    const old = stream('') as unknown as Source;
    old.say(live());
    vi.advanceTimersByTime(16);
    old.say(live({ cost: 9 }));
    const next = stream('s1:4') as unknown as Source;
    expect(next.url).toContain('after=s1%3A4');
    expect(liveStore.get('s1')).toBeUndefined();
    vi.advanceTimersByTime(16);
    expect(liveStore.get('s1')).toBeUndefined();
    next.say(live({ cost: 0.5 }));
    vi.advanceTimersByTime(16);
    expect(liveStore.get('s1')!.cost).toBe(0.5);
  });
});

describe('the status bar with a live figure', () => {
  const html = (rows: any[]) => renderToStaticMarkup(createElement(StatusBar, { sess: sessOf(rows), providers: [], reconnecting: false }));
  const hold = () => {
    vi.useFakeTimers();
    (listenLive(new Source() as any) as unknown as Source).say(live());
    vi.advanceTimersByTime(16);
  };
  it('shows the live size and cost while the chat is busy', () => {
    hold();
    const out = html([size(100, undefined, 5), running(9)]);
    expect(out).toContain('Chat at least 43% full');
    expect(out).toContain('$0.240 so far');
  });
  it('an idle chat ignores a figure left behind', () => {
    hold();
    const out = html([size(100, undefined, 5), row('status', { status: 'idle' }, 9)]);
    expect(out).toContain('Chat 10% full');
    expect(out).not.toContain('so far');
  });
});
