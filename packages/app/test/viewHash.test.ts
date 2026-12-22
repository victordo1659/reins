import { describe, expect, it } from 'vitest';
import { newEntry, readView, withoutSet, writeView } from '../src/viewHash.js';

describe('the address holds the session and the side', () => {
  it('reads the session and the side; a side the app does not have is no side', () => {
    expect(readView('#s=abc&v=memory')).toEqual({ s: 'abc', v: 'memory', c: null, t: null, start: false, set: null, f: null });
    expect(readView('#v=playbooks')).toEqual({ s: null, v: 'playbooks', c: null, t: null, start: false, set: null, f: null });
    expect(readView('#s=abc')).toEqual({ s: 'abc', v: null, c: null, t: null, start: false, set: null, f: null });
    expect(readView('#v=nowhere')).toEqual({ s: null, v: null, c: null, t: null, start: false, set: null, f: null });
    expect(readView('')).toEqual({ s: null, v: null, c: null, t: null, start: false, set: null, f: null });
  });

  it('reads the change view (c), the playbook tab (t) and the front door (v=start)', () => {
    expect(readView('#s=a&v=sessions&c=r_0123abcd&t=blocks')).toEqual({ s: 'a', v: 'sessions', c: 'r_0123abcd', t: 'blocks', start: false, set: null, f: null });
    expect(readView('#v=start')).toEqual({ s: null, v: null, c: null, t: null, start: true, set: null, f: null });
    expect(readView('#s=a&t=other')).toEqual({ s: 'a', v: null, c: null, t: null, start: false, set: null, f: null });
  });

  it('reads the open Settings section (set); an empty one is closed', () => {
    expect(readView('#v=agents&set=memory').set).toBe('memory');
    expect(readView('#v=agents&set=').set).toBeNull();
    expect(readView('#v=agents').set).toBeNull();
  });

  it('reads the open file (f) and the Files side; f keeps its slashes and c keeps working', () => {
    expect(readView('#s=a&v=files&f=src%2Fa.ts')).toMatchObject({ v: 'files', f: 'src/a.ts', c: null });
    expect(readView('#s=a&v=sessions&c=folder').f).toBeNull();
    expect(readView('#s=a&v=sessions&c=folder&f=x.ts')).toMatchObject({ c: 'folder', f: 'x.ts' });
    expect(readView('#v=files&f=').f).toBeNull();
  });

  it('reads the Usage page, so a reload keeps it', () => {
    expect(readView('#s=a&v=usage').v).toBe('usage');
  });

  it('writes f after c and t, and drops an old f unless given', () => {
    expect(writeView('', 'a', 'files', { f: 'src/a.ts' })).toBe('s=a&v=files&f=src%2Fa.ts');
    expect(writeView('#token=t0k', 'a', 'sessions', { c: 'folder', f: 'x.ts' })).toBe('s=a&v=sessions&c=folder&f=x.ts&token=t0k');
    expect(writeView('#s=a&v=files&f=x.ts&token=t0k', null, 'files')).toBe('s=a&v=files&token=t0k');
    expect(writeView('#s=a&v=files&c=folder', null, 'files', { c: 'folder' })).toBe('s=a&v=files&c=folder');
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

  it('writes set last when given', () => {
    expect(writeView('#token=t0k', 'a', 'sessions', { c: 'folder', set: 'memory' })).toBe('s=a&v=sessions&c=folder&set=memory&token=t0k');
    expect(writeView('', null, 'agents', { set: 'providers' })).toBe('v=agents&set=providers');
  });

  it('writeView without set drops an old one and keeps the token', () => {
    expect(writeView('#v=agents&set=memory&token=t0k', null, 'agents')).toBe('v=agents&token=t0k');
  });

  it('withoutSet drops set and keeps s, v and the token', () => {
    expect(withoutSet('#s=a&v=sessions&set=memory&token=t0k')).toBe('s=a&v=sessions&token=t0k');
    expect(withoutSet('#v=agents')).toBe('v=agents');
  });
});

describe('the new pages and the open detail (W53)', () => {
  it('schedule, inbox and mods survive a round trip (F1)', () => {
    for (const v of ['schedule', 'inbox', 'mods'] as const) expect(readView(`#${writeView('', null, v)}`).v).toBe(v);
  });
  it('writes and reads d, and drops an old one unless given', () => {
    expect(writeView('#token=t0k', null, 'schedule', { d: 'job1' })).toBe('v=schedule&d=job1&token=t0k');
    expect(readView('#v=schedule&d=job1').d).toBe('job1');
    expect(writeView('#v=schedule&d=job1', null, 'mods')).toBe('v=mods');
  });
  it('set=mods is the Mods page', () => {
    expect(readView('#s=a&v=agents&set=mods')).toMatchObject({ v: 'mods', set: null });
  });
  it('opening a detail is a new entry, so Back closes it', () => {
    expect(newEntry(readView('#v=mods'), readView('#v=mods&d=x'))).toBe(true);
  });
});

describe('a new history entry', () => {
  const at = (hash: string) => readView(hash);
  it('opening Settings, switching section and Close only replace', () => {
    expect(newEntry(at('#v=agents'), at('#v=agents&set=providers'))).toBe(false);
    expect(newEntry(at('#v=agents&set=providers'), at('#v=agents&set=memory'))).toBe(false);
    expect(newEntry(at('#v=agents&set=providers'), at('#v=agents'))).toBe(false);
  });
  it('leave by side pushes', () => {
    expect(newEntry(at('#v=agents&set=providers'), at('#v=sessions'))).toBe(true);
  });
  it('a side change outside Settings pushes', () => {
    expect(newEntry(at('#v=agents'), at('#v=playbooks'))).toBe(true);
  });
  it('a chat, tab or view change pushes; nothing changed does not', () => {
    expect(newEntry(at('#v=sessions&c=folder'), at('#v=sessions'))).toBe(true);
    expect(newEntry(at('#v=sessions&t=blocks'), at('#v=sessions'))).toBe(true);
    expect(newEntry(at('#v=start'), at('#v=agents'))).toBe(true);
    expect(newEntry(at('#v=agents'), at('#v=agents'))).toBe(false);
  });
  it('opening or closing a file pushes, so Back closes it', () => {
    expect(newEntry(at('#s=a&v=files'), at('#s=a&v=files&f=x.ts'))).toBe(true);
    expect(newEntry(at('#s=a&v=files&f=x.ts'), at('#s=a&v=files'))).toBe(true);
    expect(newEntry(at('#s=a&v=files&f=x.ts'), at('#s=a&v=files&f=x.ts'))).toBe(false);
  });
});
