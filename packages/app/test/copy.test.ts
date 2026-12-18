// W42 T5: copyText uses the clipboard when there is one, else a hidden textarea and execCommand('copy') (a plain http page is not a secure context).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../src/copy.js';

afterEach(() => { vi.unstubAllGlobals(); });

const fakeDoc = (ok: boolean) => {
  const area = { value: '', style: {} as Record<string, string>, select: vi.fn(), setAttribute: vi.fn(), remove: vi.fn() };
  const doc = { createElement: vi.fn(() => area), body: { append: vi.fn() }, execCommand: vi.fn(() => ok) };
  return { area, doc };
};

describe('copyText', () => {
  it('writes through navigator.clipboard when it is there', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('falls back to a hidden textarea when navigator.clipboard is undefined', async () => {
    const { area, doc } = fakeDoc(true);
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', doc);
    expect(await copyText('plain http')).toBe(true);
    expect(area.value).toBe('plain http');
    expect(doc.execCommand).toHaveBeenCalledWith('copy');
    expect(area.remove).toHaveBeenCalled();
  });

  it('falls back too when the clipboard refuses, and says false when the fallback fails', async () => {
    const { doc } = fakeDoc(false);
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('denied'); } } });
    vi.stubGlobal('document', doc);
    expect(await copyText('x')).toBe(false);
    expect(doc.execCommand).toHaveBeenCalled();
  });
});
