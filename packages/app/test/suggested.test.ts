import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft } from '@reins/server/growth-types.js';
import { get, put } from '../src/api.js';
import { saveDraftSetting, SuggestedPlaybooks, SuggestedView } from '../src/SuggestedPlaybooks.js';

// State never changes in these renders: the first render is the one shown. Effects run at once.
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined], useEffect: (f: () => void) => { f(); } }));
vi.mock('../src/api.js', () => ({ get: vi.fn(() => Promise.resolve({ drafts: [], autoSave: false })), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})) }));

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const draft = (id: string, title: string, state: string) => ({ id, title, state }) as unknown as Draft;
const flat = (n: ReactNode): Array<{ type: unknown; props: Record<string, unknown> }> => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as { type: unknown; props: Record<string, unknown> };
  return [el, ...flat(el.props.children as ReactNode)];
};
const words = (n: ReactNode): string => (Array.isArray(n) ? n.map(words).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : isValidElement(n) ? words((n.props as { children?: ReactNode }).children) : '');
const button = (n: ReactNode, label: string) => flat(n).filter((e) => e.type === 'button' && words(e.props.children as ReactNode) === label) as unknown as Array<{ props: { onClick: () => void; 'aria-pressed'?: boolean } }>;
const view = (o: Partial<Parameters<typeof SuggestedView>[0]> = {}) => SuggestedView({ drafts: [], autoSave: false, onOpen: () => undefined, accept: () => undefined, no: () => undefined, setAuto: () => undefined, perDay: '3', typePerDay: () => undefined, savePerDay: () => undefined, ...o });

beforeEach(() => { vi.mocked(get).mockClear(); vi.mocked(put).mockClear(); });

describe('Suggested playbooks on the rail', () => {
  const two = [draft('d_1', 'fix-the-discount', 'open'), draft('d_2', 'in-flight', 'applying'), draft('d_3', 'done-one', 'approved'), draft('d_4', 'dropped', 'discarded')];
  it('lists the open and applying drafts under Suggested, each with Accept and No; decided ones are not listed', () => {
    const h = html(view({ drafts: two }));
    expect(h).toContain('<header>Suggested</header>');
    expect(h).toContain('fix-the-discount');
    expect(h).toContain('in-flight');
    expect(h).not.toContain('done-one');
    expect(h).not.toContain('dropped');
    expect(button(view({ drafts: two }), 'Accept')).toHaveLength(2);
    expect(button(view({ drafts: two }), 'No')).toHaveLength(2);
  });
  it('with no drafts there is no Suggested section and no empty line, and the switch is still drawn (pair)', () => {
    const h = html(view({ drafts: [two[2]!, two[3]!] }));
    expect(h).not.toContain('Suggested</header>');
    expect(h).toContain('Save suggested playbooks');
    expect(h).toContain('aria-label="Save suggested playbooks"');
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
  it('the switch reflects autoSave, and pressing Always sends true (Ask sends false)', () => {
    const setAuto = vi.fn();
    expect(button(view({ autoSave: false }), 'Ask')[0]!.props['aria-pressed']).toBe(true);
    expect(button(view({ autoSave: false }), 'Always')[0]!.props['aria-pressed']).toBe(false);
    expect(button(view({ autoSave: true }), 'Always')[0]!.props['aria-pressed']).toBe(true);
    button(view({ autoSave: false, setAuto }), 'Always')[0]!.props.onClick();
    button(view({ autoSave: true, setAuto }), 'Ask')[0]!.props.onClick();
    expect(setAuto.mock.calls).toEqual([[true], [false]]);
  });
  it('the switch writes the pinned PUT body', async () => {
    await saveDraftSetting('drafts.autoSave', true);
    expect(put).toHaveBeenCalledWith('/api/drafts/settings', { key: 'drafts.autoSave', value: true });
  });
  it('a refusal shows its words in a role=alert line (pair: none without)', () => {
    expect(html(view({ refused: 'drafts.autoSave takes true or false.' }))).toContain('role="alert"');
    expect(html(view({ refused: 'drafts.autoSave takes true or false.' }))).toContain('drafts.autoSave takes true or false.');
    expect(html(view())).not.toContain('role="alert"');
  });
  it('the per day number shows chatPerDay', () => {
    const h = html(view({ perDay: '3' }));
    expect(h).toContain('Suggest after chats, per day');
    expect(h).toMatch(/aria-label="Suggest after chats, per day"[^>]*value="3"|value="3"[^>]*aria-label="Suggest after chats, per day"/);
    expect(h).not.toMatch(/ (min|max)=/);
  });
  // The component with its state frozen: its view props are the ones the first render hands down.
  const shown = () => (SuggestedPlaybooks({ cwd: '/w', onOpen: () => undefined, tick: 0 }) as unknown as { props: Parameters<typeof SuggestedView>[0] }).props;
  const input = () => flat(SuggestedView(shown())).find((e) => e.type === 'input')!.props as { onBlur(e: { currentTarget: { value: string } }): void };
  it('a typed number saves on blur as drafts.chatPerDay', () => {
    input().onBlur({ currentTarget: { value: '5' } });
    expect(put).toHaveBeenCalledWith('/api/drafts/settings', { key: 'drafts.chatPerDay', value: 5 });
  });
  it('no blur, no PUT; a blur with the number as shown is no PUT either', () => {
    input();
    expect(put).not.toHaveBeenCalled();
    input().onBlur({ currentTarget: { value: shown().perDay } });
    expect(put).not.toHaveBeenCalled();
  });
  it('a refused number shows its words in the alert line, next to the number', () => {
    const h = html(view({ perDay: '21', refused: 'drafts.chatPerDay takes a whole number from 0 to 20.' }));
    expect(h).toContain('role="alert"');
    expect(h).toContain('drafts.chatPerDay takes a whole number from 0 to 20.');
    expect(h).toContain('value="21"');
  });
  it('the component reads GET /api/drafts for its folder', () => {
    SuggestedPlaybooks({ cwd: '/w x', onOpen: () => undefined, tick: 0 });
    expect(get).toHaveBeenCalledWith('/api/drafts?cwd=%2Fw%20x');
  });
});
