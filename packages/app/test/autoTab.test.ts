import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerRow } from '@reins/server/growth-types.js';
import type { MemoryItem } from '@reins/server/mods/types.js';
import { get, post } from '../src/api.js';
import { AutoTab, AutoView, changeLine, topLine } from '../src/AutoTab.js';
import { AutoSettings, TRANSCRIPT_WORDS } from '../src/MemorySettings.js';
import { TAB_LINES } from '../src/MemoryPage.js';
import { clock } from '../src/rows/point.js';

// State never changes in these renders: the first render is the one shown. Effects run at once.
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined], useEffect: (f: () => void) => { f(); } }));
vi.mock('../src/api.js', () => ({ get: vi.fn(() => Promise.resolve({ changes: [], today: { calls: 0, usd: 0, usdCap: 0.2 }, on: true, items: [], more: false })), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})) }));

const AT = new Date(2026, 10, 11, 14, 2).getTime();
const tag = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const change = (o: Partial<LedgerRow>): LedgerRow => ({ seq: 4, at: AT, store: 'project' as never, op: 'write', id: 'p1', title: 'always use two decimals', by: 'auto', what: 'rule', ...o });
const item = (o: Partial<MemoryItem>): MemoryItem => ({ id: 'n1', kind: 'k', title: 'The API is v2', ...o }) as MemoryItem;
const today = { calls: 3, usd: 0.021, usdCap: 0.2 };
const view = (o: Partial<Parameters<typeof AutoView>[0]> = {}) => AutoView({ cwd: '/w', data: { changes: [], today, on: true }, items: [], onOpenNote: () => undefined, onChanged: () => undefined, ...o });
// Every element of a tree; a function component is called as React would.
const flat = (n: ReactNode): Array<{ type: unknown; props: Record<string, unknown> }> => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as { type: unknown; props: Record<string, unknown> };
  if (typeof el.type === 'function') return flat((el.type as (p: unknown) => ReactNode)(el.props));
  return [el, ...flat(el.props.children as ReactNode)];
};
const words = (n: ReactNode): string => (Array.isArray(n) ? n.map(words).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? words((n.props as { children?: ReactNode }).children) : '');
const button = (n: ReactNode, label: string) => flat(n).find((e) => e.type === 'button' && words(e.props.children as ReactNode) === label) as { props: { onClick: () => void } } | undefined;

beforeEach(() => { vi.mocked(get).mockClear(); vi.mocked(post).mockClear(); });

describe('the top line', () => {
  it('says what Reins keeps and today\'s checks and spend', () => {
    expect(topLine(today, true)).toBe('Reins keeps rules and facts you type, and a small note for each job that changes files. Today: 3 checks, $0.0210 of $0.20.');
  });
  it('one check is singular', () => expect(topLine({ ...today, calls: 1 }, true)).toContain('Today: 1 check, '));
  it('paused says until when', () => {
    expect(topLine({ ...today, pausedUntil: new Date(2026, 10, 11, 20, 15).getTime() }, true)).toBe('Reins keeps rules and facts you type, and a small note for each job that changes files. Paused until 20:15 after a failed check.');
  });
  it('off says so, and the lists still render (pair)', () => {
    expect(topLine(today, false)).toBe('Remembering automatically is off. Turn it on in Settings.');
    const off = tag(html(view({ data: { changes: [change({})], today, on: false }, items: [item({})] })));
    expect(off).toContain('Remembering automatically is off. Turn it on in Settings.');
    expect(off).toContain('always use two decimals');
    expect(off).toContain('The API is v2');
    expect(tag(html(view({ data: { changes: [change({})], today, on: true } })))).not.toContain('is off');
  });
});

describe('a change row', () => {
  it('reads kind, text and the time of the message', () => {
    expect(changeLine(change({}))).toBe(`Preference: "always use two decimals", from your message at ${clock(AT)}`);
    expect(changeLine(change({ what: 'told', title: 'the API is v2' }))).toBe(`Note: "the API is v2", from your message at ${clock(AT)}`);
    expect(changeLine(change({ what: 'job', title: 'Changed 3 files' }))).toBe(`Job note: "Changed 3 files", from the job at ${clock(AT)}`);
  });
  it('shows the replaced text, the Hidden tag on an undone row, and Undo and Edit for a preference', () => {
    const rows = [change({ seq: 5, id: 'p2', title: 'two decimals', replaced: 'p1' }), change({ seq: 4, undone: AT })];
    const t = tag(html(view({ data: { changes: rows, today, on: true } })));
    expect(t).toContain('replaces "always use two decimals"');
    expect(t).toContain('Hidden');
    const one = view({ data: { changes: [change({})], today, on: true } });
    expect(button(one, 'Undo')).toBeDefined();
    expect(button(one, 'Edit')).toBeDefined();
    expect(button(one, 'Open in Notes')).toBeUndefined();
    const hidden = view({ data: { changes: [change({ undone: AT })], today, on: true } });
    expect(button(hidden, 'Undo')).toBeUndefined();
  });
  it('a note has Open in Notes and no Edit', () => {
    const v = view({ data: { changes: [change({ what: 'told', id: 'n9' })], today, on: true } });
    expect(button(v, 'Open in Notes')).toBeDefined();
    expect(button(v, 'Edit')).toBeUndefined();
  });
  it('Open in Notes calls onOpenNote with the item id', () => {
    const onOpenNote = vi.fn();
    button(view({ data: { changes: [change({ what: 'told', id: 'n9' })], today, on: true }, onOpenNote }), 'Open in Notes')!.props.onClick();
    expect(onOpenNote).toHaveBeenCalledWith('n9');
  });
  it('Undo posts the ledger route with the folder', () => {
    button(view({ data: { changes: [change({ seq: 7 })], today, on: true } }), 'Undo')!.props.onClick();
    expect(post).toHaveBeenCalledWith('/api/memory/ledger/7/undo', { cwd: '/w' });
  });
});

describe('kept by the memory itself', () => {
  it('lists each item with its kind and a Hide button', () => {
    const t = tag(html(view({ items: [item({}), item({ id: 'n2', title: 'Other' })] })));
    expect(t).toContain('The API is v2');
    expect(t).toContain('Notes the memory program saved by itself from your chats. Reins sends them like any note. Hide archives one.');
    expect(button(view({ items: [item({})] }), 'Hide')).toBeDefined();
  });
  it('Hide on a memory item calls the hide route', () => {
    button(view({ items: [item({ id: 'n1' })] }), 'Hide')!.props.onClick();
    expect(post).toHaveBeenCalledWith('/api/memory/items/n1/hide', { cwd: '/w', hidden: true });
  });
  it('the second list reads by=memory', () => {
    AutoTab({ cwd: '/w x', onOpenNote: () => undefined });
    const urls = vi.mocked(get).mock.calls.map((c) => c[0]);
    expect(urls).toContain('/api/memory/auto?cwd=%2Fw%20x');
    expect(urls).toContain('/api/memory/items?cwd=%2Fw%20x&by=memory&limit=25');
  });
});

describe('Settings and the tab line', () => {
  const core = { auto: true, storeChats: true, autoCentsDay: 20, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6 };
  const out = tag(html(AutoSettings({ core, save: () => undefined })));
  it('shows the six controls and the words', () => {
    for (const w of ['Remember automatically', 'Write a note when a chat job changes files', 'Spend at most, per day (cents)', 'Wait between checks of one chat (minutes)', 'Longest message it reads (characters)', 'Pause after a failed check (hours)']) expect(out).toContain(w);
    expect(html(AutoSettings({ core, save: () => undefined }))).toMatch(/aria-label="Spend at most, per day \(cents\)"[^>]*value="20"|value="20"[^>]*aria-label="Spend at most, per day \(cents\)"/);
    expect(out).toContain("Reins reads the short messages you type, after a chat goes quiet, and keeps the sentences where you set a rule or state a fact about this project, word for word. Pasted text, code, quotes and logs are skipped. Each check goes to this chat's provider on its cheapest model. On a subscription plan, a check uses your plan's usage, which the cents limit does not measure.");
    expect(out).toContain("Where the installed program cannot skip it, it keeps its own copy of each check's prompt on this computer.");
    expect(TRANSCRIPT_WORDS).toBe("Where the installed program cannot skip it, it keeps its own copy of each check's prompt on this computer.");
  });
  it('contains no provider name', () => expect(out).not.toMatch(/claude|anthropic|openai|gemini/i));
  it('TAB_LINES has a line for every tab', () => {
    expect(Object.keys(TAB_LINES).sort()).toEqual(['auto', 'drafts', 'notes', 'preferences']);
    expect(TAB_LINES.auto).toBe('What Reins kept by itself from your chats and jobs. Undo hides one.');
  });
});
