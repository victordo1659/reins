// W65: the AI's task list above the text box: which call sets it, and when it goes.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { initial, loadSessions, reduceAll } from '../src/state.js';
import { nowWords } from '../src/tasks.js';
import { TaskList } from '../src/TaskList.js';

type Item = [string, 'pending' | 'in_progress' | 'completed'];
const write = (items: Item[] | undefined, extra: object = {}) => ['engine', { type: 'tool_call', tool: 'TodoWrite', input: { todos: items?.map(([content, status]) => ({ content, status })) }, ...extra }] as const;
const end = ['turn_ended', { cost: 0 }] as const, say = ['message', { role: 'user', text: 'go on' }] as const;
const after = (...rows: Array<readonly [string, unknown]>) =>
  reduceAll(loadSessions(initial(), [{ id: 's', cwd: '/w', status: 'running' }]), rows.map(([type, data], i) => ({ seq: i + 1, sessionId: 's', ts: i, type, data }) as LogRow), 0).sessions.s!.tasks?.items.map((t) => t.content);
const HALF: Item[] = [['read', 'completed'], ['fix', 'in_progress'], ['ship', 'pending']], ALL: Item[] = [['read', 'completed']];

describe('the task list of a chat', () => {
  it('is what the last call wrote; other calls, a helper and a bad input do not break it', () => {
    expect(after(write(ALL), write(HALF))).toEqual(['read', 'fix', 'ship']);
    expect(after(write(HALF), ['engine', { type: 'tool_call', tool: 'Read', input: {} }], write(ALL, { step: 'helper-1' }))).toEqual(['read', 'fix', 'ship']);
    expect(after(write([]))).toEqual([]);
    expect(after(write(undefined))).toEqual([]);
    expect(after(['engine', { type: 'tool_call', tool: 'TodoWrite' }])).toEqual([]);
  });
  it('an unfinished one stays after its turn, and goes after a whole turn that did not touch it', () => {
    expect(after(write(HALF), end, say)).toEqual(['read', 'fix', 'ship']);
    expect(after(write(HALF), end, say, end)).toBeUndefined();
    expect(after(write(HALF), end, say, write(HALF), end)).toEqual(['read', 'fix', 'ship']);
    expect(after(write(HALF), ['turn_ended', { cost: 0, by: 'review' }], ['turn_ended', { cost: 0, by: 'review' }])).toEqual(['read', 'fix', 'ship']);
  });
  it('a stopped turn and a compress had no chance to touch it; a message written anew takes it along', () => {
    expect(after(write(HALF), end, say, ['turn_ended', { cost: 0, stopped: true }], say)).toEqual(['read', 'fix', 'ship']);
    expect(after(write(HALF), end, ['turn_ended', { cost: 0, compact: true }], say)).toEqual(['read', 'fix', 'ship']);
    expect(after(write(HALF), end, ['message', { role: 'user', text: 'again', replaces: 1 }])).toBeUndefined();
    expect(after(write(ALL), end, ['message', { role: 'user', text: 'a helper is done', by: 'reins' }])).toEqual(['read']);
  });
  it('a finished one stays to be seen, and goes with the next message', () => {
    expect(after(write(ALL), end)).toEqual(['read']);
    expect(after(write(ALL), end, say)).toBeUndefined();
  });
});

it('says the count and what it does now, or what is next when the chat stands still', () => {
  const items = HALF.map(([content, status]) => ({ content, status }));
  const html = renderToStaticMarkup(createElement(TaskList, { items, busy: true }));
  expect(html.replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim()).toBe('1 of 3 done fix');
  expect(nowWords(items, false)).toBe('Next: fix');
  expect(nowWords([items[0]!], true)).toBe('');
  expect(renderToStaticMarkup(createElement(TaskList, { items: [], busy: true }))).toBe('');
});
