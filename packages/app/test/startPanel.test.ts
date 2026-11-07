import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TemplateInfo } from '@reins/server/safety-types.js';
import { StartView, TemplateButtons, checkLine, memoryLine, templateButtons } from '../src/StartPanel.js';

const tpl = (id: string, label: string, order: number, extra: Partial<TemplateInfo> = {}): TemplateInfo => ({ id, label, description: `About ${label}`, order, bundled: true, ...extra });
const LIST: TemplateInfo[] = [
  tpl('template-blank', 'Blank', 0),
  tpl('template-fix-tests', 'Fix failing tests', 1, { needs: 'check' }),
  tpl('template-add-feature', 'Add a feature with tests', 2),
  tpl('template-explain', 'Explain this project', 3),
];
const NEEDS = 'Set a check first: this template runs the tests.';
const html = (n: ReactNode) => renderToStaticMarkup(n as never);

type Btn = { props: { onClick?: () => void; disabled?: boolean; title?: string; children?: ReactNode } };
const buttons = (node: ReactNode): Btn[] => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement(node)) return [];
  const p = node.props as { children?: ReactNode };
  return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
};

const view = (extra: Record<string, unknown> = {}) => html(StartView({ templates: LIST, saved: false, check: {}, folder: {}, pick: () => undefined, setCheck: () => undefined, setFolder: () => undefined, ...extra } as never));

describe('start panel: templates', () => {
  it('lists only templates with order above 0, in that order (Blank is for New playbook)', () => {
    expect(templateButtons(LIST, true).map((b) => b.label)).toEqual(['Fix failing tests', 'Add a feature with tests', 'Explain this project']);
    expect(templateButtons([LIST[0]], true)).toEqual([]);
  });

  it('a template that needs a check is disabled with the words until one is saved', () => {
    const off = templateButtons(LIST, false).find((b) => b.id === 'template-fix-tests');
    expect(off).toMatchObject({ disabled: true, title: NEEDS });
    const on = templateButtons(LIST, true).find((b) => b.id === 'template-fix-tests');
    expect(on).toMatchObject({ disabled: false, title: 'About Fix failing tests' });
    expect(templateButtons(LIST, false).find((b) => b.id === 'template-explain')).toMatchObject({ disabled: false });
  });

  it('a broken template is disabled with its own words', () => {
    const b = templateButtons([tpl('template-x', 'X', 1, { broken: 'The file is missing.' })], true)[0];
    expect(b).toMatchObject({ disabled: true, title: 'The file is missing.' });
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

  it('a disabled button does not call pick', () => {
    const pick = vi.fn();
    const btns = buttons(TemplateButtons({ templates: LIST, saved: false, pick }));
    expect(btns[0].props.disabled).toBe(true);
    expect(btns[1].props.disabled).toBe(false);
  });
});

describe('start panel: check line', () => {
  it('saved, found and none each say their own thing', () => {
    expect(checkLine({ saved: { command: 'npm test', at: 1 } })).toBe('Check after each job: npm test');
    expect(checkLine({ found: { command: 'npm test', from: 'check-npm', why: 'package.json has a test script', pin: { file: 'package.json', value: 'x' } } }))
      .toBe('Check after each job: npm test (package.json has a test script)');
    expect(checkLine({})).toBe('No test command found.');
  });

  it('a saved "no check" is not read as none found', () => {
    expect(checkLine({ saved: { at: 1 } })).toBe('No check after each job.');
  });

  it('the command is in code style and the reason is muted; both are still in the line', () => {
    const found = { command: 'npm test', from: 'check-npm', why: 'package.json has a test script', pin: { file: 'package.json', value: 'x' } };
    const h = view({ check: { found } });
    expect(h).toContain('<code>npm test</code>');
    expect(h).toContain('<span class="startp-why">(package.json has a test script)</span>');
    expect(h.replace(/<[^>]+>/g, '')).toContain('Check after each job: npm test (package.json has a test script)');
    const s = view({ check: { saved: { command: 'node -e 1', at: 1 } } });   // saved: a command, no reason
    expect(s).toContain('<code>node -e 1</code>');
    expect(s).not.toContain('startp-why');
    expect(view({ check: {} })).not.toContain('<code>');   // pair: nothing to show in code style
  });

  it('renders the buttons of each state', () => {
    const found = { command: 'npm test', from: 'check-npm', why: 'w', pin: { file: 'package.json', value: 'x' } };
    const h1 = view({ check: { found } });
    expect(h1).toContain('Use it');
    expect(h1).toContain('Change');
    expect(h1).toContain('No check');
    const h2 = view({ check: { saved: { command: 'npm test', at: 1 } } });
    expect(h2).toContain('Change');
    expect(h2).not.toContain('Use it');
    const h3 = view({ check: {} });
    expect(h3).toContain('Set one');
    expect(h3).not.toContain('Use it');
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
    expect(none).toContain('What should the AI do?');
  });
});
