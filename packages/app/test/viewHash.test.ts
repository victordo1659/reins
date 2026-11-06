import { describe, expect, it } from 'vitest';
import { readView, writeView } from '../src/viewHash.js';

describe('the address holds the session and the side', () => {
  it('reads the session and the side; a side the app does not have is no side', () => {
    expect(readView('#s=abc&v=memory')).toEqual({ s: 'abc', v: 'memory' });
    expect(readView('#v=playbooks')).toEqual({ s: null, v: 'playbooks' });
    expect(readView('#s=abc')).toEqual({ s: 'abc', v: null });
    expect(readView('#v=nowhere')).toEqual({ s: null, v: null });
    expect(readView('')).toEqual({ s: null, v: null });
  });

  it('writes the session first and the side second, and keeps every other part (the token) as it was', () => {
    expect(writeView('', 'abc', 'sessions')).toBe('s=abc&v=sessions');
    expect(writeView('#v=agents&token=t0k', null, 'memory')).toBe('v=memory&token=t0k');
    expect(writeView('#token=t0k&s=old', 'new', 'agents')).toBe('s=new&v=agents&token=t0k');
    expect(writeView('#s=abc&v=memory', null, 'memory')).toBe('s=abc&v=memory');
  });
});
