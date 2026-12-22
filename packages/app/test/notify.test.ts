import { describe, it, expect, vi, afterEach } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { changes, holdFocus, isDesktop, noteTag, notifyChosen, otherFocused, shouldNotify } from '../src/notify.js';
import { finishReplay, initial, reduceAll } from '../src/state.js';

let seq = 0;
const row = (type: string, data: unknown, runId?: string): LogRow => ({ sessionId: 's1', seq: ++seq, ts: 1, type, data, ...(runId ? { runId } : {}) } as LogRow);
const base = () => reduceAll(initial(), [row('session_created', { cwd: '/p', title: 'Refactor the rail' })], 0);
const live = () => finishReplay(base());
const then = (st: ReturnType<typeof base>, ...rows: LogRow[]) => reduceAll(st, rows, 0);

describe('changes', () => {
  it('a session newly waiting is one note, with its title', () => {
    const prev = live();
    const next = then(prev, row('status', { status: 'waiting' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Needs you' }]);
  });

  it('a session that was already waiting says nothing', () => {
    const prev = then(live(), row('status', { status: 'waiting' }));
    expect(changes(prev, then(prev, row('text', { text: 'x' })))).toEqual([]);
  });

  it('a run newly ended is one note', () => {
    const prev = then(live(), row('run_started', { workflow: 'bug-fix', steps: [] }, 'r1'));
    const next = then(prev, row('run_finished', {}, 'r1'));
    const [n, ...rest] = changes(prev, next);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ sessionId: 's1', title: 'Refactor the rail' });
    expect(n!.body).toMatch(/^Done/);
  });

  it('says nothing while the log is still replaying', () => {
    const prev = base();
    const next = then(prev, row('status', { status: 'waiting' }));
    expect(changes(prev, next)).toEqual([]);
  });

  it('an open question on a running session is one note', () => {
    const prev = then(live(), row('status', { status: 'running' }));
    const next = then(prev, row('question', { id: 'q1', kind: 'tool', prompt: 'Wants to run npm test' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Needs you' }]);
  });

  it('a plain job going from running to idle says Done', () => {
    const prev = then(live(), row('message', { role: 'user', text: 'hi' }), row('status', { status: 'running' }));
    const next = then(prev, row('turn_ended', { cost: 0.1 }), row('status', { status: 'idle' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Done' }]);
  });

  it('a plain job that failed says Failed, with the error cut to 120 characters', () => {
    const prev = then(live(), row('message', { role: 'user', text: 'hi' }), row('status', { status: 'running' }));
    const next = then(prev, row('turn_failed', { error: 'x'.repeat(300) }), row('status', { status: 'idle' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: `Failed: ${'x'.repeat(120)}` }]);
  });

  it('a turn_failed then turn_ended (paid compaction) still says Failed', () => {
    const prev = then(live(), row('message', { role: 'user', text: 'hi' }), row('status', { status: 'running' }));
    const next = then(prev, row('turn_failed', { error: 'boom' }), row('turn_ended', { cost: 0.2 }), row('status', { status: 'idle' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Failed: boom' }]);
  });

  it('an old failure before the last message does not make a later job fail', () => {
    const prev = then(live(), row('turn_failed', { error: 'old' }), row('message', { role: 'user', text: 'again' }), row('status', { status: 'running' }));
    const next = then(prev, row('status', { status: 'idle' }));
    expect(changes(prev, next)[0]!.body).toBe('Done');
  });

  it('a running session that becomes closed says nothing', () => {
    const prev = then(live(), row('status', { status: 'running' }));
    expect(changes(prev, then(prev, row('status', { status: 'closed' })))).toEqual([]);
  });

  it('a plain job after an ended run says Done, not the old run words', () => {
    const ended = then(live(), row('run_started', { workflow: 'bug-fix', steps: [] }, 'r1'), row('run_finished', {}, 'r1'));
    const prev = then(ended, row('message', { role: 'user', text: 'more' }), row('status', { status: 'running' }));
    const next = then(prev, row('status', { status: 'idle' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Done' }]);
  });

  it('a playbook run that ends gives exactly one note', () => {
    const prev = then(live(), row('run_started', { workflow: 'bug-fix', steps: [] }, 'r1'), row('status', { status: 'running' }));
    const next = then(prev, row('run_finished', {}, 'r1'), row('status', { status: 'idle' }));
    const notes = changes(prev, next);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toMatch(/^Done/);
  });

  it('going from waiting to idle says nothing', () => {
    const prev = then(live(), row('status', { status: 'waiting' }));
    expect(changes(prev, then(prev, row('status', { status: 'idle' })))).toEqual([]);
  });
});

describe('isDesktop', () => {
  it('is true for an Electron user agent and false for Chrome', () => {
    expect(isDesktop('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Electron/45.0.0 Safari/537.36')).toBe(true);
    expect(isDesktop('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36')).toBe(false);
  });
});

describe('otherFocused (W59)', () => {
  // A browser's lock list, shared by the windows: `others` are the locks other windows hold.
  const browser = (others: number) => {
    const mine: Array<{ name: string }> = [];
    const on: Record<string, () => void> = {};
    vi.stubGlobal('navigator', { locks: {
      request: (name: string, _o: unknown, f: () => Promise<void>) => { const l = { name }; mine.push(l); return f().then(() => { mine.splice(mine.indexOf(l), 1); }); },
      query: async () => ({ held: [...mine, ...Array.from({ length: others }, () => ({ name: 'reins-focus' })), { name: 'other-lock' }] }),
    } });
    vi.stubGlobal('window', { addEventListener: (k: string, f: () => void) => { on[k] = f; }, removeEventListener: () => {} });
    vi.stubGlobal('document', { hasFocus: () => true });
    return { mine, on };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("is true for another window's lock", async () => {
    browser(1);
    const stop = holdFocus();
    expect(await otherFocused()).toBe(true);
    stop();
  });
  it('is false for our own lock only, and the lock goes on blur and comes back on focus', async () => {
    const b = browser(0);
    const stop = holdFocus();
    expect(b.mine).toHaveLength(1);
    expect(await otherFocused()).toBe(false);
    b.on.blur!();
    await new Promise((r) => setTimeout(r, 0));
    expect(b.mine).toHaveLength(0);
    b.on.focus!();
    b.on.focus!();
    expect(b.mine).toHaveLength(1);
    stop();
  });
  it('is false with no navigator.locks', async () => {
    vi.stubGlobal('navigator', {});
    holdFocus()();
    expect(await otherFocused()).toBe(false);
  });
});

describe('the choice and the tag (W59)', () => {
  it('on when chosen; the desktop app is on with no choice', () => {
    const desktop = 'x Electron/45.0.0 y';
    expect(notifyChosen('1', 'Chrome')).toBe(true);
    expect(notifyChosen('0', desktop)).toBe(false);
    expect(notifyChosen(null, desktop)).toBe(true);
    expect(notifyChosen(null, 'Chrome')).toBe(false);
  });
  it('an alert with no chat has a tag too, so two windows show it once', () => {
    expect(noteTag({ sessionId: 's1', title: 'Run', body: 'Task A failed' })).toBe('s1');
    expect(noteTag({ sessionId: '', title: 'Run', body: 'Task A failed' })).toBe('RunTask A failed');
  });
  it('a failed lock check counts as no other window with the focus', async () => {
    vi.stubGlobal('navigator', { locks: { query: async () => { throw new Error('no'); } } });
    await expect(otherFocused()).resolves.toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('shouldNotify', () => {
  const ok = { enabled: true, supported: true, granted: true, focused: false };
  it('needs the opt-in, support, permission and a window that is not focused', () => {
    expect(shouldNotify(ok)).toBe(true);
    expect(shouldNotify({ ...ok, enabled: false })).toBe(false);
    expect(shouldNotify({ ...ok, supported: false })).toBe(false);
    expect(shouldNotify({ ...ok, granted: false })).toBe(false);
    expect(shouldNotify({ ...ok, focused: true })).toBe(false);
  });
});
