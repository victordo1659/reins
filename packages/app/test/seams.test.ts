import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Chat } from '../src/Chat.js';
import { ChangesView } from '../src/ChangesView.js';
import { Composer, sendTarget } from '../src/Composer.js';
import { JobChanges, jobsOf } from '../src/JobChanges.js';

// The dropdown draws open here, so the markup holds its entries (a closed one has only its button).
vi.mock('../src/Dropdown.js', async (orig) => {
  const m = await orig<typeof import('../src/Dropdown.js')>();
  return { ...m, Dropdown: (p: object) => createElement(m.Dropdown, { ...p, startOpen: true } as never) };
});

const composer = (extra: object = {}) => renderToStaticMarkup(createElement(Composer, { id: 's1', cwd: '/w', busy: false, takeRefill: (text: string) => ({ text }), ...extra }));
const files = [
  { path: 'a.js', add: 3, del: 1, was: 'changed' as const },
  { path: 'b.js', add: 5, del: 0, was: 'added' as const },
  { path: 'c.js', add: 0, del: 4, was: 'removed' as const },
];
const sess = (rows: object[] = []) => ({
  id: 's1', cwd: 'D:\\p', status: 'idle', rows, lastSeq: 0, lastTs: 0, cost: 0, open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [],
}) as any;
const chat = (s: any, extra: object = {}) => renderToStaticMarkup(createElement(Chat, {
  sess: s, providers: [], takeRefill: (text: string) => ({ text }), tab: 'chat', onTab: () => {}, onRename: () => {}, onState: () => {}, onDirty: () => {}, onError: () => {}, ...extra,
}));
const message = { sessionId: 's1', seq: 1, ts: 1, type: 'message', data: { text: 'hello' } };

describe('Composer', () => {
  it('shows the template chip with a remove button; no template, no chip', () => {
    const h = composer({ template: { id: 'template-fix-tests', label: 'Fix failing tests' } });
    expect(h).toContain('Template: Fix failing tests');
    expect(h).toContain('aria-label="Remove the template"');
    expect(composer()).not.toContain('Template:');
    expect(composer()).not.toContain('Remove the template');
  });
  it('takes a placeholder', () => {
    expect(composer({ placeholder: 'Describe the job' })).toContain('placeholder="Describe the job"');
    expect(composer()).toContain('placeholder="Message, or / for commands and skills"');
  });
  it('says where a message goes in the placeholder while busy; no separate note', () => {
    const busy = composer({ busy: true });
    expect(busy).toContain('placeholder="Steer the agent: it reads this at its next step"');
    expect(busy).not.toContain('Goes to the AI at its next step');
    expect(busy).not.toContain('cnote');
    expect(composer({ busy: false })).not.toContain('at its next step');
  });
  it('sends to the template route with a template, to the message route without', () => {
    expect(sendTarget({ id: 'template-fix-tests' })).toBe('template');
    expect(sendTarget()).toBe('message');
  });
});

describe('Chat start slot', () => {
  it('shows the start panel and the job placeholder while no message row exists', () => {
    const h = chat(sess(), { start: () => createElement('p', null, 'START') });
    expect(h).toContain('START');
    expect(h).toContain('placeholder="Describe the job, for example: the discount in cart.js is wrong, fix it so the tests pass."');
  });
  it('shows neither once a message row exists', () => {
    const h = chat(sess([message]), { start: () => createElement('p', null, 'START') });
    expect(h).not.toContain('START');
    expect(h).not.toContain('Describe the job');
  });
});

describe('ChangesView jobs', () => {
  const view = (extra: object = {}) => renderToStaticMarkup(createElement(ChangesView, { sess: sess(), onBack: () => {}, jobs: [{ id: 'r_1', label: 'Job 14:01, 2 files', files }], ...extra }));
  it('draws the Show picker with each job and the whole folder, with no agent row', () => {
    const h = view();
    expect(h).toContain('Show');
    expect(h).toContain('Job 14:01, 2 files');
    expect(h).toContain('Whole folder since the last commit');
  });
  it('without jobs there is no picker', () => {
    expect(view({ jobs: undefined })).not.toContain('Whole folder since the last commit');
  });
  it('a picked job draws its files', () => {
    expect(view({ pick: 'r_1' })).toContain('a.js');
  });
});

describe('JobChanges', () => {
  const h = renderToStaticMarkup(createElement(JobChanges, { sessionId: 's1', point: 'r_1', files }));
  it('lists each file with its words and counts', () => {
    for (const w of ['a.js', 'b.js', 'c.js', 'changed', 'new', 'deleted', '+3', '-1', '+5', '-4']) expect(h).toContain(w);
  });
  it('names a job by its time and file count', () => {
    const j = jobsOf([{ sessionId: 's1', seq: 2, ts: 1, type: 'point', data: { id: 'r_1', ended: 1000, files } }, { sessionId: 's1', seq: 3, ts: 1, type: 'point', data: { id: 'r_2', ended: 2000, files: [] } }] as any);
    expect(j.map((x) => x.id)).toEqual(['r_1']);
    expect(j[0]!.label).toMatch(/^Job \d\d:\d\d, 3 files$/);
  });
});
