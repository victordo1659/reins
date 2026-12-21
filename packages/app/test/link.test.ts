// W49 T9: the "Reins is not answering" bar, as a pure step: a quiet stream shows it with the time, a word clears it, and "Reins is back" goes by itself.
import { describe, expect, it } from 'vitest';
import { BACK_MS, linkNext, type Link } from '../src/link.js';

describe('the link bar', () => {
  it('stays away while words come, shows the quiet time when they stop, says back once, then clears', () => {
    let l: Link = { gone: false };
    l = linkNext(l, 3_000, 1_000);
    expect(l).toEqual({ gone: false });
    l = linkNext(l, 13_000, 1_000);
    expect(l).toEqual({ gone: true, text: 'Reins is not answering (12 s)' });
    l = linkNext(l, 14_000, 1_000);
    expect(l.text).toBe('Reins is not answering (13 s)');
    l = linkNext(l, 15_000, 15_000);
    expect(l).toMatchObject({ gone: false, text: 'Reins is back' });
    const back = l;
    expect(linkNext(l, 15_000 + BACK_MS - 1, 15_000)).toBe(back);
    expect(linkNext(l, 15_000 + BACK_MS, 15_000)).toEqual({ gone: false });
  });
});
