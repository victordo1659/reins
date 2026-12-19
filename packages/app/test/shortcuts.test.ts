import { afterEach, describe, expect, it } from 'vitest';
import { hintOf, matchShortcut, SHORTCUTS, type Shortcut } from '../src/shortcuts.js';
import { CHAT_GONE, EDIT_MESSAGE, SAY, say, type Say } from '../src/appEvents.js';

const ev = (o: Partial<KeyboardEvent>) => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

describe('matchShortcut', () => {
  it("today's two keys: Ctrl or Cmd with O and K, any case", () => {
    expect(matchShortcut(ev({ key: 'o', ctrlKey: true }))).toBe('new-other');
    expect(matchShortcut(ev({ key: 'K', metaKey: true }))).toBe('bar');
  });
  it('needs the modifier, and no extra one', () => {
    expect(matchShortcut(ev({ key: 'k' }))).toBeUndefined();
    expect(matchShortcut(ev({ key: 'k', ctrlKey: true, shiftKey: true }))).toBeUndefined();
    expect(matchShortcut(ev({ key: 'k', ctrlKey: true, altKey: true }))).toBeUndefined();
    expect(matchShortcut(ev({ key: 'x', ctrlKey: true }))).toBeUndefined();
  });
  const rows: Shortcut[] = [
    { id: 'new', ctrl: true, key: 't', words: 'New chat' },
    { id: 'new', alt: true, code: 'KeyT', words: 'New chat' },
    { id: 'next', alt: true, code: 'BracketRight', words: 'Next tab' },
  ];
  it('an Alt row matches on the code, not the key (Option and AltGr change the key)', () => {
    expect(matchShortcut(ev({ key: '†', code: 'KeyT', altKey: true }), rows)).toBe('new');
    expect(matchShortcut(ev({ key: ']', code: 'BracketRight', altKey: true }), rows)).toBe('next');
    expect(matchShortcut(ev({ key: 't', code: 'KeyT' }), rows)).toBeUndefined();
  });
  it('an id may have a Ctrl row and an Alt row', () => {
    expect(matchShortcut(ev({ key: 't', ctrlKey: true }), rows)).toBe('new');
    expect(matchShortcut(ev({ code: 'KeyT', altKey: true }), rows)).toBe('new');
  });
});

describe('hintOf', () => {
  it('gives the Ctrl form in the desktop app', () => {
    expect(hintOf('bar', true)).toBe('Ctrl K');
    expect(hintOf('new-other', true)).toBe('Ctrl O');
  });
  it('gives the same form in a browser when there is no Alt row', () => {
    expect(hintOf('bar', false)).toBe('Ctrl K');
  });
  it('gives the Alt form in a browser when there is one', () => {
    const rows: Shortcut[] = [{ id: 'x', ctrl: true, key: 't', words: '' }, { id: 'x', alt: true, code: 'KeyT', words: '' }, { id: 'y', alt: true, code: 'BracketRight', words: '' }, { id: 'z', alt: true, code: 'Digit1', words: '' }];
    expect(hintOf('x', true, rows)).toBe('Ctrl T');
    expect(hintOf('x', false, rows)).toBe('Alt T');
    expect(hintOf('y', false, rows)).toBe('Alt ]');
    expect(hintOf('z', false, rows)).toBe('Alt 1');
  });
  it('is empty for an unknown id', () => {
    expect(hintOf('nope', true)).toBe('');
  });
});

describe('the tab keys', () => {
  it('the desktop and browser forms give the same id', () => {
    expect(matchShortcut(ev({ key: 't', ctrlKey: true }))).toBe('new');
    expect(matchShortcut(ev({ key: '†', code: 'KeyT', altKey: true }))).toBe('new');
    expect(matchShortcut(ev({ key: 'Tab', ctrlKey: true }))).toBe('tab-next');
    expect(matchShortcut(ev({ key: ']', code: 'BracketRight', altKey: true }))).toBe('tab-next');
    expect(matchShortcut(ev({ key: 'Tab', ctrlKey: true, shiftKey: true }))).toBe('tab-prev');
    expect(matchShortcut(ev({ key: '[', code: 'BracketLeft', altKey: true }))).toBe('tab-prev');
    expect(matchShortcut(ev({ key: 'l', ctrlKey: true }))).toBe('focus-box');
    expect(matchShortcut(ev({ code: 'KeyL', altKey: true }))).toBe('focus-box');
  });
  it('1 to 9 give tab-1 to tab-9 in both forms', () => {
    for (let n = 1; n <= 9; n++) {
      expect(matchShortcut(ev({ key: String(n), ctrlKey: true }))).toBe(`tab-${n}`);
      expect(matchShortcut(ev({ key: 'ª', code: `Digit${n}`, altKey: true }))).toBe(`tab-${n}`);
    }
    expect(matchShortcut(ev({ key: '0', ctrlKey: true }))).toBeUndefined();
  });
  it('hints: Ctrl on the desktop, Alt in a browser', () => {
    expect(hintOf('new', true)).toBe('Ctrl T');
    expect(hintOf('new', false)).toBe('Alt T');
    expect(hintOf('tab-next', false)).toBe('Alt ]');
    expect(hintOf('tab-3', false)).toBe('Alt 3');
    expect(hintOf('tab-next', true)).toBe('Ctrl Tab');
    expect(hintOf('tab-prev', true)).toBe('Ctrl Shift Tab');
  });
});

describe('Next pane', () => {
  it('Alt+\\ in a browser, Ctrl+\\ in the desktop app, same id', () => {
    expect(matchShortcut(ev({ key: '«', code: 'Backslash', altKey: true }))).toBe('pane-next');
    expect(matchShortcut(ev({ key: '\\', ctrlKey: true }))).toBe('pane-next');
    expect(matchShortcut(ev({ key: '\\' }))).toBeUndefined();
  });
  it('the hint reads Alt \\ and Ctrl \\, not the raw code', () => {
    expect(hintOf('pane-next', false)).toBe('Alt \\');
    expect(hintOf('pane-next', true)).toBe('Ctrl \\');
  });
});

it('every row has words and either a key or a code', () => {
  for (const r of SHORTCUTS) { expect(r.words).not.toBe(''); expect(Boolean(r.key) !== Boolean(r.code)).toBe(true); }
});

describe('say', () => {
  const had = (globalThis as { window?: unknown }).window;
  afterEach(() => { (globalThis as { window?: unknown }).window = had; });
  it('sends a reins:say event with the text and the options', () => {
    const w = new EventTarget();
    (globalThis as { window?: unknown }).window = w;
    const got: Say[] = [];
    w.addEventListener(SAY, (e) => got.push((e as CustomEvent<Say>).detail));
    const run = () => {};
    say('Oops');
    say('Chat archived.', { calm: true, action: { label: 'Undo', run } });
    expect(got).toEqual([{ text: 'Oops' }, { text: 'Chat archived.', calm: true, action: { label: 'Undo', run } }]);
  });
  it('names the events for later tasks', () => {
    expect([EDIT_MESSAGE, CHAT_GONE, SAY]).toEqual(['reins:edit-message', 'reins:chat-gone', 'reins:say']);
  });
});
