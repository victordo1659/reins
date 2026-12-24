// W48 T5: the Resume card above the panes and the "Where we are" row in the chat.
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { ParkItemView, ParkMissed, ParkView } from '../src/api.js';
import type { Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { ResumeCard } from '../src/ResumeCard.js';
import { ParkNoteView, render as renderNote, type as noteType } from '../src/rows/park_note.js';
import { setPark, setResume } from '../src/parkState.js';

const AT = Date.UTC(2025, 0, 2, 9, 30);
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const item = (key: string, o: Partial<ParkItemView> = {}): ParkItemView => ({ key, sessionId: `s-${key}`, what: 'turn', title: `Chat ${key}`, how: 'parked', at: AT, ...o });
const viewOf = (items: ParkItemView[], missed: ParkMissed[] = [], o: Partial<ParkView> = {}): ParkView => ({ parked: false, how: 'parked', at: AT, items, missed, ...o });
const none = () => undefined;
const card = (v: ParkView, calls: string[] = []) => ({ view: v, onResume: (k: string) => { calls.push(`resume ${k}`); }, onDismiss: (k: string) => { calls.push(`dismiss ${k}`); }, onDismissAll: () => { calls.push('all'); } });
const html = (v: ParkView) => renderToStaticMarkup(createElement(ResumeCard, card(v)));
const text = (h: string) => h.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// The buttons of an element tree as React made them (host elements only; the card has no hooks, so calling it gives the whole tree).
type Btn = { props: { onClick?: () => void; children?: ReactNode } };
const buttons = (node: ReactNode): Btn[] => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement(node)) return [];
  const p = node.props as { children?: ReactNode };
  return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
};
const named = (node: ReactNode, label: string) => buttons(node).filter((b) => renderToStaticMarkup(createElement('i', null, b.props.children)) === `<i>${label}</i>`);

describe('the Resume card', () => {
  it('renders nothing with no items and no missed jobs', () => {
    expect(html(viewOf([]))).toBe('');
    expect(ResumeCard(card(viewOf([])))).toBeNull();
  });
  it('shows a section named Resume work with the parked time, the title, what and how', () => {
    const h = html(viewOf([item('a', { what: 'run' })]));
    expect(h).toContain('aria-label="Resume work"');
    expect(h).toContain('class="resume-card"');
    const t = text(h);
    expect(t).toContain(`Reins was parked at ${time(AT)}`);
    expect(t).toContain('Chat a');
    expect(t).toContain('A playbook run');
    expect(t).toContain('Parked');
    expect(t).not.toContain('Stopped suddenly');
  });
  it('a sudden item shows Stopped suddenly, and the header says so', () => {
    const t = text(html(viewOf([item('a', { how: 'sudden' })], [], { how: 'sudden' })));
    expect(t).toContain('Stopped suddenly');
    expect(t).toContain(`Reins stopped suddenly at ${time(AT)}`);
  });
  it('names each kind in plain words, a background command with its command, and an untitled chat', () => {
    const t = text(html(viewOf([
      item('t'), item('s', { what: 'scheduled' }), item('p', { what: 'parallel' }),
      item('b', { what: 'background', bg: { command: 'npm run dev', cwd: '/w', name: 'dev' } }), item('u', { title: '' }),
    ])));
    for (const w of ['A reply', 'A scheduled run', 'A parallel run', 'A background command', 'npm run dev', 'Untitled chat']) expect(t).toContain(w);
  });
  it('W63: a command is folded away, work with no command says so, and a chat has the name the rail gives it', () => {
    const v = viewOf([item('b', { title: '', what: 'background', bg: { command: 'npm run dev', cwd: '/w', name: 'dev' } }), item('h', { what: 'background', bg: { command: '', cwd: '/w', name: '' } })]);
    const h = renderToStaticMarkup(createElement(ResumeCard, { ...card(v), name: (id: string) => (id === 's-b' ? 'Fix the login' : undefined) }));
    expect(h).toMatch(/<details[^>]*><summary>A background command<\/summary><code>npm run dev<\/code><\/details>/);
    expect(text(h)).toContain('Fix the login');
    expect(text(h)).not.toContain('Untitled chat');
    expect(text(h)).toContain('Chat h Background work');
    expect(h.match(/<details/g)).toHaveLength(1);
  });
  it('W63: a chat that already works again has no Resume, only Dismiss', () => {
    const tree = ResumeCard({ ...card(viewOf([item('a'), item('b')])), busy: (id: string) => id === 's-a' });
    expect(named(tree, 'Resume')).toHaveLength(1);
    expect(named(tree, 'Dismiss')).toHaveLength(2);
    expect(text(renderToStaticMarkup(tree as never))).toContain('Working again');
  });
  it('Resume and Dismiss call back with the item key', () => {
    const calls: string[] = [];
    const tree = ResumeCard(card(viewOf([item('k1'), item('k2')]), calls));
    named(tree, 'Resume')[1]!.props.onClick!();
    named(tree, 'Dismiss')[0]!.props.onClick!();
    expect(calls).toEqual(['resume k2', 'dismiss k1']);
  });
  it('Dismiss all shows only with two or more items, and calls back', () => {
    expect(named(ResumeCard(card(viewOf([item('a')]))), 'Dismiss all')).toHaveLength(0);
    const calls: string[] = [];
    const all = named(ResumeCard(card(viewOf([item('a'), item('b')]), calls)), 'Dismiss all');
    expect(all).toHaveLength(1);
    all[0]!.props.onClick!();
    expect(calls).toEqual(['all']);
  });
  it('F1 NB7: missed jobs can be dismissed: Dismiss all shows with one item and a missed job, or missed jobs alone', () => {
    const m: ParkMissed = { job: 'j1', name: 'Nightly', at: AT, done: 'skipped' };
    expect(named(ResumeCard(card(viewOf([item('a')], [m]))), 'Dismiss all')).toHaveLength(1);
    const calls: string[] = [];
    const all = named(ResumeCard(card(viewOf([], [m]), calls)), 'Dismiss all');
    expect(all).toHaveLength(1);
    all[0]!.props.onClick!();
    expect(calls).toEqual(['all']);
  });
  it('lists the scheduled jobs missed while Reins was off, even with no items', () => {
    const t = text(html(viewOf([], [{ job: 'j1', name: 'Nightly', at: AT, done: 'ran once now' }, { job: 'j2', name: 'Backup', at: AT, done: 'skipped' }])));
    expect(t).toContain('Scheduled jobs while Reins was off');
    expect(t).toContain('Nightly: ran once now');
    expect(t).toContain('Backup: skipped');
    expect(t).toContain(time(AT));
  });
  it('W58: draws with only `stopped`: the reason is the title, with Dismiss all', () => {
    const at = Date.now();
    const calls: string[] = [];
    const v = viewOf([], [], { stopped: { at, words: 'the console window was closed', about: false } });
    expect(text(html(v))).toContain(`Reins stopped at ${time(at)}: the console window was closed.`);
    named(ResumeCard(card(v, calls)), 'Dismiss all')[0]!.props.onClick!();
    expect(calls).toEqual(['all']);
  });
  it('W58: with no written reason the time is "about", and another day has its date', () => {
    const t = text(html(viewOf([item('a', { how: 'sudden' })], [], { stopped: { at: AT, words: 'no reason was written', about: true } })));
    expect(t).toContain(`Reins stopped on ${new Date(AT).toLocaleDateString()} at about ${time(AT)}: no reason was written.`);
    expect(t).not.toContain('Reins stopped suddenly at');
  });
  it('has no em dash anywhere', () => {
    const h = html(viewOf([item('a', { how: 'sudden' }), item('b', { what: 'background', bg: { command: 'x', cwd: '/', name: 'x' } })], [{ job: 'j', name: 'J', at: AT, done: 'skipped' }]));
    expect(h).not.toContain('\u2014');
  });
});

describe('the park_note row', () => {
  const sess = { id: 's', cwd: '/w' } as Sess;
  const ctx: Ctx = { sess, act: { answer: () => Promise.resolve(), resume: none } };
  const row = (data: unknown): LogRow => ({ sessionId: 's', seq: 3, ts: 1, type: 'park_note', data });
  const full = { doing: 'Fix the login bug', done: 'Edited a.ts', next: 'Run the tests', running: 'npm test', keys: ['k1'] };
  const draw = (data: unknown) => renderToStaticMarkup(renderNote(row(data), ctx) as never);
  afterEach(() => { setPark({ parked: false, items: [], missed: [] }); setResume(none); });

  it('has the type park_note', () => expect(noteType).toBe('park_note'));
  it('shows its four labelled lines in a Where we are block', () => {
    const h = draw(full);
    expect(h).toContain('class="row park-note"');
    const t = text(h);
    expect(t).toContain('Where we are');
    for (const l of ['Doing: Fix the login bug', 'Done: Edited a.ts', 'Next: Run the tests', 'Running when parked: npm test']) expect(t).toContain(l);
  });
  it('skips the empty lines', () => {
    const t = text(draw({ ...full, done: '', running: '' }));
    expect(t).toContain('Doing: Fix the login bug');
    expect(t).not.toContain('Done:');
    expect(t).not.toContain('Running when parked:');
  });
  it('shows Resume only while its key is an open item', () => {
    expect(draw(full)).not.toContain('>Resume</button>');
    setPark(viewOf([item('other')]));
    expect(draw(full)).not.toContain('>Resume</button>');
    setPark(viewOf([item('k1')]));
    expect(draw(full)).toContain('>Resume</button>');
  });
  it('the Resume click calls resumeItem with the open key', () => {
    const got: string[] = [];
    setResume((k) => { got.push(k); });
    const tree = ParkNoteView({ d: { ...full, keys: ['gone', 'k1'] }, open: new Set(['k1']) });
    named(tree, 'Resume')[0]!.props.onClick!();
    expect(got).toEqual(['k1']);
  });
});
