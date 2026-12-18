import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readUnsent, writeUnsent, clearUnsent, flushUnsent, pruneUnsent } from '../src/unsent.js';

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
