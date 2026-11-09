import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Actions, Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { render as renderDraft, type as draftType } from '../src/rows/draft.js';
import { render as renderMessage } from '../src/rows/message.js';
import { render as renderReceipt } from '../src/rows/receipt.js';
import { projectFirst } from '../src/MemoryPage.js';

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

describe('message: Make this a preference', () => {
  const msg = (data: Record<string, unknown>) => row('message', { text: 'x', ...data });
  it('shows with memoryOn, not with memoryOff, fromCards or a slash command', () => {
    const on = html(renderMessage(msg({ text: 'Use vitest' }), ctxOf({ memoryOn: true })));
    expect(on).toContain('>Make this a preference</button>');
    expect(on).toContain('data-grow="prefer"');
    expect(on).toContain('data-seq="7"');
    expect(html(renderMessage(msg({}), ctxOf({ memoryOn: false })))).not.toContain('preference');
    expect(html(renderMessage(msg({}), ctxOf()))).not.toContain('preference');
    expect(html(renderMessage(msg({ fromCards: true }), ctxOf({ memoryOn: true })))).not.toContain('preference');
    expect(html(renderMessage(msg({ text: '/compress' }), ctxOf({ memoryOn: true })))).not.toContain('preference');
  });
  it('a message Reins wrote (marked by) has no button, a user message does', () => {
    expect(html(renderMessage(msg({ by: 'reins' }), ctxOf({ memoryOn: true })))).not.toContain('preference');
    expect(html(renderMessage(msg({ by: 'reins', tags: [{ tag: 'read-only' }] }), ctxOf({ memoryOn: true })))).not.toContain('preference');
  });
  it('the click passes the first line cut to 300 and the seq', () => {
    const calls: Array<[string, number]> = [];
    const act: Actions = { ...plain, prefer: (t, s) => { calls.push([t, s]); } };
    buttons(renderMessage(msg({ text: 'first line\nsecond' }), ctxOf({ memoryOn: true }, act)))[0]!.props.onClick!();
    buttons(renderMessage(msg({ text: 'a'.repeat(400) }), ctxOf({ memoryOn: true }, act)))[0]!.props.onClick!();
    expect(calls).toEqual([['first line', 7], ['a'.repeat(300), 7]]);
    expect(() => buttons(renderMessage(msg({}), ctxOf({ memoryOn: true })))[0]!.props.onClick!()).not.toThrow();
  });
});

describe('draft row', () => {
  it('has type draft and says the playbook and the note words, each with a Review button', () => {
    expect(draftType).toBe('draft');
    const a = html(renderDraft(row('draft', { id: 'd_0123abcd', what: 'workflow', title: 'csv-export', by: 'auto' }), ctxOf()));
    expect(a).toContain('Saved as a draft playbook: csv-export.');
    expect(a).toContain('>Review</button>');
    expect(a).toContain('data-grow="draft"');
    expect(a).toContain('data-seq="7"');
    const b = html(renderDraft(row('draft', { id: 'd_0123abcd', what: 'note', title: 'T', by: 'agent', agent: 'a1' }), ctxOf()));
    expect(b).toContain('a1 proposed a note: T.');
    expect(b).toContain('>Review</button>');
  });
  it('the click calls act.openDraft with the id; with no member it does not throw', () => {
    const calls: string[] = [];
    const act: Actions = { ...plain, openDraft: (id) => { calls.push(id); } };
    const r = row('draft', { id: 'd_0123abcd', what: 'workflow', title: 'x', by: 'auto' });
    buttons(renderDraft(r, ctxOf({}, act)))[0]!.props.onClick!();
    expect(calls).toEqual(['d_0123abcd']);
    expect(() => buttons(renderDraft(r, ctxOf()))[0]!.props.onClick!()).not.toThrow();
  });
});

describe('Drafts folder default', () => {
  const s = (id: string, cwd: string) => ({ id, cwd });
  it('a parallel task worktree sorts after an open project folder; order is otherwise kept', () => {
    const list = [s('t', 'D:\\wt\\task-a'), s('p', 'D:/proj'), s('q', 'D:/other')];
    expect(projectFirst(list, ['d:/wt/task-a/']).map((x) => x.id)).toEqual(['p', 'q', 't']);
    expect(projectFirst(list, []).map((x) => x.id)).toEqual(['t', 'p', 'q']);
    expect(projectFirst([s('t', 'D:/wt/task-a')], ['D:/wt/task-a']).map((x) => x.id)).toEqual(['t']);
  });
});
