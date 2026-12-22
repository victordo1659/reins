import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { get, post, put } from '../src/api.js';
import { LearnLine } from '../src/LearnLine.js';
import { when } from '../../server/src/learn-words.js';
import { LearnedList, LearningSettings } from '../src/LearnedList.js';
import { MemoryPage } from '../src/MemoryPage.js';
import { PageSection } from '../src/parts.js';
import { render } from '../src/rows/note.js';
import type { Ctx } from '../src/rows.js';
import { SkillLine } from '../src/SkillLine.js';
import type { Sess } from '../src/state.js';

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
  get: vi.fn(), post: vi.fn(), put: vi.fn(),
  ApiError: class extends Error { constructor(readonly status: number, message: string) { super(message); } },
}));
const { ApiError } = await import('../src/api.js');
const refuse = (words: string) => new (ApiError as unknown as new (s: number, m: string) => Error)(409, words);

type El = { type: unknown; props: Record<string, any> };
const flat = (n: ReactNode): El[] => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as El;
  return [el, ...flat(el.props.children as ReactNode)];
};
const words = (n: ReactNode): string => (Array.isArray(n) ? n.map(words).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? words((n.props as { children?: ReactNode }).children) : '');
const buttons = (n: ReactNode, label: string) => flat(n).filter((e) => e.type === 'button' && words(e.props.children) === label);
const mount = (c: () => ReactNode) => {
  h.states = []; h.first = true;
  return () => { h.i = 0; const t = c(); h.first = false; return t; };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.mocked(get).mockReset().mockResolvedValue({});
  vi.mocked(post).mockReset().mockResolvedValue({});
  vi.mocked(put).mockReset().mockResolvedValue({});
});

const at = new Date(2025, 0, 2, 9, 30).getTime();
const change = (over: Record<string, unknown> = {}) => ({
  v: 1, id: 'l_3f9a2c1d', code: '3f9a', at, kind: 'memory', by: 'learn', what: 'a rule in About you: "Use pnpm."',
  why: { signal: 'model', quote: 'no man, pnpm' }, chat: { session: 's', seq: 5 }, undoable: true, ...over,
});

describe('when', () => {
  it('says Today for today and the month for another day', () => {
    expect(when(at, at)).toBe('Today 09:30');
    expect(when(at, at + 3 * 86_400_000)).toBe('Jan 02 09:30');
  });
});

describe('What Reins learned', () => {
  it('draws when, what, Why, Undo and the elsewhere line; a knowl line has no Undo', async () => {
    vi.mocked(get).mockResolvedValue({ changes: [change(), change({ id: 'l_k', kind: 'note', by: 'agent', what: 'a note', undoable: false })] });
    const draw = mount(LearnedList);
    draw(); await settle();
    const t = draw();
    const out = words(t);
    expect(flat(t).some((e) => e.type === PageSection && e.props.title === 'What Reins learned')).toBe(true);
    for (const w of ['Why: you said "no man, pnpm"', '(undo on the Memory page)']) expect(out).toContain(w);
    const first = words(flat(t).find((e) => e.type === 'li') as never);
    expect(first).toContain('Jan 02 09:30');
    expect(first).toContain('a rule in About you: "Use pnpm."');
    expect(out).not.toContain('Memory changes made elsewhere are in the sections above.');
    expect(buttons(t, 'Undo')).toHaveLength(1);
    expect(get).toHaveBeenCalledWith('/api/learned?limit=50');
  });
  it('Undo posts to the learned route, then the row reads Undone', async () => {
    vi.mocked(get).mockResolvedValueOnce({ changes: [change()] }).mockResolvedValueOnce({ changes: [change({ undone: at })] });
    const draw = mount(LearnedList);
    draw(); await settle();
    buttons(draw(), 'Undo')[0]!.props.onClick(); await settle();
    expect(post).toHaveBeenCalledWith('/api/learned/l_3f9a2c1d/undo');
    const t = draw();
    expect(words(t)).toContain('Undone Jan 02 09:30');
    expect(buttons(t, 'Undo')).toHaveLength(0);
  });
  it('a 409 shows its words under the row', async () => {
    vi.mocked(get).mockResolvedValue({ changes: [change()] });
    vi.mocked(post).mockRejectedValue(refuse('The rule changed after Reins saved it, so it was left as it is.'));
    const draw = mount(LearnedList);
    draw(); await settle();
    buttons(draw(), 'Undo')[0]!.props.onClick(); await settle();
    const t = draw();
    expect(words(flat(t).find((e) => e.props.role === 'alert') as never)).toContain('The rule changed after Reins saved it');
    expect(buttons(t, 'Undo')).toHaveLength(1);
  });
  it('the empty words', async () => {
    vi.mocked(get).mockResolvedValue({ changes: [] });
    const draw = mount(LearnedList);
    draw(); await settle();
    const t = draw(), out = words(t);
    expect(flat(t).map((e) => (e.props as { words?: string }).words)).toContain('Nothing yet. When you correct Reins, what it learns shows here.');
    expect(out).not.toContain('elsewhere');
  });
});

describe('the Learning group', () => {
  const values = { 'learn.on': true, 'learn.dayMax': 5, 'learn.dayPasses': 20, 'learn.dayUsd': 0.5 };
  it('reads the four settings and writes each through the settings route', async () => {
    vi.mocked(get).mockResolvedValue(values);
    const draw = mount(LearningSettings);
    draw(); await settle();
    const t = draw();
    expect(get).toHaveBeenCalledWith('/api/restore/settings');
    const out = words(t);
    for (const w of ['Learning', 'Learn from my corrections', 'After a chat, a small model reads only your messages and saves what you want done differently. It tells you in the chat, with Undo.', 'Most lessons a day (0 is no limit)', 'Most lesson checks a day (0 is no limit)', 'Most spend a day in $ (0 is no limit)']) expect(out).toContain(w);
    const inputs = flat(t).filter((e) => e.type === 'input');
    expect(inputs.map((e) => e.props.checked ?? e.props.value)).toEqual([true, '5', '20', '0.5']);
    inputs[0]!.props.onChange({ target: { checked: false } });
    for (const [n, v] of [[1, '7'], [2, '30'], [3, '1.5']] as const) {
      flat(draw()).filter((e) => e.type === 'input')[n]!.props.onChange({ target: { value: v } });
      flat(draw()).filter((e) => e.type === 'input')[n]!.props.onBlur();
    }
    await settle();
    expect(vi.mocked(put).mock.calls).toEqual([
      ['/api/restore/settings', { key: 'learn.on', value: false }], ['/api/restore/settings', { key: 'learn.dayMax', value: 7 }],
      ['/api/restore/settings', { key: 'learn.dayPasses', value: 30 }], ['/api/restore/settings', { key: 'learn.dayUsd', value: 1.5 }],
    ]);
  });
  it('an emptied number box is not saved', async () => {
    vi.mocked(get).mockResolvedValue(values);
    const draw = mount(LearningSettings);
    draw(); await settle();
    flat(draw()).filter((e) => e.type === 'input')[3]!.props.onChange({ target: { value: '' } });
    flat(draw()).filter((e) => e.type === 'input')[3]!.props.onBlur();
    expect(put).not.toHaveBeenCalled();
  });
  it('the Memory page holds the list; the group moved to Settings', () => {
    const t = mount(() => MemoryPage({ sessions: [], onSettings: () => undefined, onOpen: () => undefined, detail: null, onDetail: () => undefined }))();
    const types = flat(t).map((e) => e.type);
    expect(types).toContain(LearnedList);
    expect(types).not.toContain(LearningSettings);
  });
});

const row = (seq: number, data: Record<string, unknown>): LogRow => ({ sessionId: 's', seq, ts: 1, runId: 'r', type: 'note', data });
const sessOf = (...rows: LogRow[]) => ({ id: 's', cwd: '/w', rows }) as unknown as Sess;
const drawn = (r: LogRow) => render(r, { sess: sessOf(r), act: {} } as unknown as Ctx) as unknown as El;

describe('the chat line', () => {
  const note = row(3, { text: 'Learned a rule in About you: "Use pnpm." (Undo: /learned 3f9a)', learn: 'l_3f9a2c1d' });
  it('a note with learn draws LearnLine: the text without the code tail, plus Undo', async () => {
    expect(drawn(note).type).toBe(LearnLine);
    const draw = mount(() => LearnLine({ row: note, sess: sessOf(note) }));
    const t = draw();
    expect(words(t)).toContain('Learned a rule in About you: "Use pnpm."');
    expect(words(t)).not.toContain('/learned');
    buttons(t, 'Undo')[0]!.props.onClick(); await settle();
    expect(post).toHaveBeenCalledWith('/api/learned/l_3f9a2c1d/undo');
    expect(words(draw())).toContain('(undone)');
  });
  it('an undo already in the log reads (undone); a refusal shows its words', async () => {
    const after = mount(() => LearnLine({ row: note, sess: sessOf(note, row(4, { text: 'Undone: x.', undid: 3 })) }))();
    expect(words(after)).toContain('(undone)');
    expect(buttons(after, 'Undo')).toHaveLength(0);
    vi.mocked(post).mockRejectedValue(refuse('This change is undone already.'));
    const draw = mount(() => LearnLine({ row: note, sess: sessOf(note) }));
    buttons(draw(), 'Undo')[0]!.props.onClick(); await settle();
    expect(words(draw())).toContain('This change is undone already.');
  });
  const skill = (over: Record<string, unknown>) => row(7, { text: 't', skill: 'release-notes', action: 'patch', file: 'SKILL.md', sha: 'x', backup: 'b', ...over });
  it('a skill saved by learn draws SkillLine with the lead Learned', () => {
    const el = drawn(skill({ by: 'learn', learn: 'l_a' }));
    expect(el.type).toBe(SkillLine);
    expect(el.props.lead).toBe('Learned: ');
    expect(drawn(skill({ learn: 'l_a' })).props.lead).toBeUndefined();
  });
  it('SkillLine with learn undoes through the learned route', async () => {
    const r = skill({ by: 'learn', learn: 'l_a' });
    buttons(mount(() => SkillLine({ row: r, sess: sessOf(r) }))(), 'Undo')[0]!.props.onClick(); await settle();
    expect(post).toHaveBeenCalledWith('/api/learned/l_a/undo', {});
  });
  it('guard: SkillLine without learn posts to the old route', async () => {
    const r = skill({});
    buttons(mount(() => SkillLine({ row: r, sess: sessOf(r) }))(), 'Undo')[0]!.props.onClick(); await settle();
    expect(post).toHaveBeenCalledWith('/api/sessions/s/skill', { seq: 7 });
  });
});
