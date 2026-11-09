import { describe, expect, it } from 'vitest';
import { readView, writeView } from '../src/viewHash.js';

describe('the address holds the session and the side', () => {
  it('reads the session and the side; a side the app does not have is no side', () => {
    expect(readView('#s=abc&v=memory')).toEqual({ s: 'abc', v: 'memory', c: null, t: null, start: false });
    expect(readView('#v=playbooks')).toEqual({ s: null, v: 'playbooks', c: null, t: null, start: false });
    expect(readView('#s=abc')).toEqual({ s: 'abc', v: null, c: null, t: null, start: false });
    expect(readView('#v=nowhere')).toEqual({ s: null, v: null, c: null, t: null, start: false });
    expect(readView('')).toEqual({ s: null, v: null, c: null, t: null, start: false });
  });

  it('reads the change view (c), the playbook tab (t) and the front door (v=start)', () => {
    expect(readView('#s=a&v=sessions&c=r_0123abcd&t=blocks')).toEqual({ s: 'a', v: 'sessions', c: 'r_0123abcd', t: 'blocks', start: false });
    expect(readView('#v=start')).toEqual({ s: null, v: null, c: null, t: null, start: true });
    expect(readView('#s=a&t=other')).toEqual({ s: 'a', v: null, c: null, t: null, start: false });
  });

  it('writes the session first and the side second, and keeps every other part (the token) as it was', () => {
    expect(writeView('', 'abc', 'sessions')).toBe('s=abc&v=sessions');
    expect(writeView('#v=agents&token=t0k', null, 'memory')).toBe('v=memory&token=t0k');
    expect(writeView('#token=t0k&s=old', 'new', 'agents')).toBe('s=new&v=agents&token=t0k');
    expect(writeView('#s=abc&v=memory', null, 'memory')).toBe('s=abc&v=memory');
  });

  it('writes c, t and start; with no `more` an old c and t are dropped', () => {
    expect(writeView('#token=t0k', 'a', 'sessions', { c: 'folder' })).toBe('s=a&v=sessions&c=folder&token=t0k');
    expect(writeView('', 'a', 'sessions', { c: 'r_0123abcd', t: 'blocks' })).toBe('s=a&v=sessions&c=r_0123abcd&t=blocks');
    const start = writeView('#s=old&v=sessions&token=t0k', null, 'sessions', { start: true });
    expect(start).toContain('v=start');
    expect(start).not.toContain('v=sessions');
    expect(start).toContain('token=t0k');
    expect(writeView('#s=a&v=sessions&c=folder&t=blocks&token=t0k', null, 'sessions')).toBe('s=a&v=sessions&token=t0k');
  });
});
