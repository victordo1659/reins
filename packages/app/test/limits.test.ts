// W59: Settings > Limits draws every limit a person can set, and an empty box is "no limit".
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get, put } from '../src/api.js';
import { LimitsBody } from '../src/settings/limits.js';

// A tiny hook store: state lives between draws, effects run on the first draw only.
const h = vi.hoisted(() => ({ states: [] as unknown[], i: 0, first: true }));
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  useState: (init: unknown) => {
    const k = h.i++;
    if (!(k in h.states)) h.states[k] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.states[k], (v: unknown) => { h.states[k] = typeof v === 'function' ? (v as (o: unknown) => unknown)(h.states[k]) : v; }];
  },
  useEffect: (f: () => void) => { if (h.first) f(); },
  useRef: (v?: unknown) => ({ current: v }),
}));
vi.mock('../src/api.js', () => ({
  get: vi.fn(), put: vi.fn(),
  ApiError: class extends Error { constructor(readonly status: number, message: string) { super(message); } },
}));
const { ApiError } = await import('../src/api.js');

type El = { type: unknown; props: Record<string, any> };
const flat = (n: ReactNode): El[] => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as El;
  return [el, ...flat(el.props.children as ReactNode), ...flat(el.props.more as ReactNode)];
};
const settle = () => new Promise((r) => setTimeout(r, 0));

const NONE: Record<string, unknown> = {
  chatCapUsd: 0, maxCallsPerTurn: 0, 'goal.rounds': 0, 'parallel.fixRounds': 3, 'jobs.fixTries': null, 'jobs.redirects': null,
  'cron.capUsd': 0, 'cron.dayUsd': 0, 'cron.maxMinutes': 0, 'cron.maxRunning': 0, 'bg.maxMinutes': 0, 'learn.dayMax': 0, 'learn.dayPasses': 0, 'learn.dayUsd': 0,
};
let stored: Record<string, unknown>;

beforeEach(() => {
  stored = { ...NONE };
  h.states = []; h.first = true;
  vi.mocked(get).mockReset().mockImplementation(async () => ({ ...stored }) as never);
  vi.mocked(put).mockReset().mockImplementation(async (_p, b) => { const { key, value } = b as { key: string; value: unknown }; stored[key] = value; return {} as never; });
});

const draw = () => { h.i = 0; const t = LimitsBody(); h.first = false; return t; };
const open = async () => { draw(); await settle(); return draw(); };
const inputs = (t: ReactNode) => flat(t).filter((e) => e.type === 'input');
const box = (label: string) => inputs(draw()).find((e) => e.props['aria-label'] === label)!;
const type = async (label: string, value: string) => {
  box(label).props.onChange({ target: { value } });
  box(label).props.onBlur({ target: { validity: {} } });
  await settle();
};

describe('Settings > Limits', () => {
  it('a limit that is none is an empty box that reads None; fix rounds shows its default 3', async () => {
    const all = inputs(await open());
    expect(all).toHaveLength(14);
    for (const e of all) {
      expect(e.props.placeholder, e.props['aria-label']).toBe('None');
      expect(e.props.value, e.props['aria-label']).toBe(e.props['aria-label'] === 'Fix rounds per parallel copy' ? '3' : '');
    }
  });

  it('emptying a box saves its none: 0, or null for the two job settings', async () => {
    stored = { ...NONE, chatCapUsd: 2, 'jobs.fixTries': 4, 'jobs.redirects': 1 };
    await open();
    await type('Dollars per chat', '');
    await type('Fix rounds per parallel copy', '');
    await type('Fix tries per task', '');
    await type('New directions per failed task', '');
    expect(vi.mocked(put).mock.calls.map((c) => c[1])).toEqual([
      { key: 'chatCapUsd', value: 0 }, { key: 'parallel.fixRounds', value: 0 }, { key: 'jobs.fixTries', value: null }, { key: 'jobs.redirects', value: null },
    ]);
    for (const label of ['Dollars per chat', 'Fix rounds per parallel copy', 'Fix tries per task']) expect(box(label).props.value, label).toBe('');
  });

  it('a typed 0 in fix tries is a real 0: saved and shown', async () => {
    await open();
    await type('Fix tries per task', '0');
    expect(put).toHaveBeenCalledWith('/api/restore/settings', { key: 'jobs.fixTries', value: 0 });
    expect(box('Fix tries per task').props.value).toBe('0');
  });

  it('a typed 0 in fix rounds is no limit, and the hint says so', async () => {
    const hints = flat(await open()).filter((e) => e.type === 'p').map((e) => e.props.children);
    expect(hints).toContain('3 unless you change it. Takes 1 to 10. Empty or 0 is no limit.');
    await type('Fix rounds per parallel copy', '0');
    expect(put).toHaveBeenCalledWith('/api/restore/settings', { key: 'parallel.fixRounds', value: 0 });
    expect(box('Fix rounds per parallel copy').props.value).toBe('');
  });

  it('the main view has the limits a person thinks of first; the two retry limits wait under More', async () => {
    const t = (await open()) as unknown as El;
    const labels = (n: ReactNode) => flat(n).filter((e) => e.type === 'input').map((e) => e.props['aria-label']);
    expect(labels(t.props.children as ReactNode)).toEqual(['Dollars per chat', 'Model calls per reply', 'Goal rounds', 'Fix rounds per parallel copy']);
    expect(labels(t.props.more as ReactNode).slice(0, 2)).toEqual(['Fix tries per task', 'New directions per failed task']);
  });

  it('the mouse wheel over a box takes the focus away first, so it changes nothing', async () => {
    for (const e of inputs(await open())) {
      const blur = vi.fn();
      e.props.onWheel?.({ currentTarget: { blur } });
      expect(blur, e.props['aria-label']).toHaveBeenCalled();
    }
  });

  it('a box holding text that is no number saves nothing', async () => {
    stored = { ...NONE, chatCapUsd: 2 };
    await open();
    box('Dollars per chat').props.onChange({ target: { value: '' } });
    box('Dollars per chat').props.onBlur({ target: { validity: { badInput: true } } });
    expect(put).not.toHaveBeenCalled();
  });

  it('dollars typed with a comma are read, not multiplied; an unclear amount saves nothing and says so', async () => {
    await open();
    expect(box('Dollars per chat').props.type).toBe('text');   // a number box would hand 0,50 over as 50
    await type('Dollars per chat', '0,50');
    expect(put).toHaveBeenLastCalledWith('/api/restore/settings', { key: 'chatCapUsd', value: 0.5 });
    vi.mocked(put).mockClear();
    await type('Dollars per chat', '1,000');
    expect(put).not.toHaveBeenCalled();
    expect(flat(draw()).find((e) => e.props.role === 'alert')!.props.children).toContain('Dollars per chat: Type dollars');
    expect(box('Dollars per chat').props.value).toBe('1,000');
  });

  it('a refused value shows the words of the server, and the box goes back', async () => {
    await open();
    vi.mocked(put).mockRejectedValue(new (ApiError as unknown as new (s: number, m: string) => Error)(400, 'jobs.fixTries does not take that value.'));
    await type('Fix tries per task', '11');
    const alert = flat(draw()).find((e) => e.props.role === 'alert')!;
    expect(alert.props.children).toBe('jobs.fixTries does not take that value.');
    expect(box('Fix tries per task').props.value).toBe('');
  });
});
