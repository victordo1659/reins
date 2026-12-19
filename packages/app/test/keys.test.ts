import { describe, expect, it } from 'vitest';
import { isTyping, KEYS, keyWords, matchKey } from '../src/keys.js';

const ev = (key: string, m: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({ key, ctrl: !!m.ctrl, shift: !!m.shift, alt: !!m.alt });

describe('keys', () => {
  it('every row matches its own event and no other row does', () => {
    for (const r of KEYS) {
      const e = ev(r.key, { ctrl: r.ctrl, shift: r.shift, alt: r.alt });
      const hits = KEYS.filter((x) => (x.on === 'any' || x.on === r.on) && x.key.toLowerCase() === e.key.toLowerCase() && !!x.ctrl === e.ctrl && !!x.shift === e.shift && !!x.alt === e.alt);
      expect(matchKey(e, r.on)).toBe(r.act);
      expect(hits).toEqual([r]);
    }
  });
  it('no two rows share key, modifiers and target', () => {
    const ids = KEYS.map((r) => [r.key.toLowerCase(), !!r.ctrl, !!r.shift, !!r.alt, r.on].join('|'));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('the acts D27 removes have no row', () => {
    const gone = ['copy', 'cut', 'paste', 'selectAll', 'extendPrev', 'extendNext', 'nudge', 'nestIn', 'nestOut', 'detach', 'attach', 'putEnd'];
    expect(KEYS.filter((r) => gone.includes(r.act))).toEqual([]);
  });
  it('undo and redo', () => {
    expect(matchKey(ev('z', { ctrl: true }), 'any')).toBe('undo');
    expect(matchKey(ev('Z', { ctrl: true, shift: true }), 'any')).toBe('redo');
    expect(matchKey(ev('y', { ctrl: true }), 'any')).toBe('redo');
  });
  it('Delete and Backspace delete a block, not the viewport', () => {
    expect(matchKey(ev('Delete'), 'block')).toBe('delete');
    expect(matchKey(ev('Backspace'), 'block')).toBe('delete');
    expect(matchKey(ev('Delete'), 'any')).toBeUndefined();
  });
  it('Delete and Backspace on the viewport delete the selection', () => {
    expect(matchKey(ev('Delete'), 'view')).toBe('delete');
    expect(matchKey(ev('Backspace'), 'view')).toBe('delete');
  });
  it('Delete and Backspace on a link arrow delete the link', () => {
    expect(matchKey(ev('Delete'), 'link')).toBe('deleteLink');
    expect(matchKey(ev('Backspace'), 'link')).toBe('deleteLink');
    expect(matchKey(ev('ContextMenu'), 'link')).toBe('menu');
    expect(matchKey(ev('Enter'), 'link')).toBe('select');   // the same as a click on it
    expect(matchKey(ev(' '), 'link')).toBe('select');
  });
  it('Alt+Up and Alt+Down move a block; Alt+Left and Alt+Right mean nothing', () => {
    expect(matchKey(ev('ArrowUp', { alt: true }), 'block')).toBe('moveUp');
    expect(matchKey(ev('ArrowDown', { alt: true }), 'block')).toBe('moveDown');
    expect(matchKey(ev('ArrowRight', { alt: true }), 'block')).toBeUndefined();
    expect(matchKey(ev('ArrowLeft', { alt: true }), 'block')).toBeUndefined();
    expect(matchKey(ev('ArrowUp'), 'block')).toBe('focusPrev');
  });
  it('Ctrl+A, Ctrl+C, Ctrl+X and Ctrl+V are free; Ctrl+D duplicates', () => {
    for (const key of ['a', 'c', 'x', 'v']) {
      expect(matchKey(ev(key, { ctrl: true }), 'any')).toBeUndefined();
      expect(matchKey(ev(key.toUpperCase(), { ctrl: true }), 'block')).toBeUndefined();
    }
    expect(matchKey(ev('d', { ctrl: true }), 'any')).toBe('duplicate');
    expect(matchKey(ev('D', { ctrl: true }), 'block')).toBe('duplicate');
    expect(matchKey(ev('d'), 'any')).toBeUndefined();
  });
  it('the ContextMenu key and Shift+F10 open the menu, from the viewport or a block', () => {
    for (const on of ['any', 'block'] as const) {
      expect(matchKey(ev('ContextMenu'), on)).toBe('menu');
      expect(matchKey(ev('F10', { shift: true }), on)).toBe('menu');
    }
    expect(matchKey(ev('F10'), 'any')).toBeUndefined();
  });
  it('Up / Down move the focus between blocks, Shift does not extend; the viewport pans with the arrows', () => {
    for (const on of ['block', 'positioned'] as const) {
      expect(matchKey(ev('ArrowUp'), on)).toBe('focusPrev');
      expect(matchKey(ev('ArrowDown'), on)).toBe('focusNext');
      expect(matchKey(ev('ArrowUp', { shift: true }), on)).toBeUndefined();
      expect(matchKey(ev('ArrowDown', { shift: true }), on)).toBeUndefined();
    }
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      expect(matchKey(ev(key), 'view')).toBe('pan');
      expect(matchKey(ev(key), 'any')).toBeUndefined();
      expect(matchKey(ev(key, { alt: true }), 'view')).toBeUndefined();
    }
    expect(matchKey(ev('ArrowLeft'), 'block')).toBeUndefined();
  });
  it('a free or loose block still answers the block keys', () => {
    expect(matchKey(ev('Delete'), 'positioned')).toBe('delete');
    expect(matchKey(ev('Enter'), 'positioned')).toBe('select');
    expect(matchKey(ev('Enter'), 'view')).toBeUndefined();
    expect(matchKey(ev('ArrowUp', { alt: true }), 'positioned')).toBe('moveUp');
    expect(matchKey(ev('ArrowUp', { alt: true }), 'view')).toBeUndefined();
  });
  it('Alt+C adds a Check after a node, and only on a node', () => {
    expect(matchKey(ev('c', { alt: true }), 'block')).toBe('addCheck');
    expect(matchKey(ev('C', { alt: true }), 'positioned')).toBe('addCheck');
    expect(matchKey(ev('c', { alt: true }), 'view')).toBeUndefined();
    expect(matchKey(ev('c', { alt: true }), 'any')).toBeUndefined();
    expect(matchKey(ev('c', { ctrl: true }), 'block')).toBeUndefined();
  });
  it('an extra modifier does not match', () => {
    expect(matchKey(ev('z', { ctrl: true, alt: true }), 'any')).toBeUndefined();
    expect(matchKey(ev('Escape', { shift: true }), 'any')).toBeUndefined();
  });
  it('isTyping is true for input, textarea and select only', () => {
    for (const t of ['INPUT', 'TEXTAREA', 'SELECT']) expect(isTyping(t)).toBe(true);
    for (const t of ['DIV', 'BUTTON']) expect(isTyping(t)).toBe(false);
  });
});

describe('keyWords', () => {
  it('reads the words of a key from the same table the keys use', () => {
    expect(keyWords('duplicate')).toBe('Ctrl D');
    expect(keyWords('moveUp')).toBe('Alt Up');
    expect(keyWords('redo')).toBe('Ctrl Shift Z, Ctrl Y');
    expect(keyWords('fit')).toBe('Shift 1');
    expect(keyWords('escape')).toBe('Esc');
  });
  it('every act the table has gives some words', () => {
    for (const r of KEYS) expect(keyWords(r.act)).not.toBe('');
  });
});
