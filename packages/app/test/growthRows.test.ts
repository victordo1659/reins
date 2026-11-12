import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Actions, Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { alwaysOn, draftLine, render as renderDraft, type as draftType } from '../src/rows/draft.js';
import { render as renderMessage } from '../src/rows/message.js';
import { render as renderReceipt } from '../src/rows/receipt.js';
import { PreferencesTab } from '../src/PreferencesTab.js';
import { post, put } from '../src/api.js';

vi.mock('../src/api.js', async (orig) => ({ ...(await orig<typeof import('../src/api.js')>()), get: vi.fn(() => Promise.resolve({})), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})) }));

// Static markup runs no effects, so the tab never loads its rows: while loaded.on, the first state of a render (the rows) starts as an empty list, as the server answers when nothing is saved.
const loaded = vi.hoisted(() => ({ on: false, seen: 0 }));
vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  return { ...real, useState: ((init: unknown) => (loaded.on && loaded.seen++ === 0 ? real.useState([]) : real.useState(init))) as typeof real.useState };
});

const sess = { id: 's', cwd: '/w' } as Sess;
const plain = { answer: () => Promise.resolve(), resume: () => undefined };
const ctxOf = (extra: Partial<Ctx> = {}, act: Actions = plain): Ctx => ({ sess, act, ...extra });
const row = (type: string, data: unknown, runId?: string): LogRow => ({ sessionId: 's', seq: 7, ts: 1, ...(runId ? { runId } : {}), type, data });
const receipt = (status: string, runId: string | null = 'r1') => row('receipt', { workflow: 'w', status, totalTurns: 1, totalTimeMs: 1000, totalCostUsd: 0, verifyResults: { passed: 0, failed: 0 } }, runId ?? undefined);

// Buttons of the element tree as React made them (host elements only; a row keeps its buttons inline, not in a component).
type Btn = { props: { onClick?: () => void; [k: string]: unknown } };
const buttons = (node: ReactNode): Btn[] => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement(node)) return [];
  const p = node.props as { children?: ReactNode };
  return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
};
const html = (n: ReactNode) => renderToStaticMarkup(n as never);

describe('receipt: Save as playbook', () => {
  it('an ended run has the button with data-grow and the row seq; a running or paused run has none', () => {
    const h = html(renderReceipt(receipt('failed'), ctxOf()));
    expect(h).toContain('>Save as playbook</button>');
    expect(h).toContain('data-grow="save"');
    expect(h).toContain('data-seq="7"');
    expect(html(renderReceipt(receipt('running'), ctxOf()))).not.toContain('Save as playbook');
    expect(html(renderReceipt(receipt('paused'), ctxOf()))).not.toContain('Save as playbook');
  });
  it('a receipt without a run id has no button', () => {
    expect(html(renderReceipt(receipt('failed', null), ctxOf()))).not.toContain('Save as playbook');
  });
  it('the click calls act.saveRun with the run id; with no member it does not throw', () => {
    const calls: string[] = [];
    const act: Actions = { ...plain, saveRun: (id) => { calls.push(id); } };
    buttons(renderReceipt(receipt('failed'), ctxOf({}, act)))[0]!.props.onClick!();
    expect(calls).toEqual(['r1']);
    expect(() => buttons(renderReceipt(receipt('failed'), ctxOf()))[0]!.props.onClick!()).not.toThrow();
  });
});

describe('message row', () => {
  const msg = (data: Record<string, unknown>) => row('message', { text: 'x', ...data });
  it('a user message row has no button and no data-grow', () => {
    const h = html(renderMessage(msg({ text: 'Use vitest' }), { ...ctxOf(), memoryOn: true } as Ctx));
    expect(h).not.toContain('<button');
    expect(h).not.toContain('data-grow');
  });
  it('the message text and chips still show', () => {
    const h = html(renderMessage(msg({ text: 'Use vitest', fromCards: true }), ctxOf()));
    expect(h).toContain('Use vitest');
    expect(h).toContain('from your cards');
  });
});

describe('Preferences tab, nothing saved yet', () => {
  it('says to add one here or tell Reins in a chat, and has no "From your message" hint', () => {
    loaded.on = true; loaded.seen = 0;
    const h = html(createElement(PreferencesTab, { cwd: '/w' }));
    loaded.on = false;
    expect(h).toContain('No preferences yet. Add one here, or tell Reins in a chat (&quot;always ...&quot;).');
    expect(h).not.toContain('From your message');
  });
});

describe('draft row', () => {
  const D = { id: 'd_0123abcd', what: 'workflow' as const, title: 'csv-export', by: 'auto' as const };
  const reply = (state: string, target?: string) => ({ draft: { id: D.id, state } as never, ...(target ? { preview: { target } as never } : {}) });
  const hooks = (over: { openPlaybook?: (f: string) => void; refused?: string } = {}) => ({ accept: vi.fn<() => void>(), no: vi.fn<() => void>(), always: vi.fn<() => void>(), ...over });
  const names = (n: ReactNode) => buttons(n).map((b) => html(b.props.children as never));
  const click = (n: ReactNode, label: string) => buttons(n).find((b) => html(b.props.children as never) === label)!.props.onClick!();

  it('has type draft, no data-grow and no Review button', () => {
    expect(draftType).toBe('draft');
    const h = html(renderDraft(row('draft', D), ctxOf()));
    expect(h).toContain('Suggested playbook: csv-export.');
    expect(h).not.toContain('data-grow');
    expect(h).not.toContain('Review');
  });
  it('saved: says where it went and has Open, which calls act.openPlaybook with the file', () => {
    const open = vi.fn();
    const line = draftLine({ ...D, saved: '/w/.reins/workflows/csv-export.reins.md' }, undefined, hooks({ openPlaybook: open }));
    expect(html(line)).toContain('Saved as playbook csv-export.');
    expect(names(line)).toEqual(['Open']);
    click(line, 'Open');
    expect(open).toHaveBeenCalledWith('/w/.reins/workflows/csv-export.reins.md');
    expect(html(renderDraft(row('draft', { ...D, saved: '/f' }), ctxOf()))).toContain('Saved as playbook csv-export.');
  });
  it('open: Suggested playbook with Accept, No, Always, each calling its hook', () => {
    const h = hooks();
    const line = draftLine(D, reply('open'), h);
    expect(html(line)).toContain('Suggested playbook: csv-export.');
    expect(names(line)).toEqual(['Accept', 'No', 'Always']);
    click(line, 'Accept'); click(line, 'No'); click(line, 'Always');
    expect([h.accept.mock.calls.length, h.no.mock.calls.length, h.always.mock.calls.length]).toEqual([1, 1, 1]);
  });
  it('approved: Saved as playbook with Open on the preview target; discarded: Not saved; neither has Accept', () => {
    const open = vi.fn();
    const ok = draftLine(D, reply('approved', '/w/p.reins.md'), hooks({ openPlaybook: open }));
    expect(html(ok)).toContain('Saved as playbook csv-export.');
    expect(names(ok)).toEqual(['Open']);
    click(ok, 'Open');
    expect(open).toHaveBeenCalledWith('/w/p.reins.md');
    const no = draftLine(D, reply('discarded'), hooks());
    expect(html(no)).toContain('Not saved: csv-export.');
    expect(names(no)).toEqual([]);
  });
  it('gone, or not read yet: the suggestion words with no buttons; a refusal after Accept shows its words and keeps the buttons', () => {
    expect(names(draftLine(D, 'gone', hooks()))).toEqual([]);
    expect(html(draftLine(D, 'gone', hooks()))).toContain('Suggested playbook: csv-export.');
    expect(names(draftLine(D, undefined, hooks()))).toEqual([]);
    const refused = draftLine(D, reply('open'), hooks({ refused: 'A playbook with that name exists.' }));
    expect(html(refused)).toContain('A playbook with that name exists.');
    expect(names(refused)).toEqual(['Accept', 'No', 'Always']);
  });
  it('a chat suggestion row draws like a run row', () => {
    const chat = { id: D.id, what: 'workflow' as const, title: 'csv-export', by: 'auto' as const };
    expect(row('draft', chat).runId).toBeUndefined();
    const open = draftLine(chat, reply('open'), hooks());
    expect(html(open)).toContain('Suggested playbook: csv-export.');
    expect(names(open)).toEqual(['Accept', 'No', 'Always']);
    const saved = draftLine({ ...chat, saved: '/w/p.reins.md' }, reply('approved', '/w/p.reins.md'), hooks());
    expect(html(saved)).toContain('Saved as playbook csv-export.');
    expect(names(saved)).toEqual(['Open']);
    const no = draftLine(chat, reply('discarded'), hooks());
    expect(html(no)).toContain('Not saved: csv-export.');
    expect(names(no)).toEqual([]);
  });  it('an old note row is plain text with no button', () => {
    const line = draftLine({ id: 'd_0123abcd', what: 'note', title: 'T', by: 'agent', agent: 'a1' }, undefined, hooks());
    expect(html(line)).toContain('a1 proposed a note: T.');
    expect(names(line)).toEqual([]);
    expect(html(draftLine({ id: 'd_0123abcd', what: 'note', title: 'T', by: 'agent' }, undefined, hooks()))).toContain('The agent proposed a note: T.');
  });
  it('Always decides approved first, then sends the pinned PUT', async () => {
    const calls: string[] = [];
    vi.mocked(post).mockImplementationOnce(((u: string, b: unknown) => { calls.push(`post ${u} ${JSON.stringify(b)}`); return Promise.resolve({ draft: { state: 'approved' } }); }) as never);
    vi.mocked(put).mockImplementationOnce(((u: string, b: unknown) => { calls.push(`put ${u} ${JSON.stringify(b)}`); return Promise.resolve({}); }) as never);
    await alwaysOn('/w', 'd_0123abcd');
    expect(calls).toEqual(['post /api/drafts/d_0123abcd/decide {"cwd":"/w","to":"approved"}', 'put /api/drafts/settings {"key":"drafts.autoSave","value":true}']);
  });
  it('a refused decide sends no PUT (pair: an approved one sends one)', async () => {
    vi.mocked(put).mockClear();
    vi.mocked(post).mockRejectedValueOnce(new Error('A playbook with that name exists.'));
    await expect(alwaysOn('/w', 'd_0123abcd')).rejects.toThrow('A playbook with that name exists.');
    expect(put).toHaveBeenCalledTimes(0);
    vi.mocked(post).mockResolvedValueOnce({ draft: { state: 'open' } });
    await alwaysOn('/w', 'd_0123abcd');
    expect(put).toHaveBeenCalledTimes(0);
    vi.mocked(post).mockResolvedValueOnce({ draft: { state: 'approved' } });
    await alwaysOn('/w', 'd_0123abcd');
    expect(put).toHaveBeenCalledTimes(1);
  });
});
