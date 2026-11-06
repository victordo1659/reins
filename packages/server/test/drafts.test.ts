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

const fakeMemory = (state: { on: boolean; keys?: Record<string, string> }) => ({
  on: () => state.on,
  storeOf: async (cwd: string) => state.keys?.[cwd] ?? 'k',
}) as unknown as GrowthMemory;

interface Over { id?: string; text?: string; status?: string; results?: Array<{ exitCode: number }>; file?: string; draftRuns?: boolean; memory?: boolean | 'none'; session?: string; at?: number; redact?: boolean }
function setup(over: Over = {}) {
  const store = openStore(':memory:');
  const mem = { on: over.memory !== false, keys: {} as Record<string, string> };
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
