import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft } from '@reins/server/growth-types.js';
import { get, put } from '../src/api.js';
import { SuggestedPlaybooks, SuggestedView } from '../src/SuggestedPlaybooks.js';

// State never changes in these renders: the first render is the one shown. Effects run at once.
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined], useEffect: (f: () => void) => { f(); } }));
vi.mock('../src/api.js', () => ({ get: vi.fn(() => Promise.resolve({ drafts: [] })), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})) }));

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const draft = (id: string, title: string, state: string) => ({ id, title, state }) as unknown as Draft;
const flat = (n: ReactNode): Array<{ type: unknown; props: Record<string, unknown> }> => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as { type: unknown; props: Record<string, unknown> };
  return [el, ...flat(el.props.children as ReactNode)];
};
const words = (n: ReactNode): string => (Array.isArray(n) ? n.map(words).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? words((n.props as { children?: ReactNode }).children) : '');
const button = (n: ReactNode, label: string) => flat(n).filter((e) => e.type === 'button' && words(e.props.children as ReactNode) === label) as unknown as Array<{ props: { onClick: () => void } }>;
const view = (o: Partial<Parameters<typeof SuggestedView>[0]> = {}) => SuggestedView({ drafts: [], onOpen: () => undefined, accept: () => undefined, no: () => undefined, ...o });

beforeEach(() => { vi.mocked(get).mockClear(); vi.mocked(put).mockClear(); });

describe('Drafts on the rail', () => {
  const two = [draft('d_1', 'fix-the-discount', 'open'), draft('d_2', 'in-flight', 'applying'), draft('d_3', 'done-one', 'approved'), draft('d_4', 'dropped', 'discarded')];
  it('lists the open and applying drafts under Drafts, each with Accept and No; decided ones are not listed', () => {
    const h = html(view({ drafts: two }));
    expect(h).toContain('<header>Drafts</header>');
    expect(h).toContain('fix-the-discount');
    expect(h).toContain('in-flight');
    expect(h).not.toContain('done-one');
    expect(h).not.toContain('dropped');
    expect(button(view({ drafts: two }), 'Accept')).toHaveLength(2);
    expect(button(view({ drafts: two }), 'No')).toHaveLength(2);
  });
  it('with no open drafts nothing is drawn: no section, no switch, no per-day box', () => {
    expect(html(view({ drafts: [two[2]!, two[3]!] }))).toBe('');
    expect(html(view())).toBe('');
  });
  it('a title press calls onOpen with the id; Accept and No call their hooks with the draft', () => {
    const onOpen = vi.fn(), accept = vi.fn(), no = vi.fn();
    const v = view({ drafts: [two[0]!], onOpen, accept, no });
    button(v, 'fix-the-discount')[0]!.props.onClick();
    button(v, 'Accept')[0]!.props.onClick();
    button(v, 'No')[0]!.props.onClick();
    expect(onOpen).toHaveBeenCalledWith('d_1');
    expect(accept).toHaveBeenCalledWith('d_1');
    expect(no).toHaveBeenCalledWith('d_1');
  });
  it('a refusal shows its words in a role=alert line (pair: none without)', () => {
    expect(html(view({ refused: 'A playbook with that name exists.' }))).toContain('role="alert"');
    expect(html(view({ refused: 'A playbook with that name exists.' }))).toContain('A playbook with that name exists.');
    expect(html(view())).not.toContain('role="alert"');
  });
  it('the component reads GET /api/drafts for its folder and draws no settings control', () => {
    const el = SuggestedPlaybooks({ cwd: '/w x', onOpen: () => undefined, tick: 0 }) as unknown as { props: Parameters<typeof SuggestedView>[0] };
    expect(get).toHaveBeenCalledWith('/api/drafts?cwd=%2Fw%20x');
    expect(flat(SuggestedView(el.props)).filter((e) => e.type === 'input')).toEqual([]);
    expect(put).not.toHaveBeenCalled();
  });
});