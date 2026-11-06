// W4 B2a: workflow drafts. A real in-memory store, a fake GrowthMemory (on, storeOf), temp folders; the clock is passed in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkflow, type RunSnapshot } from '@reins/core';
import { createDrafts } from '../src/drafts.js';
import { folderKey, type Draft, type DraftFail, type DraftRow, type GrowthMemory } from '../src/growth-types.js';
import { KEY_IN_WORKFLOW, Redactor } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const KEY = 'sk-test-0123456789abcdef';
const DAY = 86_400_000;
const FINISHED = ['do', 'ne'].join('');
const WF = '---\nreins: 1\nname: sample\ntask: Add CSV export\nbudget: { turns: 10, minutes: 10 }\n---\n\n## phase plan\n> Plan it.\n\n## phase build\n> Build it.\n';
const NO_TASK = '---\nreins: 1\nname: sample\nbudget: { turns: 10, minutes: 10 }\n---\n\n## run `npm test`\n';
const RECEIPT = { workflow: 'sample', status: FINISHED, totalTurns: 3, totalTimeMs: 1000, totalCostUsd: 0.5, unpricedTurns: 0 };

let tmp: string;
let home: string;
let A: string;
let B: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-drafts-'));
  home = path.join(tmp, 'home');
  A = path.join(tmp, 'a');
  B = path.join(tmp, 'b');
  for (const d of [home, A, B]) fs.mkdirSync(d, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(tmp, { recursive: true, force: true }); });

type Fns = { [K in 'remember' | 'hide' | 'keepUsage' | 'tidy']?: (...a: never[]) => unknown };
const fakeMemory = (state: { on: boolean; keys?: Record<string, string>; fns: Fns }) => {
  const call = (n: keyof Fns) => (...a: unknown[]) => (state.fns[n] as ((...x: unknown[]) => unknown) | undefined)?.(...a);
  return {
    on: () => state.on,
    storeOf: async (cwd: string) => state.keys?.[cwd] ?? 'k',
    remember: call('remember'), hide: call('hide'), keepUsage: call('keepUsage'), tidy: call('tidy'),
  } as unknown as GrowthMemory;
};

interface Over { id?: string; text?: string; status?: string; results?: Array<{ exitCode: number }>; file?: string; draftRuns?: boolean; memory?: boolean | 'none'; session?: string; at?: number; redact?: boolean }
function setup(over: Over = {}) {
  const store = openStore(':memory:');
  const mem = { on: over.memory !== false, keys: {} as Record<string, string>, fns: {} as Fns };
  const open = [A, B];
  const t = { at: over.at ?? 1_000_000 };
  const redactor = over.redact ? new Redactor({ home, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] }) : undefined;
  const d = createDrafts({ store, home, ...(redactor ? { redactor } : {}), ...(over.memory === 'none' ? {} : { memory: fakeMemory(mem) }), openCwds: () => open, clock: () => t.at });
  const id = over.id ?? 'r1';
  const session = over.session ?? 's1';
  store.createSession({ id: session, cwd: A, engine: 'x' });
  const snap = { workflow: parseWorkflow(over.text ?? WF).workflow!, status: over.status ?? FINISHED, commandResults: over.results ?? [{ exitCode: 0 }], events: [] } as unknown as RunSnapshot;
  const file = over.file === 'project' ? path.join(A, '.reins', 'workflows', 'x.reins.md') : path.join(home, 'runs', `${id}.reins.md`);
  store.createRun({ id, workflowPath: file, cwd: A });
  store.saveSnapshot(id, snap);
  store.appendLog(session, { type: 'receipt', runId: id, data: { ...RECEIPT, status: over.status ?? FINISHED } });
  if (over.draftRuns === false) store.putSetting('memory.draftRuns', false);
  return { store, d, mem, open, t, id, session };
}
type S = ReturnType<typeof setup>;
const made = (r: unknown): Draft => {
  expect(!!r && typeof r === 'object' && 'draft' in r, JSON.stringify(r)).toBe(true);
  return (r as { draft: Draft }).draft;
};
const withPreview = (r: unknown) => {
  made(r);
  return r as { draft: Draft; preview: { text: string; target: string; diagnostics: Array<{ severity: string }> } };
};
const fail = (r: unknown): DraftFail => {
  expect(!!r && typeof r === 'object' && 'error' in r, JSON.stringify(r)).toBe(true);
  return r as DraftFail;
};
const make = async (s: S, cwd = A) => made(await s.d.fromRun({ sessionId: s.session, cwd, runId: s.id, by: 'user' }));
const target = (cwd: string, name: string) => path.join(cwd, '.reins', 'workflows', `${name}.reins.md`);
const noRow = () => vi.fn<(type: 'draft', data: DraftRow) => void>();

describe('states', () => {
  it('create gives open; approve gives approved and writes; discard gives discarded; a decided draft cannot change', async () => {
    const s = setup();
    const a = await make(s);
    expect(a).toMatchObject({ state: 'open', by: 'user', store: 'k', cwd: A, runId: 'r1', sessionId: 's1' });
    expect(a.id).toMatch(/^d_[0-9a-f]{8}$/);
    const ok = made(await s.d.decide(a.id, A, 'approved'));
    expect(ok).toMatchObject({ state: 'approved', words: 'Saved to .reins/workflows/add-csv-export.reins.md.' });
    expect(fs.existsSync(target(A, 'add-csv-export'))).toBe(true);
    const b = made(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1', by: 'user' }));
    expect(made(await s.d.decide(b.id, A, 'discarded')).state).toBe('discarded');
    expect(fail(await s.d.change(b.id, A, { name: 'zzz' }))).toEqual({ error: 'This draft was already decided.', code: 409 });
  });

  it('fromRun refuses a gone run, a run of another session, a closed folder', async () => {
    const s = setup();
    expect(fail(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'nope', by: 'user' }))).toEqual({ error: 'That run is no longer stored.', code: 404 });
    s.store.createRun({ id: 'r9', workflowPath: path.join(home, 'runs', 'r9.reins.md'), cwd: A });
    s.store.saveSnapshot('r9', s.store.loadRun('r1')!.snapshot);
    s.store.createSession({ id: 's2', cwd: A, engine: 'x' });
    s.store.appendLog('s2', { type: 'receipt', runId: 'r9', data: RECEIPT });
    expect(fail(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r9', by: 'user' }))).toEqual({ error: 'No such run in this session.', code: 404 });
    expect(fail(await s.d.fromRun({ sessionId: 's1', cwd: path.join(tmp, 'c'), runId: 'r1', by: 'user' })).code).toBe(400);
  });
});

describe('step 0 changes nothing', () => {
  const snapshot = (s: S, id: string) => JSON.stringify([s.store.getDraft(id), fs.existsSync(path.join(A, '.reins')), fs.existsSync(path.join(B, '.reins'))]);

  it('each refusal leaves the draft and the file system as they were', async () => {
    const s = setup();
    const a = await make(s);
    const note: Draft = { id: 'd_00000001', store: 'k', cwd: A, by: 'agent', state: 'open', title: 'T', createdAt: 1, body: { what: 'note', title: 'T', text: 'x' } };
    s.store.putDraft(note);
    s.mem.keys[B] = 'other';
    const before = snapshot(s, a.id);
    expect(fail(await s.d.decide(a.id, path.join(tmp, 'c'), 'approved'))).toEqual({ error: 'cwd must be the folder of an open session.', code: 400 });
    expect(fail(await s.d.decide(a.id, B, 'approved'))).toEqual({ error: 'No such draft.', code: 404 });
    s.mem.on = false;
    expect(fail(await s.d.decide(note.id, A, 'approved'))).toEqual({ error: 'Memory is off. Turn it on in Settings.', code: 400 });
    s.mem.on = true;
    expect(snapshot(s, a.id)).toBe(before);
    expect(snapshot(s, note.id)).toContain('"state":"open"');
    made(await s.d.change(a.id, A, { text: 'not a playbook' }));
    const planted = snapshot(s, a.id);
    const bad = fail(await s.d.decide(a.id, A, 'approved'));
    expect(bad.code).toBe(400);
    expect(bad.error).toMatch(/^Fix the errors first: /);
    expect(snapshot(s, a.id)).toBe(planted);
  });

  it('a decided draft is 409 and stays as it was', async () => {
    const s = setup();
    const a = await make(s);
    made(await s.d.decide(a.id, A, 'discarded'));
    const was = JSON.stringify(s.store.getDraft(a.id));
    expect(fail(await s.d.decide(a.id, A, 'approved'))).toEqual({ error: 'This draft was already decided.', code: 409 });
    expect(JSON.stringify(s.store.getDraft(a.id))).toBe(was);
  });
});

describe('B1 a change that lands during a decide', () => {
  it('a change between the read and the swap is the one that is approved', async () => {
    const s = setup();
    const a = await make(s);
    let hold!: () => void;
    let first = true;
    // the first storeOf call (the decide's load) waits; the change's own call does not
    const store = s.store;
    const gated = createDrafts({ store, home, memory: { on: () => true, storeOf: async () => { if (first) { first = false; await new Promise<void>((res) => { hold = res; }); } return 'k'; } } as unknown as GrowthMemory, openCwds: () => s.open, clock: () => s.t.at });
    const deciding = gated.decide(a.id, A, 'approved');
    await vi.waitFor(() => expect(first).toBe(false));
    made(await gated.change(a.id, A, { name: 'late-name' }));
    hold();
    expect(made(await deciding)).toMatchObject({ state: 'approved', words: 'Saved to .reins/workflows/late-name.reins.md.' });
    expect(fs.existsSync(target(A, 'late-name'))).toBe(true);
    expect(fs.existsSync(target(A, 'add-csv-export'))).toBe(false);
  });

  it('two decides at once: exactly one applies', async () => {
    const s = setup();
    const remember = vi.fn(async () => ({ id: 'n9', kind: 'k' }));
    s.mem.fns.remember = remember;
    s.store.putDraft(noteDraft({}, { agent: 'a1' }));
    const both = await Promise.all([s.d.decide('d_00000001', A, 'approved'), s.d.decide('d_00000001', A, 'approved')]);
    expect(both.filter((x) => 'draft' in x)).toHaveLength(1);
    expect(both.filter((x) => 'error' in x)).toEqual([{ error: 'This draft was already decided.', code: 409 }]);
    expect(remember).toHaveBeenCalledTimes(1);
  });
});

describe('G17 the request folder', () => {
  it('a draft made in A and approved from B lands in B', async () => {
    const s = setup();
    const a = await make(s);
    const got = await s.d.get(a.id, B);
    expect((got as { preview: { target: string } }).preview.target).toBe(target(B, 'add-csv-export'));
    made(await s.d.decide(a.id, B, 'approved'));
    expect(fs.existsSync(target(B, 'add-csv-export'))).toBe(true);
    expect(fs.existsSync(target(A, 'add-csv-export'))).toBe(false);
  });
});

describe('409 on the file', () => {
  it('a different file of that name keeps the draft open with the words; the same text approves', async () => {
    const s = setup();
    const a = await make(s);
    fs.mkdirSync(path.dirname(target(A, 'add-csv-export')), { recursive: true });
    fs.writeFileSync(target(A, 'add-csv-export'), 'something else');
    const r = made(await s.d.decide(a.id, A, 'approved'));
    expect(r.state).toBe('open');
    expect(r.words).toBe(`A playbook named add-csv-export already exists in ${path.dirname(target(A, 'add-csv-export'))}. Pick another name.`);
    expect(fs.readFileSync(target(A, 'add-csv-export'), 'utf8')).toBe('something else');

    made(await s.d.change(a.id, A, { name: 'other' }));
    made(await s.d.decide(a.id, A, 'approved'));
    const again = await make(s);
    made(await s.d.change(again.id, A, { name: 'other' }));
    const same = made(await s.d.decide(again.id, A, 'approved'));
    expect(same).toMatchObject({ state: 'approved', words: 'Already saved at .reins/workflows/other.reins.md.' });
  });
});

describe('keys', () => {
  it('change({ text }) holding the key is refused and the draft is as it was', async () => {
    const s = setup({ redact: true });
    const a = await make(s);
    const was = JSON.stringify(s.store.getDraft(a.id));
    expect(fail(await s.d.change(a.id, A, { text: `${WF}\n> ${KEY}\n` }))).toEqual({ error: KEY_IN_WORKFLOW, code: 400 });
    expect(JSON.stringify(s.store.getDraft(a.id))).toBe(was);
    expect(made(await s.d.change(a.id, A, { name: 'fine' }))).toBeDefined();
  });
});

describe('boot', () => {
  it('an applying draft goes back to open; 31 days old decided goes, 29 stays', () => {
    const s = setup({ at: 100 * DAY });
    const base = { store: 'k', cwd: A, by: 'user', title: 'T', createdAt: 1, body: { what: 'note', title: 'T', text: 'x' } } as const;
    s.store.putDraft({ ...base, id: 'd_00000001', state: 'applying' });
    s.store.putDraft({ ...base, id: 'd_00000002', state: 'approved', decidedAt: 100 * DAY - 31 * DAY });
    s.store.putDraft({ ...base, id: 'd_00000003', state: 'discarded', decidedAt: 100 * DAY - 29 * DAY });
    s.d.boot();
    expect(s.store.getDraft('d_00000001')).toMatchObject({ state: 'open', words: 'Approval was interrupted. Check the result and approve again.' });
    expect(s.store.getDraft('d_00000002')).toBeUndefined();
    expect(s.store.getDraft('d_00000003')?.state).toBe('discarded');
  });
});

describe('auto draft (G6)', () => {
  const base = async (over: Over) => {
    const s = setup(over);
    const log = noRow();
    const r = await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1', by: 'auto', log });
    return { s, r, log };
  };

  it('the passing base makes one draft and one row', async () => {
    const { s, r, log } = await base({});
    expect(made(r)).toMatchObject({ by: 'auto', state: 'open' });
    expect(s.store.countDrafts('k')).toBe(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toEqual(['draft', expect.objectContaining({ what: 'workflow', by: 'auto', title: 'add-csv-export' })]);
  });

  it.each<[string, Over]>([
    ['status stopped', { status: 'stopped' }],
    ['no exit 0', { results: [{ exitCode: 1 }] }],
    ['no command result', { results: [] }],
    ['a file under .reins/workflows', { file: 'project' }],
    ['memory off', { memory: false }],
    ['no memory service', { memory: 'none' }],
    ['draftRuns false', { draftRuns: false }],
  ])('%s gives undefined and no row', async (_n, over) => {
    const { s, r, log } = await base(over);
    expect(r).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
    expect(s.store.countDrafts('k')).toBe(0);
  });
});

describe('names', () => {
  it('the second draft of a run gets -2 when the first was saved; no task gives saved-<run>', async () => {
    const s = setup();
    const a = await make(s);
    made(await s.d.decide(a.id, A, 'approved'));
    expect((await make(s)).body).toMatchObject({ name: 'add-csv-export-2' });
    const t = setup({ text: NO_TASK });
    expect((await make(t)).body).toMatchObject({ name: 'saved-r1' });
  });
});

describe('hand mode', () => {
  it('a name change after a text edit sets name inside the text; a broken text refuses; the size limit is 100,000', async () => {
    const s = setup();
    const a = await make(s);
    made(await s.d.change(a.id, A, { text: WF }));
    const c = withPreview(await s.d.change(a.id, A, { name: 'x2' }));
    expect(c.draft.body).toMatchObject({ name: 'x2' });
    expect((c.draft.body as { text: string }).text).toContain('name: x2');
    expect(c.preview.text).toContain('name: x2');
    expect(c.preview.target).toBe(target(A, 'x2'));

    made(await s.d.change(a.id, A, { text: 'nope' }));
    const bad = fail(await s.d.change(a.id, A, { name: 'y' }));
    expect(bad.code).toBe(400);
    expect(bad.error).toMatch(/^Fix the text first: /);

    expect(fail(await s.d.change(a.id, A, { text: 'x'.repeat(100_001) })).code).toBe(400);
    expect(made(await s.d.change(a.id, A, { text: 'x'.repeat(100_000) })).id).toBe(a.id);
  });
});

describe('no memory', () => {
  it('keys are the folder key, noteOn is false, and a workflow draft works end to end', async () => {
    const s = setup({ memory: 'none' });
    expect(s.d.noteOn()).toBe(false);
    const a = await make(s);
    expect(a.store).toBe(folderKey(A));
    expect(made(await s.d.decide(a.id, A, 'approved')).state).toBe('approved');
    expect(fs.existsSync(target(A, 'add-csv-export'))).toBe(true);
    const listed = await s.d.list(A);
    expect((listed as { drafts: Draft[] }).drafts.map((x) => x.id)).toEqual([a.id]);
  });
});

describe('task (P19)', () => {
  it('a task that would not read back loses its leading symbols; a plain one is kept', async () => {
    const s = setup();
    const a = await make(s);
    const c = withPreview(await s.d.change(a.id, A, { task: '- fix it' }));
    expect(c.draft.body).toMatchObject({ task: 'fix it' });
    expect(c.preview.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(parseWorkflow(c.preview.text).workflow?.task).toBe('fix it');
    expect(made(await s.d.change(a.id, A, { task: 'plain' })).body).toMatchObject({ task: 'plain' });
  });
});

describe('preview', () => {
  it('has the receipt as source, the diff, the steps and the target', async () => {
    const s = setup();
    const a = await make(s);
    const p = (await s.d.get(a.id, A)) as { preview: { source: unknown; steps: unknown[]; lines: unknown[]; text: string; target: string } };
    expect(p.preview.source).toEqual({ status: FINISHED, turns: 3, ms: 1000, usd: 0.5, unpriced: false });
    expect(p.preview.steps).toHaveLength(2);
    expect(p.preview.text).toContain('## phase plan');
    expect(p.preview.target).toBe(target(A, 'add-csv-export'));
  });

  it('a run that is gone gives source null, no text and one error', async () => {
    const s = setup();
    const gone: Draft = { id: 'd_00000009', store: 'k', cwd: A, by: 'user', state: 'open', title: 'g', createdAt: 1, runId: 'gone', sessionId: 's1',
      body: { what: 'workflow', from: { sessionId: 's1', runId: 'gone', status: 'stopped', workflow: 'sample' }, name: 'g', scope: 'project', task: '', keep: [] } };
    s.store.putDraft(gone);
    const r = (await s.d.get(gone.id, A)) as { preview: { source: unknown; text: string; diagnostics: Array<{ severity: string; message: string; pos: { line: number; col: number } }> } };
    expect(r.preview.source).toBeNull();
    expect(r.preview.text).toBe('');
    expect(r.preview.diagnostics).toEqual([{ severity: 'error', message: 'That run is no longer stored. Edit the text to keep this draft.', pos: { line: 1, col: 1 } }]);
  });
});

const noteDraft = (over: Partial<Draft> = {}, body: Partial<Extract<Draft['body'], { what: 'note' }>> = {}): Draft => ({
  id: 'd_00000001', store: 'k', cwd: A, by: 'agent', state: 'open', title: 'T', createdAt: 1, sessionId: 's1',
  body: { what: 'note', title: 'T', text: 'x', ...body }, ...over,
});
const hideDraft = (over: Partial<Draft> = {}): Draft => ({
  id: 'd_00000002', store: 'k', cwd: A, by: 'curator', state: 'open', title: 'Hide 3 notes not used lately', createdAt: 1,
  body: { what: 'hide', report: { at: 1, ms: 1, checked: 3, stale: 3, proposed: 3 }, items: [
    { id: 'n1', kind: 'k', title: 'T1', why: 'old', pick: true },
    { id: 'n2', kind: 'k', title: 'T2', why: 'old', pick: true },
    { id: 'n3', kind: 'k', title: 'T3', why: 'old', pick: false },
  ] }, ...over,
});
const stateOf = (s: S, id: string) => s.store.getDraft(id)?.state;

describe('approve a note (test 6)', () => {
  it('calls remember once with the note purpose; approved says Saved to memory', async () => {
    const s = setup();
    const remember = vi.fn(async () => ({ id: 'n9', kind: 'k' }));
    s.mem.fns.remember = remember;
    s.store.putDraft(noteDraft({}, { agent: 'a1' }));
    const r = made(await s.d.decide('d_00000001', A, 'approved'));
    expect(r).toMatchObject({ state: 'approved', words: 'Saved to memory.' });
    expect(remember).toHaveBeenCalledTimes(1);
    expect(remember).toHaveBeenCalledWith(A, { purpose: 'note', title: 'T', text: 'x', inferred: true, by: { session: 's1', agent: 'a1' } }, { by: 'draft', draftId: 'd_00000001' });
  });

  it.each([
    ['skipped', { skipped: 'This Knowl has no kind for notes.' }, 'This Knowl has no kind for notes.'],
    ['error', { error: 'Memory is off. Turn it on in Settings.' }, 'Memory is off. Turn it on in Settings.'],
  ])('%s keeps the draft open with the words', async (_n, answer, words) => {
    const s = setup();
    s.mem.fns.remember = vi.fn(async () => answer);
    s.store.putDraft(noteDraft());
    const r = made(await s.d.decide('d_00000001', A, 'approved'));
    expect(r).toMatchObject({ state: 'open', words });
  });
});

describe('approve a hide draft (test 7)', () => {
  it('hides the picked, keeps the unpicked, and says so', async () => {
    const s = setup();
    const hide = vi.fn(async () => undefined);
    const keepUsage = vi.fn(async () => undefined);
    s.mem.fns.hide = hide;
    s.mem.fns.keepUsage = keepUsage;
    s.store.putDraft(hideDraft());
    const r = made(await s.d.decide('d_00000002', A, 'approved'));
    expect(r).toMatchObject({ state: 'approved', words: 'Hid 2 notes.' });
    expect(hide.mock.calls).toEqual([[A, 'n1', true, { by: 'curator', draftId: 'd_00000002' }], [A, 'n2', true, { by: 'curator', draftId: 'd_00000002' }]]);
    expect(keepUsage.mock.calls).toEqual([[A, ['n3']]]);
  });

  it('one hide failing is still approved, naming it', async () => {
    const s = setup();
    s.mem.fns.hide = vi.fn(async (_c: string, id: string) => (id === 'n2' ? 'Gone.' : undefined));
    s.mem.fns.keepUsage = vi.fn(async () => undefined);
    s.store.putDraft(hideDraft());
    const r = made(await s.d.decide('d_00000002', A, 'approved'));
    expect(r).toMatchObject({ state: 'approved', words: 'Hid 1 of 2. Not hidden: T2: Gone.' });
  });

  it('discard keeps every note and calls keepUsage with all ids; a note draft discard calls none', async () => {
    const s = setup();
    const keepUsage = vi.fn(async () => undefined);
    s.mem.fns.keepUsage = keepUsage;
    s.store.putDraft(hideDraft());
    s.store.putDraft(noteDraft());
    expect(made(await s.d.decide('d_00000002', A, 'discarded')).state).toBe('discarded');
    expect(keepUsage.mock.calls).toEqual([[A, ['n1', 'n2', 'n3']]]);
    made(await s.d.decide('d_00000001', A, 'discarded'));
    expect(keepUsage).toHaveBeenCalledTimes(1);
  });
});

describe('a throw in the write (test 8)', () => {
  it('puts the draft back to open with the words', async () => {
    const s = setup();
    s.mem.fns.remember = vi.fn(async () => { throw new Error('boom'); });
    s.store.putDraft(noteDraft());
    const r = made(await s.d.decide('d_00000001', A, 'approved'));
    expect(r).toMatchObject({ state: 'open', words: 'Approval failed: boom.' });
    s.mem.fns.remember = vi.fn(async () => ({ id: 'n1', kind: 'k' }));
    expect(made(await s.d.decide('d_00000001', A, 'approved')).state).toBe('approved');
  });
});

describe('caps (test 10)', () => {
  const seed = (s: S, n: number, by: 'user' | 'agent') => {
    for (let i = 0; i < n; i++) s.store.putDraft(noteDraft({ id: `d_${by === 'agent' ? 'a' : 'b'}${String(i).padStart(7, '0')}`.replace('d_a', 'd_0').replace('d_b', 'd_1'), by }));
  };

  it('20 open drafts refuse the 21st; an auto call gets undefined; one discard makes room', async () => {
    const s = setup();
    seed(s, 20, 'user');
    const f = fail(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1', by: 'user' }));
    expect(f.error).toContain('20');
    expect(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1', by: 'auto' })).toBeUndefined();
    expect(s.store.countDrafts('k')).toBe(20);
    s.mem.fns.keepUsage = vi.fn();
    made(await s.d.decide(s.store.listDrafts('k', ['open'])[0]!.id, A, 'discarded'));
    expect(made(await s.d.fromRun({ sessionId: 's1', cwd: A, runId: 'r1', by: 'user' })).state).toBe('open');
  });

  const TOO_MANY = 'Too many notes are waiting for the user. Ask them to look at Drafts.';
  it('10 open agent drafts refuse a note; 9 take one', async () => {
    const s = setup();
    const log = noRow();
    seed(s, 9, 'agent');
    const ok = await s.d.proposeNote({ sessionId: 's1', cwd: A, title: 't', text: 'x', log });
    expect(ok.isError).toBeUndefined();
    const no = await s.d.proposeNote({ sessionId: 's1', cwd: A, title: 't', text: 'x', log });
    expect(no).toEqual({ words: TOO_MANY, isError: true });
    expect(s.store.countDrafts('k', 'agent')).toBe(10);
  });

  it('two parallel proposals at 9 make exactly one draft', async () => {
    const s = setup();
    seed(s, 9, 'agent');
    const log = noRow();
    const both = await Promise.all([1, 2].map(() => s.d.proposeNote({ sessionId: 's1', cwd: A, title: 't', text: 'x', log })));
    expect(both.filter((x) => !x.isError)).toHaveLength(1);
    expect(s.store.countDrafts('k', 'agent')).toBe(10);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('proposeNote (test 11)', () => {
  const ask = (s: S, title: string, text: string, extra: { agent?: string } = {}) => {
    const log = noRow();
    return s.d.proposeNote({ sessionId: 's1', cwd: A, title, text, ...extra, log }).then((r) => ({ r, log }));
  };

  it('memory on makes a note draft and one row; noteOn follows memory', async () => {
    const s = setup();
    expect(s.d.noteOn()).toBe(true);
    const { r, log } = await ask(s, ' Title ', ' body ', { agent: 'a1' });
    expect(r.isError).toBeUndefined();
    const id = /\((d_[0-9a-f]{8})\)/.exec(r.words)?.[1];
    expect(r.words).toBe(`Proposed as a draft (${id}). The user will review it.`);
    expect(s.store.getDraft(id!)).toMatchObject({ by: 'agent', state: 'open', title: 'Title', sessionId: 's1', cwd: A, store: 'k', body: { what: 'note', title: 'Title', text: 'body', agent: 'a1' } });
    expect(log.mock.calls).toEqual([['draft', { id, what: 'note', title: 'Title', by: 'agent', agent: 'a1' }]]);
    s.mem.on = false;
    expect(s.d.noteOn()).toBe(false);
  });

  it('N8: memory on but no memory mod installed: not offered, and a proposal is refused', async () => {
    const store = openStore(':memory:');
    const mk = (installed: boolean) => createDrafts({ store, home, memory: fakeMemory({ on: true, fns: {} }), installed: () => installed, openCwds: () => [A] });
    expect(mk(true).noteOn()).toBe(true);
    const none = mk(false);
    expect(none.noteOn()).toBe(false);
    expect(await none.proposeNote({ sessionId: 's1', cwd: A, title: 't', text: 'x', log: noRow() })).toEqual({ words: 'Memory is off.', isError: true });
    expect(store.countDrafts('k')).toBe(0);
  });

  it('memory off and no memory refuse with Memory is off.', async () => {
    const off = setup({ memory: false });
    expect((await ask(off, 't', 'x')).r).toEqual({ words: 'Memory is off.', isError: true });
    const none = setup({ memory: 'none' });
    expect((await ask(none, 't', 'x')).r).toEqual({ words: 'Memory is off.', isError: true });
    expect(off.store.countDrafts('k')).toBe(0);
  });

  it('a key in the raw title or text, an empty title, a long text are refused and nothing is stored', async () => {
    const s = setup({ redact: true });
    const key = 'That text holds a saved key, so it was not proposed.';
    expect((await ask(s, `a ${KEY}`, 'x')).r).toEqual({ words: key, isError: true });
    expect((await ask(s, 't', `a ${KEY}`)).r).toEqual({ words: key, isError: true });
    expect((await ask(s, '  ', 'x')).r.isError).toBe(true);
    expect((await ask(s, 't', 'x'.repeat(2_001))).r.isError).toBe(true);
    expect((await ask(s, 't'.repeat(201), 'x')).r.isError).toBe(true);
    expect(s.store.countDrafts('k')).toBe(0);
    expect((await ask(s, 't'.repeat(200), 'x'.repeat(2_000))).r.isError).toBeUndefined();
    expect(s.store.countDrafts('k')).toBe(1);
  });
});

describe('tidy (test 15)', () => {
  const report = (at: number, over: Partial<{ skipped: string; proposed: number }> = {}) => ({ at, ms: 5, checked: 2, stale: 2, proposed: over.proposed ?? 2, ...(over.skipped ? { skipped: over.skipped } : {}) });
  const items = [{ id: 'n1', kind: 'k', title: 'T1', why: 'Not used for 40 days', pick: true }, { id: 'n2', kind: 'k', title: 'T2', why: 'Not used for 40 days', pick: true }];
  const withUsage = (over: Over = {}) => {
    const s = setup(over);
    s.store.touchUsage('k', [{ id: 'n1', title: 'T1' }, { id: 'n2', title: 'T2' }], 1, 'seen');
    const tidy = vi.fn(async () => ({ report: report(s.t.at), items }));
    s.mem.fns.tidy = tidy;
    return { s, tidy };
  };
  const HOUR = 3_600_000;

  it('a due pass makes one hide draft; a second within the hours is undefined; after them it replaces the draft', async () => {
    const { s, tidy } = withUsage();
    const first = (await s.d.tidy(A, { auto: true })) as { tidy: { proposed: number }; draft: Draft };
    expect(first.tidy.proposed).toBe(2);
    expect(first.draft).toMatchObject({ by: 'curator', state: 'open', title: 'Hide 2 notes not used lately', store: 'k', cwd: A });
    expect(first.draft.body).toMatchObject({ what: 'hide', items });
    expect(tidy).toHaveBeenCalledWith(A, { auto: true });
    s.t.at += HOUR;
    expect(await s.d.tidy(A, { auto: true })).toBeUndefined();
    expect(tidy).toHaveBeenCalledTimes(1);
    s.t.at += 24 * HOUR;
    const second = (await s.d.tidy(A, { auto: true })) as { draft: Draft };
    expect(tidy).toHaveBeenCalledTimes(2);
    expect(s.store.getDraft(first.draft.id)).toMatchObject({ state: 'discarded', words: 'Replaced by a newer tidy pass.' });
    expect(s.store.listDrafts('k', ['open']).map((x) => x.id)).toEqual([second.draft.id]);
  });

  it('auto is undefined with no usage rows, memory off, no memory (present case: the base above)', async () => {
    const none = withUsage();
    none.s.store.dropUsage('k', 'n1');
    none.s.store.dropUsage('k', 'n2');
    expect(await none.s.d.tidy(A, { auto: true })).toBeUndefined();
    const off = withUsage({ memory: false });
    expect(await off.s.d.tidy(A, { auto: true })).toBeUndefined();
    expect(none.tidy).not.toHaveBeenCalled();
    expect(off.tidy).not.toHaveBeenCalled();
  });

  it('a pass in flight: auto answers undefined, a manual call awaits the same pass', async () => {
    const { s, tidy } = withUsage();
    let release!: () => void;
    tidy.mockImplementation(() => new Promise((res) => { release = () => res({ report: report(s.t.at), items }); }));
    const a = s.d.tidy(A, { auto: true });
    await vi.waitFor(() => expect(tidy).toHaveBeenCalledTimes(1));
    expect(await s.d.tidy(A, { auto: true })).toBeUndefined();
    const m = s.d.tidy(A, { auto: false });
    await new Promise((res) => setTimeout(res, 0)); // let the manual call reach the pass in flight
    release();
    const [ra, rm] = (await Promise.all([a, m])) as Array<{ draft: Draft }>;
    expect(tidy).toHaveBeenCalledTimes(1);
    expect(rm.draft.id).toBe(ra.draft.id);
    expect(s.store.countDrafts('k')).toBe(1);
  });

  it('a skipped report is saved and shown but does not reset the hours; a good one does', async () => {
    const { s, tidy } = withUsage();
    expect((await s.d.list(A) as { tidy?: unknown }).tidy).toBeUndefined();
    tidy.mockResolvedValueOnce({ report: report(s.t.at, { skipped: 'Memory was not ready.', proposed: 0 }), items: [] });
    const r = (await s.d.tidy(A, { auto: false })) as { tidy: { skipped?: string }; draft?: Draft };
    expect(r.tidy.skipped).toBe('Memory was not ready.');
    expect(r.draft).toBeUndefined();
    expect((await s.d.list(A) as { tidy?: { skipped?: string } }).tidy?.skipped).toBe('Memory was not ready.');
    s.t.at += HOUR;
    const good = (await s.d.tidy(A, { auto: true })) as { draft: Draft };
    expect(tidy).toHaveBeenCalledTimes(2);
    expect(good.draft.title).toBe('Hide 2 notes not used lately');
    expect((await s.d.list(A) as { tidy?: { skipped?: string } }).tidy?.skipped).toBeUndefined();
    s.t.at += HOUR;
    expect(await s.d.tidy(A, { auto: true })).toBeUndefined();
  });

  it('N3: an auto pass that was skipped keeps the good report and records nothing; a manual one shows why', async () => {
    const { s, tidy } = withUsage();
    const good = (await s.d.tidy(A, { auto: true })) as { tidy: { at: number } };
    const shown = () => (s.d.list(A) as Promise<{ tidy?: { at: number; skipped?: string } }>).then((l) => l.tidy);
    expect(await shown()).toMatchObject({ at: good.tidy.at });
    s.t.at += 25 * HOUR;
    tidy.mockResolvedValueOnce({ report: report(s.t.at, { skipped: 'Memory was not ready.', proposed: 0 }), items: [] });
    expect(await s.d.tidy(A, { auto: true })).toBeUndefined();
    expect(tidy).toHaveBeenCalledTimes(2);
    expect((await shown())?.skipped).toBeUndefined();
    expect((await shown())?.at).toBe(good.tidy.at);
    tidy.mockResolvedValueOnce({ report: report(s.t.at, { skipped: 'Memory was not ready.', proposed: 0 }), items: [] });
    expect(((await s.d.tidy(A, { auto: false })) as { tidy: { skipped?: string } }).tidy.skipped).toBe('Memory was not ready.');
    expect((await shown())?.skipped).toBe('Memory was not ready.');
  });

  it('memory.curator false: auto is undefined, a manual pass runs', async () => {
    const { s, tidy } = withUsage();
    s.store.putSetting('memory.curator', false);
    expect(await s.d.tidy(A, { auto: true })).toBeUndefined();
    expect(tidy).not.toHaveBeenCalled();
    const m = (await s.d.tidy(A, { auto: false })) as { draft: Draft };
    expect(tidy).toHaveBeenCalledTimes(1);
    expect(m.draft.by).toBe('curator');
  });

  it('a manual pass with nothing proposed makes no draft and keeps the open one; a refusal is a 400', async () => {
    const { s, tidy } = withUsage();
    const first = (await s.d.tidy(A, { auto: false })) as { draft: Draft };
    tidy.mockResolvedValueOnce({ report: report(s.t.at, { proposed: 0 }), items: [] });
    const none = (await s.d.tidy(A, { auto: false })) as { tidy: unknown; draft?: Draft };
    expect(none.draft).toBeUndefined();
    expect(stateOf(s, first.draft.id)).toBe('open');
    tidy.mockResolvedValueOnce({ error: 'Memory is off. Turn it on in Settings.' } as never);
    expect(fail(await s.d.tidy(A, { auto: false }))).toEqual({ error: 'Memory is off. Turn it on in Settings.', code: 400 });
    expect(fail(await s.d.tidy(path.join(tmp, 'c'), { auto: false })).code).toBe(400);
  });
});

describe('note and hide change (test 18)', () => {
  it('title 1..200 and text 1..8,000 are taken; outside them, or with the key, refused', async () => {
    const s = setup({ redact: true });
    s.store.putDraft(noteDraft());
    const id = 'd_00000001';
    expect(fail(await s.d.change(id, A, { title: '' })).code).toBe(400);
    expect(fail(await s.d.change(id, A, { title: 't'.repeat(201) })).code).toBe(400);
    expect(fail(await s.d.change(id, A, { text: '' })).code).toBe(400);
    expect(fail(await s.d.change(id, A, { text: 'x'.repeat(8_001) })).code).toBe(400);
    expect(fail(await s.d.change(id, A, { title: `k ${KEY}` })).error).toBe('That text holds a saved key, so it was not saved.');
    expect(fail(await s.d.change(id, A, { text: `k ${KEY}` })).code).toBe(400);
    expect(s.store.getDraft(id)).toMatchObject({ title: 'T', body: { title: 'T', text: 'x' } });
    const ok = made(await s.d.change(id, A, { title: 't'.repeat(200), text: 'x'.repeat(8_000) }));
    expect(ok).toMatchObject({ title: 't'.repeat(200), body: { what: 'note', title: 't'.repeat(200) } });
    expect((ok.body as { text: string }).text).toHaveLength(8_000);
  });

  it('picks sets which hide items stay ticked', async () => {
    const s = setup();
    s.store.putDraft(hideDraft());
    const r = made(await s.d.change('d_00000002', A, { picks: ['n2', 'n3'] }));
    expect((r.body as { items: Array<{ id: string; pick: boolean }> }).items.map((x) => [x.id, x.pick])).toEqual([['n1', false], ['n2', true], ['n3', true]]);
  });
});