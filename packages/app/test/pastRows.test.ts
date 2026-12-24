// W59: an open "Earlier version" is built once, not on every new row of the chat.
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { feed, type Feed as FeedData } from '../src/feed.js';
import { Feed } from '../src/FeedView.js';
import { FoldLine, type Fold } from '../src/replaced.js';
import { initial, reduceAll } from '../src/state.js';

// A tiny hook store (as in learned.test.ts), with a useMemo that keeps its value while the deps are the same.
const h = vi.hoisted(() => ({ memos: [] as Array<{ deps: unknown[]; v: unknown }>, i: 0 }));
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useRef: (v?: unknown) => ({ current: v }),
  useMemo: (f: () => unknown, deps: unknown[]) => {
    const k = h.i++;
    const was = h.memos[k];
    if (was && was.deps.every((d, i) => Object.is(d, deps[i]))) return was.v;
    h.memos[k] = { deps, v: f() };
    return h.memos[k]!.v;
  },
}));
vi.mock('../src/feed.js', async (orig) => ({
  ...(await orig<typeof import('../src/feed.js')>()),
  feed: vi.fn(() => ({ pieces: [], cards: new Map(), asked: new Set() })),
}));

type El = { type: any; props: Record<string, any> };
const flat = (n: ReactNode): El[] => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as El;
  const kids = el.props.children;   // a part of the feed draws its rows from a function, and only near the screen
  return [el, ...flat((el.type !== FoldLine && typeof kids === 'function' ? kids() : kids) as ReactNode)];
};

const row = (seq: number, text: string, more: Record<string, unknown> = {}): LogRow => ({ sessionId: 's', seq, ts: seq * 1000, type: 'message', data: { role: 'user', text, ...more } }) as LogRow;
const old = [row(1, 'one'), row(2, 'two')];
const now = row(9, 'again', { replaces: 1 });
const sess = reduceAll(initial(), [...old, now], Number.MAX_SAFE_INTEGER).sessions.s!;
const f = { pieces: [{ type: 'note', row: now }], cards: new Map(), asked: new Set() } as unknown as FeedData;

/** One draw of the Feed with its one fold open: the Feed, its fold line, and what the line holds. */
const draw = (rows: LogRow[]) => {
  h.i = 0;
  const folds: Fold[] = [{ from: 1, to: 9, rows: [...rows], messages: rows.length }];
  const tree = (Feed as (p: any) => ReactNode)({ f, sess, run: { phase: 'none' }, act: {}, thinking: {}, open: { 'cut:1': true }, onToggle: () => {}, onBlock: () => {}, folds, logRef: { current: null }, onScroll: () => {} });
  const line = flat(tree).find((e) => e.type === FoldLine)!;
  for (const e of flat((FoldLine as (p: any) => ReactNode)(line.props))) if (typeof e.type === 'function') e.type(e.props);
};

describe('the earlier version in the feed', () => {
  beforeEach(() => { h.memos = []; vi.mocked(feed).mockClear(); });

  it('is not built again for new fold objects of the same rows, and is for one more row', () => {
    draw(old);
    expect(feed).toHaveBeenCalledTimes(1);
    draw(old);
    expect(feed).toHaveBeenCalledTimes(1);
    draw([...old, row(3, 'three')]);
    expect(feed).toHaveBeenCalledTimes(2);
  });
});
