// W5 B2: a chat saved as a playbook draft, and a job's answer saved as a note. Real in-memory store, fake GrowthMemory, temp folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkflow } from '@reins/core';
import { createDrafts } from '../src/drafts.js';
import type { Draft, DraftFail, GrowthMemory, WorkflowDraft } from '../src/growth-types.js';
import type { CheckResult } from '../src/safety-types.js';
import { Redactor } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const KEY = 'sk-test-0123456789abcdef';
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
  const memory = { on: () => true, storeOf: async (cwd: string) => keys[cwd] ?? 'k', remember } as unknown as GrowthMemory;
  const redactor = over.redact ? new Redactor({ home, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] }) : undefined;
  const d = createDrafts({ store, home, memory, ...(redactor ? { redactor } : {}), openCwds: () => over.open ?? [A, B], clock: () => 1_000_000 });
  store.createSession({ id: 's1', cwd: A, engine: 'x' });
  const add = (type: string, data: unknown): number => store.appendLog('s1', { type, data }).seq;
  return { store, d, remember, keys, add };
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
    expect(b.keep).toEqual([String(m1), String(m2)]);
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
    const { point } = chat(s);
    const draft = made(await s.d.fromChat({ cwd: A, sessionId: 's1', upTo: point }));
    const r = await s.d.get(draft.id, A);
    const p = (r as { preview: { steps: Array<{ id: string; title?: string; kept: boolean }>; chat: unknown; lines: Array<{ op: string }>; source: unknown; diagnostics: unknown[] } }).preview;
    expect(p.steps.map((x) => x.title)).toEqual(['Add CSV export', 'Now add a header row']);
    // a step's id is its message's seq: the very strings `keep` holds, so a tick in the app maps to the saved choice
    expect(p.steps.map((x) => x.id)).toEqual((draft.body as WorkflowDraft).keep);
    expect(p.steps.every((x) => x.kept)).toBe(true);
    expect(p.chat).toEqual({ messages: 2, files: ['a.js'], checks: [CHECK] });
    expect(p.lines.length).toBeGreaterThan(0);
    expect(p.lines.every((l) => l.op === '+')).toBe(true);
    expect(p.source).toBeNull();
    expect(p.diagnostics).toEqual([]);
    // unticking a message keeps it listed (so it can be ticked again), unticked, and out of the text (pair)
    const r2 = await s.d.change(draft.id, A, { keep: [String((draft.body as WorkflowDraft).keep[1])] });
    const p2 = (r2 as { preview: { steps: Array<{ id: string; kept: boolean }>; text: string; chat: { messages: number } } }).preview;
    expect(p2.steps.map((x) => x.kept)).toEqual([false, true]);
    expect(p2.steps.map((x) => x.id)).toEqual((draft.body as WorkflowDraft).keep);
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

describe('noteFrom', () => {
  it('takes the last paragraph of the last answer before the point, titled by its first line', async () => {
    const s = setup();
    const { point } = chat(s);
    const draft = made(await s.d.noteFrom({ cwd: A, sessionId: 's1', upTo: point }));
    expect(draft).toMatchObject({ by: 'user', state: 'open', title: 'Header row added.', body: { what: 'note', title: 'Header row added.', text: 'Header row added.' } });
  });

  it('cuts the text at 2,000 characters and the title at 200', async () => {
    const s = setup();
    s.add('turn_ended', { text: `first\n\n${'x'.repeat(3000)}` });
    const point = s.add('point', { id: 'r_00000001', files: [] });
    const b = made(await s.d.noteFrom({ cwd: A, sessionId: 's1', upTo: point })).body as { title: string; text: string };
    expect(b.text).toHaveLength(2000);
    expect(b.title).toHaveLength(200);
  });

  it('refuses a job with no answer, and a text that holds a saved key', async () => {
    const s = setup({ redact: true });
    s.add('turn_ended', { text: '', cost: 0.1 });
    const point = s.add('point', { id: 'r_00000001', files: [] });
    expect(fail(await s.d.noteFrom({ cwd: A, sessionId: 's1', upTo: point }))).toEqual({ error: 'This job has no answer to remember.', code: 400 });
    s.add('turn_ended', { text: `the key is ${KEY}` });
    const p2 = s.add('point', { id: 'r_00000002', files: [] });
    expect(fail(await s.d.noteFrom({ cwd: A, sessionId: 's1', upTo: p2 })).code).toBe(400);
  });

  it('approve sends inferred false for a note of the user, true for one an agent proposed', async () => {
    const s = setup();
    const { point } = chat(s);
    const mine = made(await s.d.noteFrom({ cwd: A, sessionId: 's1', upTo: point }));
    made(await s.d.decide(mine.id, A, 'approved'));
    expect(s.remember).toHaveBeenCalledTimes(1);
    expect(s.remember.mock.calls[0]?.[1]).toMatchObject({ purpose: 'note', inferred: false });
    const proposed = await s.d.proposeNote({ sessionId: 's1', cwd: A, title: 'T', text: 'body', log: () => undefined });
    expect(proposed.isError).toBeUndefined();
    const agent = (await s.d.list(A) as { drafts: Draft[] }).drafts.find((x) => x.by === 'agent')!;
    made(await s.d.decide(agent.id, A, 'approved'));
    expect(s.remember).toHaveBeenCalledTimes(2);
    expect(s.remember.mock.calls[1]?.[1]).toMatchObject({ inferred: true });
  });
});
