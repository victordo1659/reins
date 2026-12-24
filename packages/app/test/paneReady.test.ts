import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { initial, reduce } from '../src/state.js';
import { Composer, editOf } from '../src/Composer.js';
import { editEvent } from '../src/Chat.js';
import { ChatTabs } from '../src/ChatTabs.js';

const sess = reduce(initial(), { sessionId: 's', seq: 1, ts: 1, type: 'note', data: {} }, 0).sessions.s!;

const box = (focused?: boolean) => renderToStaticMarkup(createElement(Composer, { id: 's', cwd: '/x', busy: false, takeRefill: (text: string) => ({ text }), ...(focused === undefined ? {} : { focused }) }));
const tabs = (name?: string) => renderToStaticMarkup(createElement(ChatTabs, { list: ['s'], sessions: { s: sess }, selected: 's', onSelect: () => {}, onClose: () => {}, onCloseOthers: () => {}, ...(name ? { name } : {}) }));

describe('Chat and tabs ready for panes', () => {
  it('only the focused box has id="chat-input"', () => {
    expect(box()).toContain('id="chat-input"');
    expect(box(true)).toContain('id="chat-input"');
    expect(box(false)).not.toContain('id="chat-input"');
  });
  it('name labels the tablist', () => {
    expect(tabs()).toContain('aria-label="Open chats"');
    const html = tabs('Open chats, pane 2');
    expect(html).toContain('aria-label="Open chats, pane 2"');
    expect(html).not.toContain('aria-label="Open chats"');
  });
  it('the Edit detail carries the chat id and the seq, and a box takes only its own', () => {
    const ev = editEvent('a', { text: 'hello', seq: 7 });
    expect(ev.detail).toEqual({ id: 'a', text: 'hello', seq: 7 });
    const bus = new EventTarget();
    let got: unknown = 'unset';
    bus.addEventListener(ev.type, (e) => { got = editOf(e, 'b'); });
    bus.dispatchEvent(ev);
    expect(got).toBeUndefined();
    expect(editOf(ev, 'a')).toMatchObject({ text: 'hello', seq: 7 });
  });
});
