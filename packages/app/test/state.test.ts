import { describe, it, expect, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import {
  afterOf, finishReplay, initial, isFresh, loadSessions, mergeOutput, openQuestions, pageTitle, railGroups, reduce, reduceAll, takeRefill, title, type State,
} from '../src/state.js';

const S = 's1';
let seq = 0;
const row = (type: string, data: unknown = {}, o: { runId?: string; ts?: number; sessionId?: string; seq?: number } = {}): LogRow => ({
  sessionId: o.sessionId ?? S, seq: o.seq ?? ++seq, ts: o.ts ?? 1000 + seq, type, data, ...(o.runId ? { runId: o.runId } : {}),
});
const fold = (rows: LogRow[], loadedAt = 0, from: State = initial()) => rows.reduce((st, r) => reduce(st, r, loadedAt), from);
const eng = (data: object, o = {}) => row('engine', data, o);
const created = (extra: object = {}) => row('session_created', { id: S, cwd: 'D:\\p\\one', engine: 'claude', autoApprove: false, ...extra });

describe('initial replay boundary', () => {
  it('keeps both batches of replay rows still until and after the replay finishes', () => {
    seq = 0;
    const first = reduceAll(initial(), [created(), eng({ type: 'text', text: 'first' }, { ts: 9999999999999 })], 0);
    expect(first.sessions[S]!.rows.some((r) => isFresh(first.sessions[S]!, r.seq))).toBe(false);
    const second = reduceAll(first, [eng({ type: 'tool_call', tool: 'Read' }), eng({ type: 'text', text: 'second' })], 0);
    expect(second.sessions[S]!.rows.some((r) => isFresh(second.sessions[S]!, r.seq))).toBe(false);
    const loaded = finishReplay(second);
    expect(loaded.sessions[S]!.rows.some((r) => isFresh(loaded.sessions[S]!, r.seq))).toBe(false);
    expect(first.sessions[S]!.replaySeq).toBeUndefined();
  });

  it('marks rows after replay fresh, preserves the boundary through state changes, and respects mount seq', () => {
    seq = 0;
    let loaded = finishReplay(reduceAll(initial(), [created()], 0));
    loaded = loadSessions(loaded, [{ id: 's2', cwd: 'c', status: 'idle' }]);
    const live = eng({ type: 'text', text: 'live' }, { ts: 0 });
    const fresh = reduceAll(loaded, [live, row('cards_unsent', { cards: ['x'] })], 0);
    const consumed = takeRefill(fresh, S, '').state;
    expect(isFresh(consumed.sessions[S]!, live.seq)).toBe(true);
    expect(isFresh(consumed.sessions[S]!, live.seq, live.seq)).toBe(false);
    expect(finishReplay(consumed)).toBe(consumed);
    const newRow = row('engine', { type: 'text', text: 'new session' }, { sessionId: 's2', seq: 1 });
    const newer = reduceAll(consumed, [newRow], 0);
    expect(isFresh(newer.sessions.s2!, newRow.seq)).toBe(true);
  });
});

describe('model and engine', () => {
  it('session_created carries both, settings sets or deletes the model, loadSessions copies both', () => {
    seq = 0;
    let st = fold([created({ engine: 'claude', model: 'x' })]);
    expect(st.sessions[S]!.engine).toBe('claude');
    expect(st.sessions[S]!.model).toBe('x');
    st = fold([row('settings', { model: 'y' })], 0, st);
    expect(st.sessions[S]!.model).toBe('y');
    st = fold([row('settings', { model: '' })], 0, st);
    expect('model' in st.sessions[S]!).toBe(false);
    const loaded = loadSessions(initial(), [{ id: 's9', cwd: 'c', status: 'idle', engine: 'claude', model: 'm' }]);
    expect(loaded.sessions.s9).toMatchObject({ engine: 'claude', model: 'm' });
  });
  it('a switch to another provider moves the session there and drops a level that provider lacks', () => {
    seq = 0;
    let st = fold([created({ engine: 'alpha', effort: 'high' })]);
    st = fold([row('settings', { model: 'b1', engine: 'beta', effort: '' })], 0, st);
    expect(st.sessions[S]).toMatchObject({ engine: 'beta', model: 'b1' });
    expect('effort' in st.sessions[S]!).toBe(false);
  });
  it('the provider words and the usable providers come from /api/state, are replaced each time, and clear when the provider is back', () => {
    const words = 'This session uses zeta, which is not installed. Add it in Settings > Mods, or start a new session.';
    const view = { id: 's9', cwd: 'c', status: 'idle' as const, engine: 'zeta' };
    let st = loadSessions(initial(), [{ ...view, provider: { status: 'missing', words }, switchTo: [{ provider: 'alpha' }] }]);
    expect(st.sessions.s9).toMatchObject({ missing: words, installed: ['alpha'] });
    st = loadSessions(st, [{ ...view, provider: { status: 'ok' }, switchTo: [{ provider: 'alpha' }, { provider: 'zeta' }] }]);
    expect('missing' in st.sessions.s9!).toBe(false);
    expect(st.sessions.s9!.installed).toEqual(['alpha', 'zeta']);
    st = loadSessions(st, [view]); // a view with no provider facts (a just-created session) changes nothing
    expect(st.sessions.s9!.installed).toEqual(['alpha', 'zeta']);
  });
});

describe('reduce', () => {
  it('reduceAll matches reduce row by row, dedupes inside a batch, and never mutates the state it was given', () => {
    seq = 0;
    const first = fold([created()]);
    const before = first.sessions[S]!.rows;
    const batch = [row('message', { text: 'a' }), row('message', { text: 'b' })];
    const all = reduceAll(first, [...batch, batch[0]!], 0);
    expect(all.sessions[S]!.rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(all).toEqual(fold(batch, 0, first));
    expect(before).toHaveLength(1);
    expect(reduceAll(all, batch, 0)).toBe(all);
  });

  it('creates a session from its session_created row', () => {
    seq = 0;
    const s = fold([created()]).sessions[S]!;
    expect(s.cwd).toBe('D:\\p\\one');
    expect(s.status).toBe('idle');
    expect(s.rows).toHaveLength(1);
  });

  it('dedupes by (sessionId, seq) and keeps rows in seq order', () => {
    seq = 0;
    const a = row('message', { text: 'a' });
    const b = row('message', { text: 'b' });
    const s = fold([a, b, a, b, a]).sessions[S]!;
    expect(s.rows.map((r) => r.seq)).toEqual([1, 2]);
    const other = row('message', { text: 'x' }, { sessionId: 's2', seq: 1 });
    expect(fold([a, other]).sessions.s2!.rows).toHaveLength(1);
  });

  it('takes the status from the last status row, else from /api/state', () => {
    seq = 0;
    const st = loadSessions(initial(), [{ id: S, cwd: 'c', status: 'running' }]);
    expect(st.sessions[S]!.status).toBe('running');
    const s = fold([row('status', { status: 'waiting' }), row('status', { status: 'idle' })], 0, st).sessions[S]!;
    expect(s.status).toBe('idle');
  });

  it('tracks open questions across question, answer and question_closed', () => {
    seq = 0;
    const q = (id: string) => row('question', { id, kind: 'gate', prompt: 'p' });
    const s = fold([q('a'), q('b'), q('c'), row('answer', { questionId: 'a', answer: 'approve' }), row('question_closed', { questionId: 'b', why: 'the turn ended' })]).sessions[S]!;
    expect(openQuestions(s).map((r) => (r.data as { id: string }).id)).toEqual(['c']);
    expect(s.answers.a).toBe('approve');
    expect(s.closed.b).toBe('the turn ended');
  });

  it('marks a run detached until any later row carries its run_id', () => {
    seq = 0;
    const run = (rows: LogRow[]) => fold(rows).sessions[S]!.detached;
    expect(run([row('run_started', {}, { runId: 'r1' }), row('run_detached', {}, { runId: 'r1' })])).toEqual(['r1']);
    expect(run([row('run_started', {}, { runId: 'r1' }), row('run_detached', {}, { runId: 'r1' }), row('note', { text: 'Resumed' }, { runId: 'r1' })])).toEqual([]);
    expect(run([row('run_started', {}, { runId: 'r1' }), row('run_finished', {}, { runId: 'r1' })])).toEqual([]);
    expect(run([row('run_detached', {}, { runId: 'r1' }), row('run_detached', {}, { runId: 'r2' }), row('note', {}, { runId: 'r1' })])).toEqual(['r2']);
    expect(run([row('run_detached', {}, { runId: 'r1' }), row('message', { text: 'no run id' })])).toEqual(['r1']);
  });

  it('titles a session: explicit, else the first message cut to 60, else New chat', () => {
    seq = 0;
    expect(title(fold([created()]).sessions[S]!)).toBe('New chat');
    const long = 'x'.repeat(80);
    const withMsg = fold([created(), row('message', { text: long }), row('message', { text: 'second' })]).sessions[S]!;
    expect(title(withMsg)).toBe(`${'x'.repeat(60)}…`);
    expect(title(fold([created(), row('message', { text: 'x'.repeat(60) })]).sessions[S]!)).toBe('x'.repeat(60));   // pair: nothing cut, no mark
    expect(title(fold([created({ title: 'named' }), row('message', { text: 'hi' })]).sessions[S]!)).toBe('named');
    expect(title(reduce({ sessions: { [S]: withMsg } }, row('settings', { title: 'renamed' }), 0).sessions[S]!)).toBe('renamed');
  });

  it('auto-approve is one switch: a live settings row in one chat moves it for all, a replayed one does not', () => {
    seq = 0;
    const two = (id: string) => row('session_created', { id, cwd: '/w' }, { sessionId: id, seq: 1 });
    const replaying = reduceAll(initial(), [two('a'), two('b'), row('settings', { autoApprove: true }, { sessionId: 'a', seq: 2 })], 0);
    expect(replaying.autoApprove).toBeUndefined();
    const live = finishReplay(loadSessions(replaying, [], false));
    expect(live.autoApprove).toBe(false);
    const on = reduceAll(live, [row('settings', { autoApprove: true }, { sessionId: 'b', seq: 2 })], 0);
    expect(on.autoApprove).toBe(true);
    expect(reduceAll(on, [row('settings', { autoApprove: false }, { sessionId: 'a', seq: 3 })], 0).autoApprove).toBe(false);
    expect(on.sessions['a']).not.toHaveProperty('autoApprove');
  });

  it('keeps lastTs and sums the cost of turn_ended rows, plain and run', () => {
    seq = 0;
    const s = fold([
      row('turn_ended', { text: 'a', cost: 0.25 }, { ts: 5 }), row('turn_ended', { step: 'x', cost: 0.5 }, { ts: 9, runId: 'r' }), row('turn_ended', { text: 'no cost' }, { ts: 7 }),
    ]).sessions[S]!;
    expect(s.cost).toBeCloseTo(0.75);
    expect(s.lastTs).toBe(7);
  });

  it('sets refill only for a cards_unsent at or after the load time', () => {
    seq = 0;
    const old = fold([row('cards_unsent', { cards: ['a'] }, { ts: 99 })], 100).sessions[S]!;
    expect(old.refill).toBeUndefined();
    const fresh = fold([row('cards_unsent', { cards: ['a', 'b'] }, { ts: 100 })], 100).sessions[S]!;
    expect(fresh.refill).toBe('a\n\nb');
  });

  it('a card left unsent before the page opened comes back when the replay is done, unless something was sent after it', () => {
    seq = 0;
    const user = (text: string, o: object = {}) => row('message', { role: 'user', text, ...o }, { ts: 60 });
    const unsent = (...cards: string[]) => row('cards_unsent', { cards }, { ts: 50 });
    const opened = (...rows: LogRow[]) => finishReplay(fold(rows, 100));
    const replaying = fold([created(), unsent('also the header')], 100);
    expect(takeRefill(replaying, S, '').text).toBe('');   // a later row may still say it was sent
    expect(takeRefill(finishReplay(replaying), S, '').text).toBe('also the header');
    expect(takeRefill(opened(unsent('a'), user('go on')), S, '').text).toBe('');
    expect(takeRefill(opened(unsent('a'), row('card_queued', { card: 'b', kind: 'steer' }, { ts: 60 })), S, '').text).toBe('');
    expect(takeRefill(opened(unsent('a'), user('a helper ended', { by: 'reins' })), S, '').text).toBe('a');
    expect(takeRefill(opened(unsent('a'), unsent('b')), S, '').text).toBe('a\n\nb');
  });

  it('words Reins queued itself do not go into the box', () => {
    seq = 0;
    const st = fold([created(), row('card_queued', { card: 'Background b1 ended.', kind: 'steer', by: 'reins' }), row('card_queued', { card: 'mine', kind: 'steer' }),
      row('cards_unsent', { cards: ['Background b1 ended.', 'mine'] })]);
    expect(takeRefill(st, S, '').text).toBe('mine');
  });

  it('a card that came back once does not come back at the next load, and a new one reaches every open window', () => {
    seq = 0;
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    try {
      const rows = [created(), row('cards_unsent', { cards: ['a'] }, { ts: 50 })];
      const first = takeRefill(finishReplay(fold(rows, 100)), S, '');
      expect(first.text).toBe('a');
      const second = takeRefill(finishReplay(fold(rows, 100)), S, '');
      expect(second.text).toBe('');
      expect(second.state.sessions[S]!.refill).toBeUndefined();
      const live = [row('cards_unsent', { cards: ['b'] }, { ts: 200 })];
      for (const window of [first.state, second.state]) expect(takeRefill(fold(live, 100, window), S, '').text).toBe('b');
      expect(takeRefill(finishReplay(fold([...rows, ...live], 300)), S, '').text).toBe('');
    } finally { vi.unstubAllGlobals(); }
  });

  it('a refill another window took and changed before it was sent goes from this window too', () => {
    seq = 0;
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    try {
      const both = fold([created(), row('cards_unsent', { cards: ['a'] })]);
      expect(takeRefill(both, S, '').text).toBe('a');   // the other window
      expect(fold([row('message', { role: 'user', text: 'a, but changed' })], 0, both).sessions[S]!.refill).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it('a helper set cut by a crash makes the chat total "at least"; a shell command does not', () => {
    seq = 0;
    const end = (kind: string) => fold([created(), row('bg_started', { bg: 'b1', kind, name: 'x' }), row('bg_ended', { bg: 'b1', why: 'Reins stopped' })]).sessions[S]!.costUnknown;
    expect(end('helpers')).toBe(true);
    expect(end('shell')).toBeFalsy();
  });

  it('a waiting refill goes when its text was sent, and two of them are both kept', () => {
    seq = 0;
    const two = fold([created(), row('cards_unsent', { cards: ['a'] }), row('cards_unsent', { cards: ['b'] })]);
    expect(two.sessions[S]!.refill).toBe('a\n\nb');
    expect(fold([row('message', { role: 'user', text: 'other words' })], 0, two).sessions[S]!.refill).toBe('a\n\nb');
    expect(fold([row('message', { role: 'user', text: 'a\n\nb' })], 0, two).sessions[S]!.refill).toBeUndefined();
  });

  it('takeRefill hands the attachments of an unsent card over too', () => {
    seq = 0;
    const pic = { kind: 'image', sha: 'a'.repeat(64), name: 'shot.png', mime: 'image/png', size: 10, tokens: 5 };
    const st = fold([created(), row('cards_unsent', { cards: ['look'], media: [pic] })]);
    expect(takeRefill(st, S, '')).toMatchObject({ text: 'look', media: [pic] });
    expect(takeRefill(st, S, 'typed').media).toBeUndefined();
    expect(takeRefill(takeRefill(st, S, '').state, S, '').media).toBeUndefined();
    expect(takeRefill(fold([created(), row('cards_unsent', { cards: [], media: [pic] })]), S, '')).toMatchObject({ text: '', media: [pic] });
  });

  it('takeRefill hands the refill to an empty box only', () => {
    seq = 0;
    const st = fold([row('cards_unsent', { cards: ['a'] }, { ts: 5 })], 0);
    expect(takeRefill(st, S, 'typed')).toEqual({ state: st, text: 'typed' });
    const r = takeRefill(st, S, '');
    expect(r.text).toBe('a');
    expect(r.state.sessions[S]!.refill).toBeUndefined();
  });
});

describe('tool pairing', () => {
  it('times results and refusals from their FIFO call timestamps', () => {
    seq = 0;
    const a = eng({ type: 'tool_call', tool: 'Read' }, { ts: 1000 });
    const b = eng({ type: 'tool_call', tool: 'Read' }, { ts: 1100 });
    const s = fold([a, b, eng({ type: 'tool_result', tool: 'Read', output: 'first' }, { ts: 1400 }),
      eng({ type: 'refusal', reason: 'blocked' }, { ts: 1700 })]).sessions[S]!;
    expect(s.calls[a.seq]).toEqual({ result: 'first', ms: 400 });
    expect(s.calls[b.seq]).toEqual({ refused: 'blocked', ms: 600 });
  });
  const call = (tool: string, o = {}) => eng({ type: 'tool_call', tool, input: { f: 1 } }, o);
  const result = (tool: string, output: unknown = 'ok') => eng({ type: 'tool_result', tool, output });
  const refusal = (reason: string) => eng({ type: 'refusal', reason });

  it('lands a result on the second Edit after a refusal took the first', () => {
    seq = 0;
    const c1 = call('Edit');
    const r1 = refusal('read-only');
    const c2 = call('Edit');
    const s = fold([c1, r1, c2, result('Edit', 'done')]).sessions[S]!;
    expect(s.calls[c1.seq]).toEqual({ refused: 'read-only', ms: 1 });
    expect(s.calls[c2.seq]).toEqual({ result: 'done', ms: 1 });
  });

  it('matches a result by tool, so a sub-agent result stays off the parent Task', () => {
    seq = 0;
    const task = call('Task');
    const read = call('Read');
    const s = fold([task, read, result('Read', 'file'), result('Task', 'summary')]).sessions[S]!;
    expect(s.calls[read.seq]).toEqual({ result: 'file', ms: 1 });
    expect(s.calls[task.seq]).toEqual({ result: 'summary', ms: 3 });
  });

  it('gives a result to the oldest open call with that tool', () => {
    seq = 0;
    const a = call('Read');
    const b = call('Read');
    const s = fold([a, b, result('Read', 'first')]).sessions[S]!;
    expect(s.calls[a.seq]).toEqual({ result: 'first', ms: 2 });
    expect(s.calls[b.seq]).toBeUndefined();
  });

  it('with ids, a blocked call keeps its own result and the next call of the same tool gets its own', () => {
    seq = 0;
    const a = eng({ type: 'tool_call', tool: 'Read', id: 't1' });
    const b = eng({ type: 'tool_call', tool: 'Read', id: 't2' });
    const s = fold([a, b, refusal('Blocked by Reins'), eng({ type: 'tool_result', tool: 'Read', id: 't1', output: 'Blocked by Reins', error: true }),
      eng({ type: 'tool_result', tool: 'Read', id: 't2', output: 'the file' })]).sessions[S]!;
    expect(s.calls[a.seq]).toMatchObject({ refused: 'Blocked by Reins' });
    expect(s.calls[a.seq]!.failed).toBeUndefined();
    expect(s.calls[b.seq]).toEqual({ result: 'the file', ms: 3 });
    expect(s.queue).toEqual([]);
  });

  it('with ids, a refusal lands on the call its result names, not on the oldest open call', () => {
    seq = 0;
    const helper = eng({ type: 'tool_call', tool: 'Bash', id: 'h1' });
    const a = eng({ type: 'tool_call', tool: 'Write', id: 't1' });
    const s = fold([helper, a, refusal('no'), eng({ type: 'tool_result', tool: 'Write', id: 't1', output: 'no', error: true }),
      eng({ type: 'tool_result', tool: 'Bash', id: 'h1', output: 'fine' })]).sessions[S]!;
    expect(s.calls[helper.seq]).toMatchObject({ result: 'fine' });
    expect(s.calls[a.seq]).toMatchObject({ refused: 'no' });
  });

  it('drops a result with no open call, and open calls at turn_ended or turn_failed', () => {
    seq = 0;
    const orphan = result('Read', 'orphan');
    const a = call('Read');
    const s = fold([orphan, a, row('turn_ended', {}), result('Read', 'late')]).sessions[S]!;
    expect(s.rows).toHaveLength(4);
    expect(s.calls).toEqual({});
    const b = call('Bash');
    expect(fold([b, row('turn_failed', { error: 'x' }), result('Bash')]).sessions[S]!.calls).toEqual({});
  });

  it('a review or learn cost row keeps the next turn\'s open call; a turn end clears it', () => {
    seq = 0;
    const a = call('Read');
    expect(fold([a, row('turn_ended', { by: 'review', cost: 0.1 }), result('Read', 'ok')]).sessions[S]!.calls[a.seq]).toMatchObject({ result: 'ok' });
    expect(fold([a, row('turn_ended', { by: 'learn', cost: 0.1 }), result('Read', 'ok')]).sessions[S]!.calls[a.seq]).toMatchObject({ result: 'ok' });
  });

  it('a result the engine marks stopped is stopped, not failed', () => {
    seq = 0;
    const a = call('Bash');
    const c = fold([a, eng({ type: 'tool_result', tool: 'Bash', output: 'x', error: true, stopped: true })]).sessions[S]!.calls[a.seq]!;
    expect(c.stopped).toBe(true);
    expect(c.failed).toBeUndefined();
    const b = call('Bash');
    expect(fold([b, eng({ type: 'tool_result', tool: 'Bash', output: 'x', error: true })]).sessions[S]!.calls[b.seq]).toMatchObject({ failed: true });
  });
});

describe('selectors', () => {
  it('afterOf lists the last seq of every session', () => {
    seq = 0;
    const st = fold([row('message', {}), row('message', {}, { sessionId: 's2', seq: 7 })]);
    expect(afterOf(st)).toBe('s1:1,s2:7');
    expect(afterOf(initial())).toBe('');
  });

  it('mergeOutput joins consecutive command_output rows of one run', () => {
    seq = 0;
    const rows = [
      row('command_output', { chunk: 'a' }, { runId: 'r' }), row('command_output', { chunk: 'b' }, { runId: 'r' }),
      row('say', { text: 's' }, { runId: 'r' }), row('command_output', { chunk: 'c' }, { runId: 'r' }), row('command_output', { chunk: 'd' }, { runId: 'q' }),
    ];
    const out = mergeOutput(rows);
    expect(out.map((r) => r.type)).toEqual(['command_output', 'say', 'command_output', 'command_output']);
    expect((out[0]!.data as { chunk: string }).chunk).toBe('ab');
    expect(rows[0]!.data).toEqual({ chunk: 'a' });
  });

  it('groups the rail by folder: waiting first, groups and sessions newest first', () => {
    seq = 0;
    const mk = (id: string, cwd: string, ts: number, status?: string) => [
      row('session_created', { id, cwd, engine: 'claude', autoApprove: false }, { sessionId: id, seq: 1, ts }),
      ...(status ? [row('status', { status }, { sessionId: id, seq: 2, ts })] : []),
    ];
    const st = fold([...mk('a', 'D:\\p\\one', 10), ...mk('b', 'D:\\p\\two', 30), ...mk('c', '/x/one', 20), ...mk('d', 'D:\\p\\one', 40, 'waiting')]);
    const g = railGroups(st);
    expect(g.waiting.map((s) => s.id)).toEqual(['d']);
    // W53: a waiting chat stays in its folder
    expect(g.groups.map((x) => x.name)).toEqual(['one', 'two', 'one']);
    expect(g.groups.map((x) => x.cwd)).toEqual(['D:\\p\\one', 'D:\\p\\two', '/x/one']);
    expect(g.groups[0]!.sessions.map((s) => s.id)).toEqual(['d', 'a']);
    expect(pageTitle(st)).toBe('(1) waiting · Reins');
  });

  it('archived chats leave the groups and the waiting list, and come back newest first (W42 T3)', () => {
    seq = 0;
    const view = (id: string, cwd: string, extra: object = {}) => ({ id, cwd, status: 'idle' as const, ...extra });
    let st = loadSessions(initial(), [view('a', '/x/one'), view('b', '/x/one', { archived: true }), view('c', '/x/two', { archived: true }), view('d', '/x/two', { status: 'waiting', archived: true })]);
    st = reduceAll(st, [row('status', { status: 'idle' }, { sessionId: 'b', seq: 1, ts: 10 }), row('status', { status: 'idle' }, { sessionId: 'c', seq: 1, ts: 30 })], 1e12);
    const g = railGroups(st);
    expect(g.groups.map((x) => x.sessions.map((s) => s.id))).toEqual([['a']]);
    expect(g.waiting).toEqual([]);
    expect(g.archived.map((s) => s.id)).toEqual(['c', 'b', 'd']);
    expect(pageTitle(st)).toBe('Reins');
  });

  it('a later /api/state updates archived on a chat already known; a fresh non-closed status clears it, a replayed one does not', () => {
    seq = 0;
    let st = loadSessions(initial(), [{ id: 'a', cwd: '/x', status: 'closed' }]);
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'closed', archived: true }]);
    expect(st.sessions.a!.archived).toBe(true);
    st = reduceAll(st, [row('status', { status: 'idle' }, { sessionId: 'a', seq: 1, ts: 5 })], 100); // older than the load: replay
    expect(st.sessions.a!.archived).toBe(true);
    st = reduceAll(st, [row('status', { status: 'running' }, { sessionId: 'a', seq: 2, ts: 500 })], 100);
    expect(st.sessions.a!.archived).toBeUndefined();
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'idle', archived: true }]);
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'idle' }]);
    expect(st.sessions.a!.archived).toBeUndefined();
  });

  it('pinned chats leave their folder, oldest pin first, and an emptied folder keeps its head (W57 T5)', () => {
    seq = 0;
    const view = (id: string, cwd: string, extra: object = {}) => ({ id, cwd, status: 'idle' as const, ...extra });
    let st = loadSessions(initial(), [view('a', '/x/one', { pinned: 20 }), view('b', '/x/two', { pinned: 10 }), view('c', '/x/two'), view('d', '/x/one', { pinned: 5, archived: true })]);
    st = reduceAll(st, [row('status', { status: 'idle' }, { sessionId: 'a', seq: 1, ts: 90 }), row('status', { status: 'idle' }, { sessionId: 'c', seq: 1, ts: 30 })], 1e12);
    const g = railGroups(st);
    expect(g.pinned.map((s) => s.id)).toEqual(['b', 'a']);
    // folder one has only its pinned chat: it stays, and is first because that chat is the newest
    expect(g.groups.map((x) => [x.cwd, x.sessions.map((s) => s.id)])).toEqual([['/x/one', []], ['/x/two', ['c']]]);
    expect(g.archived.map((s) => s.id)).toEqual(['d']);
  });

  it('a chat already known gets and loses its pin from /api/state (W57 T5)', () => {
    let st = loadSessions(initial(), [{ id: 'a', cwd: '/x', status: 'idle' }]);
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'idle', pinned: 7 }]);
    expect(st.sessions.a!.pinned).toBe(7);
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'idle' }]);
    expect(st.sessions.a!.pinned).toBeUndefined();
    st = loadSessions(st, [{ id: 'a', cwd: '/x', status: 'idle', provider: { status: 'ok' }, pinned: 8 }]);
    expect(st.sessions.a!.pinned).toBe(8);
  });

  it('the page title counts the sessions waiting for you', () => {
    seq = 0;
    const mk = (id: string, status: string) => [
      row('session_created', { id, cwd: `D:\\p\\${id}`, engine: 'claude', autoApprove: false }, { sessionId: id, seq: 1 }),
      row('status', { status }, { sessionId: id, seq: 2 }),
    ];
    expect(pageTitle(fold([...mk('a', 'idle'), ...mk('b', 'running')]))).toBe('Reins');
    expect(pageTitle(fold([...mk('a', 'waiting'), ...mk('b', 'running')]))).toBe('(1) waiting · Reins');
    expect(pageTitle(fold([...mk('a', 'waiting'), ...mk('b', 'waiting')]))).toBe('(2) waiting · Reins');
  });
});
