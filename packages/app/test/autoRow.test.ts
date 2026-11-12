import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Actions, Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { post } from '../src/api.js';
import { render, type } from '../src/rows/auto.js';
import { clock } from '../src/rows/point.js';

vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined] }));
vi.mock('../src/api.js', () => ({ post: vi.fn(() => Promise.resolve({})) }));

const act: Actions = { answer: () => Promise.resolve(), resume: () => undefined };
const ctx = { sess: { id: 's', cwd: '/w' } as Sess, act } as Ctx;
const AT = new Date(2026, 10, 11, 14, 2).getTime();
const row = (data: object): LogRow => ({ sessionId: 's', seq: 9, ts: AT, type: 'auto', data });
const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const text = (d: object) => html(render(row(d), ctx)).replace(/<[^>]*>/g, '').replace(/&quot;/g, '"');
// The buttons of the element tree; a function component is called as React would (useState is mocked above, so its first render is the one shown).
const undoOf = (d: object) => {
  const find = (n: ReactNode): ReactNode[] => {
    if (Array.isArray(n)) return n.flatMap(find);
    if (!isValidElement(n)) return [];
    if (typeof n.type === 'function') return find((n.type as (p: unknown) => ReactNode)(n.props));
    return [...(n.type === 'button' ? [n] : []), ...find((n.props as { children?: ReactNode }).children)];
  };
  return find(render(row(d), ctx))[0] as { props: { onClick: () => void; title: string } } | undefined;
};

beforeEach(() => vi.mocked(post).mockClear());

describe('the automatic memory row', () => {
  it('is the auto row type', () => expect(type).toBe('auto'));
  it('a kept rule reads time, Remembered, the text, (preference) and Undo', () => {
    expect(text({ at: AT, seq: 3, what: 'rule', title: 'always use two decimals' })).toBe(`${clock(AT)} Remembered: "always use two decimals" (preference) Undo`);
  });
  it('a told fact reads (note)', () => {
    expect(text({ at: AT, seq: 3, what: 'told', title: 'the API is v2' })).toContain('(note)');
  });
  it('a replacement is named', () => {
    expect(text({ at: AT, seq: 3, what: 'rule', title: 'two decimals', replacedTitle: 'use one decimal' })).toContain('replaces "use one decimal"');
  });
  it('the refusal words row has no Undo, and a kept row has one', () => {
    const t = text({ at: AT, words: 'Not remembered: it looked like a secret.' });
    expect(t).toBe(`${clock(AT)} Not remembered: it looked like a secret.`);
    expect(undoOf({ at: AT, words: 'x' })).toBeUndefined();
    expect(undoOf({ at: AT, seq: 3, what: 'rule', title: 't' })).toBeDefined();
  });
  it('the calm line shows its words', () => {
    expect(text({ at: AT, words: 'Reins stopped looking for things to remember today: the daily limit of $0.20 is spent.' })).toContain('the daily limit of $0.20 is spent.');
  });
  it('the Undo title says it hides', () => {
    expect(undoOf({ at: AT, seq: 3, what: 'rule', title: 't' })!.props.title).toBe('Hides it. The text stays stored, archived, and is no longer sent.');
  });
  it('Undo posts the ledger route', async () => {
    undoOf({ at: AT, seq: 3, what: 'rule', title: 't' })!.props.onClick();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/memory/ledger/3/undo', { cwd: '/w' });
  });
});
