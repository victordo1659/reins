import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOpen, readFolds, toggled, writeFolds } from '../src/railFold.js';

describe('folders of the chat list', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('are closed until one is opened, and that is kept', () => {
    expect(isOpen(readFolds(), '/a')).toBe(false);
    writeFolds(toggled(readFolds(), '/a'));
    expect(isOpen(readFolds(), '/a')).toBe(true);
    expect(isOpen(readFolds(), '/b')).toBe(false);
    writeFolds(toggled(readFolds(), '/a'));
    expect(isOpen(readFolds(), '/a')).toBe(false);
  });
  it('after "open all" a folder can be closed alone', () => {
    const f = toggled({ all: true, not: [] }, '/a');
    expect([isOpen(f, '/a'), isOpen(f, '/b')]).toEqual([false, true]);
  });
  it('broken storage reads as all closed', () => {
    localStorage.setItem('reins-folders', '{oops');
    expect(readFolds()).toEqual({ all: false, not: [] });
  });
});
