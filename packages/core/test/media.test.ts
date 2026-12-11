import { describe, expect, it } from 'vitest';
import { kindOf, mediaTokens, SHA_RULE, SNIFF, sniff } from '../src/media.js';

const bytes = (...n: number[]) => Uint8Array.from(n);
const ascii = (s: string) => new TextEncoder().encode(s);
const at = (head: Uint8Array, offset: number, size = 32) => {
  const out = new Uint8Array(size);
  out.set(head, offset);
  return out;
};

describe('sniff', () => {
  const cases: Array<[string, Uint8Array, string, string]> = [
    ['png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/png', 'image'],
    ['jpeg', bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg', 'image'],
    ['gif', ascii('GIF89a'), 'image/gif', 'image'],
    ['webp', Uint8Array.from([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 ')]), 'image/webp', 'image'],
    ['pdf', ascii('%PDF-1.7\n'), 'application/pdf', 'file'],
    ['mp3 id3', ascii('ID3\x03\x00'), 'audio/mpeg', 'audio'],
    ['mp3 frame', bytes(0xff, 0xfb, 0x90, 0x00), 'audio/mpeg', 'audio'],
    ['wav', Uint8Array.from([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVEfmt ')]), 'audio/wav', 'audio'],
    ['ogg', ascii('OggS\x00\x02'), 'audio/ogg', 'audio'],
    ['flac', ascii('fLaC\x00\x00'), 'audio/flac', 'audio'],
    ['m4a', Uint8Array.from([0, 0, 0, 0x20, ...ascii('ftypM4A '), 0, 0]), 'audio/mp4', 'audio'],
  ];
  for (const [name, head, mime, kind] of cases) {
    it(`names ${name}`, () => expect(sniff(head)).toEqual({ mime, kind }));
  }

  it('does not mix a wav with a webp (both start RIFF)', () => {
    expect(sniff(Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('AVI ')])).mime).toBe('application/octet-stream');
  });
  it('plain text is text/plain, a file', () => expect(sniff(ascii('hello é\n'))).toEqual({ mime: 'text/plain', kind: 'file' }));
  it('an empty head is text', () => expect(sniff(new Uint8Array()).mime).toBe('text/plain'));
  it('a NUL, or bytes that are not UTF-8, is octet-stream', () => {
    expect(sniff(bytes(0x68, 0x00, 0x69))).toEqual({ mime: 'application/octet-stream', kind: 'file' });
    expect(sniff(bytes(0xc3, 0x28))).toEqual({ mime: 'application/octet-stream', kind: 'file' });
  });
  it('a magic that is not at its offset does not match', () => {
    expect(sniff(at(ascii('%PDF'), 4)).mime).toBe('application/octet-stream');
  });
  it('a head cut in the middle of a character is still text', () => {
    expect(sniff(Uint8Array.from([...ascii('ab'), 0xc3])).mime).toBe('text/plain');
  });
});

describe('kindOf and the sha rule', () => {
  it('follows the mime', () => {
    expect(kindOf('image/png')).toBe('image');
    expect(kindOf('audio/mpeg')).toBe('audio');
    expect(kindOf('application/pdf')).toBe('file');
    expect(kindOf('text/plain')).toBe('file');
    expect(kindOf('application/octet-stream')).toBe('file');
    expect(kindOf('video/mp4')).toBe('file');
    expect(sniff(ascii('\0\0\0\x18ftypisom'))).toEqual({ mime: 'video/mp4', kind: 'file' });
    for (const brand of ['mp42', 'mp41', 'iso2', 'avc1']) expect(sniff(ascii(`\0\0\0\x18ftyp${brand}`)).mime, brand).toBe('video/mp4');
  });
  it('every SNIFF row agrees with kindOf', () => {
    for (const r of SNIFF) expect(kindOf(r.mime)).toBe(r.kind);
  });
  it('SHA_RULE takes 64 lower case hex only', () => {
    expect(SHA_RULE.test('a'.repeat(64))).toBe(true);
    expect(SHA_RULE.test('A'.repeat(64))).toBe(false);
    expect(SHA_RULE.test('a'.repeat(63))).toBe(false);
    expect(SHA_RULE.test(`../${'a'.repeat(61)}`)).toBe(false);
  });
});

describe('mediaTokens', () => {
  it('an image is a flat 1,600', () => expect(mediaTokens('image/png', bytes(1, 2, 3))).toBe(1600));
  it('audio is 0 (never sent)', () => expect(mediaTokens('audio/mpeg', new Uint8Array(4000))).toBe(0));
  it('a text file is size / 4, rounded up', () => expect(mediaTokens('text/plain', ascii('abcde'))).toBe(2));
  it('a pdf is 2,000 a page; /Type /Pages is not a page', () => {
    const pdf = ascii('%PDF-1.4 << /Type /Pages /Kids [] >> << /Type /Page >> << /Type/Page >> << /Type /Pages >>');
    expect(mediaTokens('application/pdf', pdf)).toBe(4000);
  });
  it('a pdf with no page marker is one page', () => expect(mediaTokens('application/pdf', ascii('%PDF-1.5 objstm'))).toBe(2000));
  it('other binary is 0', () => expect(mediaTokens('application/octet-stream', bytes(0, 1))).toBe(0));
});
