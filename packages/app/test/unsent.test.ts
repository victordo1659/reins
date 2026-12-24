import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readUnsent, writeUnsent, clearUnsent, flushUnsent, onUnsent, pruneUnsent, readBox, takesUnsent, unpackBox, writeBox } from '../src/unsent.js';

const mem = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); },
    key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
};

describe('unsent text', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', mem()); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('writes after 300 ms and reads back', () => {
    writeUnsent('a', 'hello');
    expect(localStorage.getItem('reins-unsent:a')).toBeNull();
    vi.advanceTimersByTime(300);
    expect(localStorage.getItem('reins-unsent:a')).toBe('hello');
    expect(readUnsent('a')).toBe('hello');
    expect(readUnsent('b')).toBe('');
  });

  it('empty text removes the key', () => {
    localStorage.setItem('reins-unsent:a', 'x');
    writeUnsent('a', '');
    vi.advanceTimersByTime(300);
    expect(localStorage.getItem('reins-unsent:a')).toBeNull();
  });

  it('clear drops the key and any pending write', () => {
    writeUnsent('a', 'x');
    clearUnsent('a');
    vi.advanceTimersByTime(300);
    expect(readUnsent('a')).toBe('');
  });

  it('a pending write is flushed at once (unmount, pagehide)', () => {
    writeUnsent('a', 'quick');
    flushUnsent('a');
    expect(localStorage.getItem('reins-unsent:a')).toBe('quick');
    vi.advanceTimersByTime(300);
    expect(localStorage.getItem('reins-unsent:a')).toBe('quick');
  });

  it('onUnsent hears another window, for its own chat only, with the text and with empty', () => {
    const on = new Set<(e: unknown) => void>();
    vi.stubGlobal('window', { addEventListener: (k: string, f: (e: unknown) => void) => { if (k === 'storage') on.add(f); }, removeEventListener: (_k: string, f: (e: unknown) => void) => { on.delete(f); } });
    const storage = (key: string, newValue: string | null, oldValue: string | null = null) => { for (const f of on) f({ key, newValue, oldValue }); };
    const got: string[][] = [];
    const stop = onUnsent('a', (t, old) => got.push([t, old]));
    storage('reins-unsent:b', 'no');
    storage('reins-unsent:a', 'hi');
    storage('reins-unsent:a', null, 'hi');
    expect(got).toEqual([['hi', ''], ['', 'hi']]);
    stop();
    storage('reins-unsent:a', 'late');
    expect(got).toHaveLength(2);
  });

  it('the box takes another window\'s text when it has no focus or holds the text from before, never during an edit', () => {
    expect(takesUnsent({ box: 'abc', old: 'abc', focused: true, editing: false })).toBe(true);    // switched at once: the save came late
    expect(takesUnsent({ box: 'typed here', old: 'abc', focused: true, editing: false })).toBe(false);
    expect(takesUnsent({ box: 'typed here', old: 'abc', focused: false, editing: false })).toBe(true);
    expect(takesUnsent({ box: 'abc', old: 'abc', focused: false, editing: true })).toBe(false);
  });

  it('a pending write goes out when the window loses the focus', async () => {
    const on: Record<string, () => void> = {};
    vi.stubGlobal('window', { addEventListener: (k: string, f: () => void) => { on[k] = f; }, removeEventListener: () => {} });
    vi.resetModules();
    const fresh = await import('../src/unsent.js');
    fresh.writeUnsent('a', 'typed');
    on.blur!();
    expect(localStorage.getItem('reins-unsent:a')).toBe('typed');
  });

  it('files, chips and the template are kept beside the text, and pruned with it', () => {
    const media = [{ sha: 'f'.repeat(64), name: 'a.png', mime: 'image/png', kind: 'image' as const, size: 9, tokens: 5 }];
    const box = { chips: [{ name: 'goal', kind: 'tags' as const, arg: 'x' }], media, template: { id: 't', label: 'T' } };
    writeBox('a', box);
    vi.advanceTimersByTime(300);
    expect(readBox('a')).toEqual(box);
    expect(readUnsent('a')).toBe('');
    pruneUnsent(['a']);
    expect(readBox('a')).toEqual(box);
    pruneUnsent([]);
    expect(readBox('a')).toEqual({ chips: [], media: [] });
  });

  it('an empty box leaves no key, and broken storage reads as empty', () => {
    writeBox('a', { chips: [], media: [] });
    vi.advanceTimersByTime(300);
    expect(localStorage.length).toBe(0);
    for (const s of ['{oops', '[]', '{"media":[{"sha":1}],"chips":"no"}']) expect(unpackBox(s)).toEqual({ chips: [], media: [] });
  });

  it('prune keeps only the chats named', () => {
    localStorage.setItem('reins-unsent:a', '1');
    localStorage.setItem('reins-unsent:gone', '2');
    localStorage.setItem('other', '3');
    pruneUnsent(['a']);
    expect(localStorage.getItem('reins-unsent:gone')).toBeNull();
    expect(localStorage.getItem('reins-unsent:a')).toBe('1');
    expect(localStorage.getItem('other')).toBe('3');
  });
});
