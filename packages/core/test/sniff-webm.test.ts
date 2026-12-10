import { describe, expect, it } from 'vitest';
import { sniff } from '../src/media.js';

describe('sniff webm', () => {
  it('the EBML head is audio/webm', () => {
    expect(sniff(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]))).toEqual({ mime: 'audio/webm', kind: 'audio' });
  });
});
