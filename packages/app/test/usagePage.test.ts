import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sums, UsageReport } from '@reins/server/usage-types.js';
import type { Sess } from '../src/state.js';

const asked: string[] = [];
let answer: (path: string) => Promise<unknown> = async () => ({});
vi.mock('../src/api.js', () => ({ get: (path: string) => { asked.push(path); return answer(path); } }));

import { Grow } from '../src/parts.js';
import { makeLoader, UsageView, type UsageState } from '../src/UsagePage.js';

beforeEach(() => { asked.length = 0; });
afterEach(() => { vi.useRealTimers(); });

const sums = (o: Partial<Sums> = {}): Sums => ({ calls: 1, input: 1000, output: 0, cacheRead: 0, cacheWrite: 0, cost: 1, noTokens: 0, noCost: 0, ...o });
const report = (o: Partial<UsageReport> = {}): UsageReport => ({
  from: '2026-12-16', to: '2026-12-22',
  days: [{ ...sums({ input: 20_000_000 }), day: '2026-12-20', model: 'a', label: 'Model A' }, { ...sums({ input: 3000, cost: 0, noCost: 1 }), day: '2026-12-21', model: 'b', label: 'Model B' }],
  who: [{ ...sums(), who: 'chat', label: 'Your chats' }, { ...sums({ calls: 0, input: 0, cost: 0 }), who: 'learn', label: 'Learning' }],
  chats: [{ ...sums(), chat: 'c1' }, { ...sums(), chat: 'gone' }, { ...sums(), chat: null, who: 'step' }, { ...sums(), chat: null, who: 'other' }],
  chatCount: 2, unsure: 0, unread: 0, ...o,
});
const chats = { c1: { id: 'c1', rows: [], explicitTitle: 'Fix the shop' } as unknown as Sess };
const props = (state: UsageState, o: Record<string, unknown> = {}) => ({ state, days: state.days, chats, now: 0, onDays: () => {}, onRetry: () => {}, onOpen: () => {}, onBack: () => {}, ...o });
const draw = (state: UsageState) => renderToStaticMarkup(createElement(UsageView, props(state)));
const words = (h: string) => h.replace(/<button[^>]*aria-pressed[^>]*>[^<]*<\/button>/g, '').replace(/<[^>]+>/g, ' ');

type El = ReactElement<{ children?: ReactNode; onClick?: () => void }>;
/** Every element of a tree, with the hook-free components called. */
function all(node: ReactNode): El[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement(node)) return [];
  const el = node as El;
  if (el.type === Grow) return all(el.props.children);   // it has hooks, and nothing here is long
  if (typeof el.type === 'function') return all((el.type as (p: unknown) => ReactNode)(el.props));
  return [el, ...all(el.props.children)];
}
const button = (tree: El[], name: string) => tree.find((e) => e.type === 'button' && e.props.children === name);

describe('the words of each state', () => {
  it('loading shows no zeros', () => {
    const h = draw({ days: 30 });
    expect(h).toContain('Loading…');
    expect(words(h)).not.toMatch(/0/);
  });
  it('failed with nothing shown: plain words, Try again, no totals, no digit 0', () => {
    const h = draw({ days: 30, failed: true });
    expect(h).toContain('Reins could not read your usage.');
    expect(h).toContain('>Try again<');
    expect(h).not.toContain('Tokens');
    expect(words(h)).not.toMatch(/0/);
  });
  it('failed with numbers already shown: the numbers stay with a warning', () => {
    const h = draw({ days: 7, report: report(), failed: true });
    expect(h).toContain('These numbers may be old. Reins could not read the new ones.');
    expect(h).toContain('>Try again<');
    expect(h).toContain('Fix the shop');
  });
  it('empty: says so, with no totals or graph', () => {
    const h = draw({ days: 30, report: report({ days: [], chats: [], chatCount: 0 }) });
    expect(h).toContain('No model calls in the last 30 days.');
    expect(h).not.toContain('role="img"');
    expect(h).not.toContain('<table');
  });
  it('while older chats are counted it says how far it is, and does not say there are no calls', () => {
    const h = draw({ days: 30, report: report({ days: [], filling: { done: 40, total: 119 } }) });
    expect(h).toContain('Still counting older chats: 40 of 119. The numbers will go up.');
    expect(h).not.toContain('No model calls');
  });
  it('the pressed range is marked', () => {
    expect(draw({ days: 30 })).toContain('aria-pressed="true">30 days<');
    expect(draw({ days: 30 })).toContain('aria-pressed="false">7 days<');
  });
});

describe('the numbers', () => {
  const h = draw({ days: 7, report: report() });
  it('totals, who, models and the note about prices', () => {
    for (const w of ['At least $1.00', 'Cost is what the tokens would cost at API prices. With a subscription you do not pay this amount.', 'Your chats', 'Model A', 'Model B', 'Not known', '1 call has no known price']) expect(h).toContain(w);
  });
  it('who used it leaves out a row with no calls', () => {
    expect(h).toContain('>Your chats</td>');
    expect(h).not.toContain('Learning');
  });
  it('the graph is an image with a summary, and every number of it is in its table', () => {
    expect(h).toMatch(/role="img" aria-label="Tokens per day, last 7 days\. [^"]*20M/);
    expect(h).toContain('<summary>Show as a table</summary>');
    const table = h.split('<summary>Show as a table</summary>')[1]!.split('</table>')[0]!;
    const rows = table.split('<tr>');
    const tips = [...h.matchAll(/<div class="usage-col" title="([^"]*)"/g)].map((m) => m[1]!);
    expect(tips).toHaveLength(7);
    for (const tip of tips) {
      const [d, ...lines] = tip.split(/\n|&#10;/);
      const row = rows.find((r) => r.includes(`>${d}<`))!;
      for (const line of lines) for (const figure of line.slice(line.indexOf(': ') + 2).split(', ')) expect(row, `${d} ${line}`).toContain(`>${figure}<`);
    }
    for (const w of ['>0<', '>10M<', '>20M<']) expect(h).toContain(w);
  });
  it('a deleted chat and no chat are not buttons', () => {
    expect(h).toContain('>Fix the shop</button>');
    for (const w of ['Deleted chat', 'From the command line', 'Not known']) expect(h).toContain(`>${w}</td>`);
  });
  it('a row opens its chat, and Try again asks again', () => {
    const onOpen = vi.fn();
    const onRetry = vi.fn();
    const onDays = vi.fn();
    button(all(createElement(UsageView, props({ days: 7, report: report() }, { onOpen, onDays }))), 'Fix the shop')!.props.onClick!();
    expect(onOpen).toHaveBeenCalledWith('c1');
    const failed = all(createElement(UsageView, props({ days: 7, failed: true }, { onRetry, onDays })));
    button(failed, 'Try again')!.props.onClick!();
    expect(onRetry).toHaveBeenCalledOnce();
    failed.find((e) => e.type === 'button' && [e.props.children].flat().join('') === '90 days')!.props.onClick!();
    expect(onDays).toHaveBeenCalledWith(90);
  });
});

describe('reading', () => {
  const run = () => { const seen: UsageState[] = []; return { seen, loader: makeLoader((s) => seen.push(s)) }; };
  const tick = () => vi.advanceTimersByTimeAsync(0);

  it('asks for the days, and keeps the raw error off the page', async () => {
    vi.useFakeTimers();
    answer = async () => { throw new Error('SQLITE_BUSY secret'); };
    const { seen, loader } = run();
    loader.load(30);
    await tick();
    expect(asked).toEqual(['/api/usage?days=30']);
    expect(seen.at(-1)).toEqual({ days: 30, failed: true });
    expect(draw(seen.at(-1)!)).not.toContain('SQLITE');
    answer = async () => report();
    loader.load(30);
    await tick();
    expect(asked).toHaveLength(2);
    expect(seen.at(-1)).toEqual({ days: 30, report: report() });
  });
  it('drops an answer that comes back after a newer question', async () => {
    vi.useFakeTimers();
    let late!: (r: UsageReport) => void;
    answer = () => new Promise((done) => { late = done; });
    const { seen, loader } = run();
    loader.load(30);
    answer = async () => report({ chatCount: 7 });
    loader.load(7);
    await tick();
    late(report({ chatCount: 30 }));
    await tick();
    expect(seen.at(-1)).toEqual({ days: 7, report: report({ chatCount: 7 }) });
  });
  it('reads every 2 s only while older chats are counted, keeps the numbers when a read fails, and stops', async () => {
    vi.useFakeTimers();
    const filling = report({ filling: { done: 1, total: 2 } });
    answer = async () => filling;
    const { seen, loader } = run();
    loader.load(30);
    await tick();
    await vi.advanceTimersByTimeAsync(2000);
    expect(asked).toHaveLength(2);
    answer = async () => { throw new Error('no'); };
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen.at(-1)).toEqual({ days: 30, report: filling, failed: true });
    answer = async () => report();
    loader.load(30);
    await tick();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toHaveLength(4);
    answer = async () => filling;
    loader.load(30);
    await tick();
    loader.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toHaveLength(5);
  });
});
