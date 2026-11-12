import { describe, expect, it } from 'vitest';
import { exportName } from '../src/chat-export.js';

describe('exportName', () => {
  it('lower-cases a normal title and adds .md', () => {
    expect(exportName('Fix The Login Bug')).toBe('fix-the-login-bug.md');
  });

  it('joins runs of punctuation and spaces with one dash and trims the ends', () => {
    expect(exportName('  Hello,   world!! (v2) -- final?  ')).toBe('hello-world-v2-final.md');
  });

  it('keeps accented letters in a Vietnamese title', () => {
    expect(exportName('Sửa lỗi đăng nhập')).toBe('sửa-lỗi-đăng-nhập.md');
  });

  it('falls back to chat when nothing is left', () => {
    expect(exportName('')).toBe('chat.md');
    expect(exportName('  ?!  ')).toBe('chat.md');
  });

  it('cuts the slug at 60 characters', () => {
    expect(exportName('a'.repeat(100))).toBe(`${'a'.repeat(60)}.md`);
  });

  it('does not end the cut slug with a dash', () => {
    // the 60th character of the raw slug lands on a dash
    const name = exportName(`${'a'.repeat(59)} bbb`);
    expect(name).toBe(`${'a'.repeat(59)}.md`);
  });
});
