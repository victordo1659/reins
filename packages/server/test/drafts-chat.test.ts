// W5 B2: a chat saved as a playbook draft. Real in-memory store, fake GrowthMemory, temp folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkflow } from '@reins/core';
import { chatDraftText } from '../src/chat-draft.js';
import { createDrafts } from '../src/drafts.js';
import type { ChatFrom, Draft, DraftFail, DraftRow, GrowthMemory, WorkflowDraft } from '../src/growth-types.js';
import type { CheckResult } from '../src/safety-types.js';
import { Redactor } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const KEY = 'sk-test-0123456789abcdef';
const DAY = 86_400_000;
const CHECK: CheckResult = { command: 'npm test', exitCode: 0, passed: true, ms: 900, tail: 'ok' };

let tmp: string;
let home: string;
let A: string;
let B: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-drafts-chat-'));
  home = path.join(tmp, 'home');
  A = path.join(tmp, 'a');
  B = path.join(tmp, 'b');
  for (const d of [home, A, B]) fs.mkdirSync(d, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(tmp, { recursive: true, force: true }); });

function setup(over: { redact?: boolean; open?: string[] } = {}) {
  const store = openStore(':memory:');
  const remember = vi.fn(async (_cwd: string, _w: unknown) => ({ id: 'n1', kind: 'note' }));
  const keys: Record<string, string> = {};
  const t = { at: 1_000_000, on: true };
  const memory = { on: () => t.on, storeOf: async (cwd: string) => keys[cwd] ?? 'k', remember } as unknown as GrowthMemory;
  const redactor = over.redact ? new Redactor({ home, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] }) : undefined;
  const d = createDrafts({ store, home, memory, ...(redactor ? { redactor } : {}), openCwds: () => over.open ?? [A, B], clock: () => t.at });
  store.createSession({ id: 's1', cwd: A, engine: 'x' });
  const add = (type: string, data: unknown): number => store.appendLog('s1', { type, data }).seq;
  return { store, d, remember, keys, add, t };
}
type S = ReturnType<typeof setup>;

/** user 1st, engine noise, 'reins' message, /compress, user 2nd, answer, point (a.js, check passed), later message. */
function chat(s: S) {
  s.add('engine', {});
  const m1 = s.add('message', { role: 'user', text: 'Add CSV export\nplease' });
  s.add('turn_ended', { text: 'Thinking.\n\nI added the export.\n\nRun it with npm start.', cost: 0.1 });
  s.add('message', { role: 'user', text: 'by reins', by: 'reins' });
  s.add('message', { role: 'user', text: '/compress' });
  const m2 = s.add('message', { role: 'user', text: 'Now add a header row' });
  s.add('turn_ended', { text: 'Done with the header.\n\nHeader row added.', cost: 0.1 });
  const point = s.add('point', { id: 'r_00000001', files: [{ path: 'a.js', add: 1, del: 0, was: 'added' }], check: CHECK });
  s.add('message', { role: 'user', text: 'after the point' });
  return { m1, m2, point };
}
const made = (r: unknown): Draft => {
  expect(!!r && typeof r === 'object' && 'draft' in r, JSON.stringify(r)).toBe(true);
  return (r as { draft: Draft }).draft;
};
const fail = (r: unknown): DraftFail => {
  expect(!!r && typeof r === 'object' && 'error' in r, JSON.stringify(r)).toBe(true);
  return r as DraftFail;
};

describe('fromChat', () => {
  it('keeps the user messages before the point and the files and checks of the points', async () => {
    const s = setup();
    const { m1, m2, point } = chat(s);
    const draft = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    expect(draft).toMatchObject({ by: 'user', state: 'open', store: 'k', cwd: A, sessionId: 's1' });
    const b = draft.body as WorkflowDraft;
    expect(b.from).toEqual({ sessionId: 's1', chat: true, seqs: [m1, m2], upTo: point, files: ['a.js'], checks: [CHECK] });
    expect(b.keep).toEqual([String(m1)]);
    expect(b).toMatchObject({ what: 'workflow', scope: 'project', name: 'add-csv-export', task: 'Add CSV export' });
  });

  it('refuses: no message of the user, a folder not open, another store', async () => {
    const s = setup();
    const point = s.add('point', { id: 'r_00000001', files: [] });
    expect(fail(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }))).toEqual({ error: 'This chat has no message of yours to save.', code: 400 });
    chat(s);
    expect(fail(await s.d.fromChat({ cwd: path.join(tmp, 'z'), sessionId: 's1', upTo: point })).code).toBe(400);
    s.keys[B] = 'other';
    expect(fail(await s.d.fromChat({ cwd: B, sessionId: 's1', upTo: point })).code).toBe(404);
    expect(fail(await s.d.fromChat({ cwd: A, sessionId: 'nope', upTo: point })).code).toBe(404);
  });

  it('a task of only symbols gets the name chat-<sessionId>', async () => {
    const s = setup();
    s.add('message', { role: 'user', text: '!!! ???' });
    const point = s.add('point', { id: 'r_00000001', files: [] });
    const b = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point })).body as WorkflowDraft;
    expect(b.name).toBe('chat-s1');
  });

  it('the preview lists one step per kept message, all lines added, no source', async () => {
    const s = setup();
    const { point, m2 } = chat(s);
    const draft = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    const r = await s.d.get(draft.id, A);
    const p = (r as { preview: { steps: Array<{ id: string; title?: string; kept: boolean }>; chat: unknown; lines: Array<{ op: string }>; source: unknown; diagnostics: unknown[] } }).preview;
    expect(p.steps.map((x) => x.title)).toEqual(['Add CSV export', 'Now add a header row']);
    // a step's id is its message's seq: the very strings `keep` holds, so a tick in the app maps to the saved choice
    expect(p.steps.map((x) => x.id)).toEqual(((draft.body as WorkflowDraft).from as ChatFrom).seqs.map(String));
    expect(p.steps.map((x) => x.kept)).toEqual([true, false]);
    expect(p.chat).toEqual({ messages: 1, files: ['a.js'], checks: [CHECK] });
    expect(p.lines.length).toBeGreaterThan(0);
    expect(p.lines.every((l) => l.op === '+')).toBe(true);
    expect(p.source).toBeNull();
    expect(p.diagnostics).toEqual([]);
    // unticking a message keeps it listed (so it can be ticked again), unticked, and out of the text (pair)
    const r2 = await s.d.change(draft.id, A, { keep: [String(m2)] });
    const p2 = (r2 as { preview: { steps: Array<{ id: string; kept: boolean }>; text: string; chat: { messages: number } } }).preview;
    expect(p2.steps.map((x) => x.kept)).toEqual([false, true]);
    expect(p2.steps.map((x) => x.id)).toEqual(((draft.body as WorkflowDraft).from as ChatFrom).seqs.map(String));
    expect(p2.text).not.toContain('> Add CSV export');
    expect(p2.text).toContain('> Now add a header row');
    expect(p2.chat.messages).toBe(1);
  });

  it('approve writes the playbook under the request folder and it parses', async () => {
    const s = setup();
    const { point } = chat(s);
    const draft = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    const ok = made(await s.d.decide(draft.id, A, 'approved'));
    expect(ok).toMatchObject({ state: 'approved', words: 'Saved to .reins/workflows/add-csv-export.reins.md.' });
    const file = path.join(A, '.reins', 'workflows', 'add-csv-export.reins.md');
    expect(parseWorkflow(fs.readFileSync(file, 'utf8')).workflow?.name).toBe('add-csv-export');
  });
});

describe('auto fromChat', () => {
  const noRow = () => vi.fn<(type: 'draft', data: DraftRow) => void>();
  const ask = (s: S, upTo: number, log = noRow(), sessionId = 's1') => s.d.fromChat({ cwd: A, sessionId, upTo, by: 'auto', log });
  /** Another chat of the same folder: one task, one answer, one point. Returns the point's seq. */
  const chatOf = (s: S, id: string, text = 'Add CSV export'): number => {
    if (!s.store.getSession(id)) s.store.createSession({ id, cwd: A, engine: 'x' });
    s.store.appendLog(id, { type: 'message', data: { role: 'user', text } });
    s.store.appendLog(id, { type: 'turn_ended', data: { text: 'Done.', cost: 0.1 } });
    return s.store.appendLog(id, { type: 'point', data: { id: `r_${id}`, files: [{ path: 'a.js', add: 1, del: 0, was: 'added' }], check: CHECK } }).seq;
  };
  /** A hand-made playbook draft of a chat or a run, in any store and state. */
  const hand = (id: string, store: string, from: 'chat' | 'run', state: Draft['state'] = 'open', sessionId = 'sx'): Draft => ({
    id, store, cwd: A, by: 'auto', state, title: id, createdAt: 1_000_000, sessionId,
    body: { what: 'workflow', name: id, scope: 'project', task: '', keep: [], from: from === 'chat' ? { sessionId, chat: true, seqs: [], upTo: 1, files: [], checks: [] } : { sessionId, runId: 'r', status: 'stopped', workflow: 'w' } },
  });
  const wfDir = path.join('.reins', 'workflows');

  it('auto makes a draft by auto and logs one draft row', async () => {
    const s = setup();
    const { point } = chat(s);
    const log = noRow();
    const draft = made(await ask(s, point, log));
    expect(draft).toMatchObject({ by: 'auto', state: 'open', store: 'k', cwd: A, sessionId: 's1' });
    expect(log.mock.calls).toEqual([['draft', { id: draft.id, what: 'workflow', title: 'add-csv-export', by: 'auto' }]]);
    const user = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    expect(user.by).toBe('user');
    expect((draft.body as WorkflowDraft).keep).toEqual((user.body as WorkflowDraft).keep);
    expect((draft.body as WorkflowDraft).from).toEqual((user.body as WorkflowDraft).from);
  });

  it('auto asks once per chat', async () => {
    const s = setup();
    const { point } = chat(s);
    const log = noRow();
    made(await ask(s, point, log));
    expect(await ask(s, point, log)).toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    // a user draft of the chat counts
    const p2 = chatOf(s, 's2');
    made(await s.d.fromChat({ cwd: A, sessionId: 's2', upTo: p2 }));
    expect(await ask(s, p2, log, 's2')).toBeUndefined();
    // a discarded suggestion (no log row) is never asked again
    const p3 = chatOf(s, 's3');
    const gone = made(await s.d.fromChat({ cwd: A, sessionId: 's3', upTo: p3, by: 'auto' }));
    made(await s.d.decide(gone.id, A, 'discarded'));
    expect(await ask(s, p3, log, 's3')).toBeUndefined();
    // a draft row of a run in the log counts
    const p4 = chatOf(s, 's4');
    s.store.appendLog('s4', { type: 'draft', runId: 'r9', data: { id: 'd_x', what: 'workflow', title: 't', by: 'auto' } });
    expect(await ask(s, p4, log, 's4')).toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('auto daily limit counts chat suggestions of the store today', async () => {
    const s = setup();
    s.store.putSetting('drafts.chatPerDay', 2);
    s.keys[B] = 'other';
    // another store's chat drafts and this store's run drafts do not count
    for (let i = 0; i < 3; i++) { s.store.putDraft(hand(`o${i}`, 'other', 'chat')); s.store.putDraft(hand(`r${i}`, 'k', 'run')); }
    const pts = ['s1', 's2', 's3', 's4'].map((id) => chatOf(s, id));
    made(await ask(s, pts[0]!, noRow(), 's1'));
    made(await ask(s, pts[1]!, noRow(), 's2'));
    expect(await ask(s, pts[2]!, noRow(), 's3')).toBeUndefined();
    s.t.at += 2 * DAY;
    made(await ask(s, pts[2]!, noRow(), 's3'));
    // a limit of 0 never makes one
    s.store.putSetting('drafts.chatPerDay', 0);
    expect(await ask(s, pts[3]!, noRow(), 's4')).toBeUndefined();
  });

  it('auto daily limit counts saved ones', async () => {
    const s = setup();
    s.store.putSetting('drafts.chatPerDay', 2);
    s.store.putSetting('drafts.autoSave', true);
    const pts = ['s1', 's2', 's3'].map((id) => chatOf(s, id));
    expect(made(await ask(s, pts[0]!, noRow(), 's1')).state).toBe('approved');
    expect(made(await ask(s, pts[1]!, noRow(), 's2')).state).toBe('approved');
    expect(await ask(s, pts[2]!, noRow(), 's3')).toBeUndefined();
  });

  it('auto gates answer undefined', async () => {
    const s = setup();
    const point = chatOf(s, 's1');
    const log = noRow();
    s.t.on = false;
    expect(await ask(s, point, log)).toBeUndefined();
    s.t.on = true;
    s.store.putSetting('memory.draftRuns', false);
    expect(await ask(s, point, log)).toBeUndefined();
    s.store.putSetting('memory.draftRuns', true);
    for (let i = 0; i < 20; i++) s.store.putDraft(hand(`w${i}`, 'k', 'run'));
    expect(await ask(s, point, log)).toBeUndefined();
    const slash = setup();
    slash.store.createSession({ id: 's9', cwd: A, engine: 'x' });
    slash.store.appendLog('s9', { type: 'message', data: { role: 'user', text: '/compress' } });
    const p9 = slash.store.appendLog('s9', { type: 'point', data: { id: 'r_9', files: [] } }).seq;
    expect(await ask(slash, p9, log, 's9')).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });

  it('auto saves only with the switch on Always', async () => {
    const off = setup();
    const p = chatOf(off, 's1');
    const rowOff = noRow();
    const asked = made(await ask(off, p, rowOff));
    expect(asked.state).toBe('open');
    expect(fs.existsSync(path.join(A, wfDir))).toBe(false);
    expect(rowOff.mock.calls[0]![1]).not.toHaveProperty('saved');

    const on = setup();
    on.store.putSetting('drafts.autoSave', true);
    const p2 = chatOf(on, 's1');
    const rowOn = noRow();
    const saved = made(await ask(on, p2, rowOn));
    expect(saved.state).toBe('approved');
    const target = (await on.d.get(saved.id, A) as { preview: { target: string } }).preview.target;
    expect(fs.existsSync(target)).toBe(true);
    expect(rowOn.mock.calls[0]![1]).toMatchObject({ id: saved.id, by: 'auto', saved: target });
  });
});

describe('approving settles the stale automatic drafts of the same source', () => {
  const chatOf = (s: S, id: string): number => {
    s.store.createSession({ id, cwd: A, engine: 'x' });
    s.store.appendLog(id, { type: 'message', data: { role: 'user', text: 'Add CSV export' } });
    return s.store.appendLog(id, { type: 'point', data: { id: `r_${id}`, files: [{ path: 'a.js', add: 1, del: 0, was: 'added' }], check: CHECK } }).seq;
  };
  const state = (s: S, id: string): Draft['state'] => s.store.getDraft(id)!.state;
  /** A hand-made automatic run draft of session s1 with its own text, so approve needs no stored run. */
  const runDraft = (s: S, name: string, runId: string): Draft => {
    const text = chatDraftText({ messages: [{ seq: 1, text: 'do it' }], keep: ['1'], name, task: 'do it' });
    const d: Draft = {
      id: name, store: 'k', cwd: A, by: 'auto', state: 'open', title: name, createdAt: 1_000_000, sessionId: 's1',
      body: { what: 'workflow', name, scope: 'project', task: '', keep: [], text, from: { sessionId: 's1', runId, status: 'stopped', workflow: 'w' } },
    };
    s.store.putDraft(d);
    return d;
  };

  it('a saved chat draft discards the automatic one of its chat, not a hand-made one or another chat', async () => {
    const s = setup();
    const { point } = chat(s);
    const other = chatOf(s, 's2');
    const a = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point, by: 'auto' }));
    const b = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    const b2 = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    const c = made(await s.d.fromChat({ cwd: A, sessionId: 's2', upTo: other, by: 'auto' }));
    made(await s.d.decide(b.id, A, 'approved'));
    expect(s.store.getDraft(a.id)).toMatchObject({ state: 'discarded', words: 'A playbook from this chat was saved.' });
    expect(state(s, b.id)).toBe('approved');
    expect(state(s, b2.id)).toBe('open');
    expect(state(s, c.id)).toBe('open');
  });

  it('a saved run draft discards the automatic ones of its run only', async () => {
    const s = setup();
    runDraft(s, 'one', 'r1');
    runDraft(s, 'two', 'r1');
    runDraft(s, 'three', 'r2');
    made(await s.d.decide('one', A, 'approved'));
    expect(state(s, 'one')).toBe('approved');
    expect(s.store.getDraft('two')).toMatchObject({ state: 'discarded', words: 'A playbook from this run was saved.' });
    expect(state(s, 'three')).toBe('open');
  });

  it('discarding a draft settles nothing', async () => {
    const s = setup();
    const { point } = chat(s);
    const a = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point, by: 'auto' }));
    const b = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    made(await s.d.decide(b.id, A, 'discarded'));
    expect(state(s, a.id)).toBe('open');
  });
});