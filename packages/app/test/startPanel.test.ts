import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TemplateInfo } from '@reins/server/safety-types.js';
import { StartView, TemplateButtons, memoryLine, templateButtons } from '../src/StartPanel.js';

const tpl = (id: string, label: string, order: number, extra: Partial<TemplateInfo> = {}): TemplateInfo => ({ id, label, description: `About ${label}`, order, bundled: true, ...extra });
const LIST: TemplateInfo[] = [
  tpl('template-blank', 'Blank', 0),
  tpl('template-fix-tests', 'Fix failing tests', 1, { needs: 'check' }),
  tpl('template-add-feature', 'Add a feature with tests', 2),
  tpl('template-explain', 'Explain this project', 3),
];
const html = (n: ReactNode) => renderToStaticMarkup(n as never);

type Btn = { props: { onClick?: () => void; disabled?: boolean; title?: string; children?: ReactNode } };
const buttons = (node: ReactNode): Btn[] => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement(node)) return [];
  const p = node.props as { children?: ReactNode };
  return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
};

const view = (extra: Record<string, unknown> = {}) => html(StartView({ templates: LIST, saved: false, folder: {}, pick: () => undefined, setFolder: () => undefined, ...extra } as never));

describe('start panel: templates', () => {
  it('lists only templates with order above 0, in that order (Blank is for New playbook)', () => {
    expect(templateButtons(LIST, true).map((b) => b.label)).toEqual(['Fix failing tests', 'Add a feature with tests', 'Explain this project']);
    expect(templateButtons([LIST[0]], true)).toEqual([]);
  });

  it('a template that needs a check is left out until one is saved, and a broken one is left out', () => {
    expect(templateButtons(LIST, false).map((b) => b.id)).toEqual(['template-add-feature', 'template-explain']);
    expect(templateButtons(LIST, true).find((b) => b.id === 'template-fix-tests')).toMatchObject({ title: 'About Fix failing tests' });
    expect(templateButtons([tpl('template-x', 'X', 1, { broken: 'The file is missing.' })], true)).toEqual([]);
  });

  it('three buttons render and clicking one calls pick with its id and label', () => {
    const pick = vi.fn();
    const tree = TemplateButtons({ templates: LIST, saved: true, pick });
    const btns = buttons(tree);
    expect(btns).toHaveLength(3);
    btns[1].props.onClick?.();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledWith({ id: 'template-add-feature', label: 'Add a feature with tests' });
    const h = html(tree);
    expect(h).toContain('Fix failing tests');
    expect(h).not.toContain('>Blank<');
  });

  it('no template to offer draws nothing (no empty row)', () => {
    expect(TemplateButtons({ templates: [LIST[0]!], saved: true, pick: vi.fn() })).toBeNull();
  });
});

describe('start panel: no noise', () => {
  it('has no prompt sentence and no test-command line: just the chips', () => {
    const h = view();
    expect(h).not.toContain('What should the AI do?');
    expect(h).not.toContain('No test command found.');
    expect(h).not.toContain('Set one');
  });
});

describe('start panel: memory line', () => {
  it('only when memory would create a folder and the user has not answered', () => {
    expect(memoryLine({ creates: 'D:\\work\\shop\\.notes' })).toBe('Memory keeps notes in a new folder D:\\work\\shop\\.notes. Git ignores it.');
    expect(memoryLine({ creates: 'x', answer: 'yes' })).toBeUndefined();
    expect(memoryLine({})).toBeUndefined();
  });

  it('shows its two buttons only with the line', () => {
    const h = view({ folder: { creates: '/w/.notes' } });
    expect(h).toContain('Keep notes here');
    expect(h).toContain('No memory for this project');
    const none = view({ folder: {} });
    expect(none).not.toContain('Keep notes here');
    expect(none).toContain('Explain this project');
  });
});
