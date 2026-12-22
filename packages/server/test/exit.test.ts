// The Phase 3b exit test (plan 15d 3b.8 lines 1609-1620, 13 line 677): the checks over real HTTP,
// with the fake Messages server behind the real loop. Assertions are on session_log and on what the fake saw.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { shellToolName } from '../src/loop/tools.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

afterEach(cleanup);

const T = 20_000;
const TURNS = { text: 'ONE' };
const DONE = 'REINS: done';
const EDIT = (file: string) => ({ name: 'Edit', input: { file_path: file, old_string: 'old', new_string: 'new' } });
// A shell tool asks under the default policy; a project edit does not.
const SHELL = { name: shellToolName(process.platform), input: { command: "node -e \"require('fs').writeFileSync('ran.txt','x')\"" } };
const READ = (file: string) => ({ name: 'Read', input: { file_path: file } });

const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const ECHO = `${FRONT}## run \`echo hi\`\n\n## phase go\n> do it\n`;
const WITH_BLOCK = `${FRONT}## playbook rp\n\n## gate\nuntil: you approve\n\n## phase go\n> do it\n`;
const RP = '---\nreins: 1\nblock: rp\n---\n\n## run `echo one`\n';
const put = (dir: string, name: string, text: string) => {
  const f = path.join(dir, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return f;
};

const engineRows = (w: LoopWorld, id: string) => w.rows(id, 'engine').map((r) => r.data as { type: string; reason?: string; channel?: string });
const receipts = (w: LoopWorld, id: string, n: number) => until(() => w.rows(id, 'receipt').length >= n);
const sentTo = (w: LoopWorld) => JSON.stringify(w.fake.requests.map((r) => r.body.messages));

describe('Phase 3b exit test (spec 3b.8)', () => {
  it('1. a plain message is a plain turn with no Reins header', async () => {
    const w = await bootLoop([TURNS]);
    const id = await w.session();
    expect((await w.say(id, 'what does upload.mjs do?')).status).toBe(200);
    await w.settled(id, 1);
    expect(w.fake.requests).toHaveLength(1);
    const sent = JSON.stringify(w.fake.requests[0]!.body.messages);
    expect(sent).toContain('what does upload.mjs do?');
    expect(sent).not.toContain('REINS');
    expect(w.rows(id, 'run_started')).toEqual([]);
  }, T);

  it('2. a tool call raises a question, n <reason> denies it, and with auto-approve on the next one never asks', async () => {
    const w = await bootLoop([{ tools: [SHELL] }, { tools: [SHELL] }]);
    const id = await w.session();
    await w.say(id, 'change upload');
    const q = await askedQuestion(w.store, id, 'tool');
    expect((await w.answer(id, q.id, 'n no way')).status).toBe(200);
    await w.settled(id, 1);
    expect(fs.existsSync(path.join(w.cwd, 'ran.txt'))).toBe(false); // the no kept it from running
    expect((await w.post(id, 'settings', { autoApprove: true })).status).toBe(200);
    await w.say(id, 'change it again');
    await w.settled(id, 2);
    expect(fs.existsSync(path.join(w.cwd, 'ran.txt'))).toBe(true); // the second command ran with no question
    // the denial reached the model as the tool's result
    expect(sentTo(w)).toContain('no way');
    // both questions are logged (spec 1418); the second is answered y at once by auto-approve
    const asked = w.rows(id, 'question').map((r) => (r.data as { id: string }).id);
    expect(asked).toHaveLength(2);
    expect(w.rows(id, 'answer').map((r) => r.data)).toEqual([{ questionId: asked[0], answer: 'n no way' }, { questionId: asked[1], answer: 'y', by: 'auto' }]);
    const rows = w.store.readLog(id);
    const at = rows.findIndex((r) => r.type === 'settings');
    expect(at).toBeGreaterThan(0);
    expect(rows.slice(at).some((r) => r.type === 'status' && (r.data as { status: string }).status === 'waiting')).toBe(false);
  }, T);

  it('3. #read-only blocks an edit: a refusal in the log, and the file is untouched', async () => {
    const w = await bootLoop([{ tools: [EDIT('upload.mjs')], text: DONE }]);
    put(w.cwd, 'upload.mjs', 'old');
    const id = await w.session();
    expect((await w.say(id, 'edit upload.mjs', [{ tag: 'read-only' }])).status).toBe(200);
    await receipts(w, id, 1);
    const refusal = engineRows(w, id).find((e) => e.type === 'refusal');
    expect(refusal?.reason).toContain('read-only');
    expect(fs.readFileSync(path.join(w.cwd, 'upload.mjs'), 'utf8')).toBe('old');
    expect(w.rows(id, 'message')[0]!.data).toEqual({ role: 'user', text: 'edit upload.mjs', tags: [{ tag: 'read-only' }], mark: true });
  }, T);

  it('4. #guard migrations/** blocks a migrations edit', async () => {
    const w = await bootLoop([{ tools: [EDIT('migrations/0001.sql')], text: DONE }]);
    put(w.cwd, 'migrations/0001.sql', 'old');
    const id = await w.session();
    expect((await w.say(id, 'add a column', [{ tag: 'guard', arg: 'migrations/**' }])).status).toBe(200);
    await receipts(w, id, 1);
    const refusal = engineRows(w, id).find((e) => e.type === 'refusal');
    expect(refusal?.reason).toContain('migrations/0001.sql is guarded');
  }, T);

  it('5. #gate pauses with a gate question, and approve goes on', async () => {
    const w = await bootLoop([{ text: DONE }]);
    const id = await w.session();
    expect((await w.say(id, 'go', [{ tag: 'gate' }])).status).toBe(200);
    const q = await askedQuestion(w.store, id, 'gate');
    expect(w.rows(id, 'run_finished')).toEqual([]);
    expect((await w.answer(id, q.id, 'approve')).status).toBe(200);
    await receipts(w, id, 1);
    expect(w.rows(id, 'run_finished')).toHaveLength(1);
    expect(w.rows(id, 'answer').map((r) => r.data)).toEqual([{ questionId: q.id, answer: 'approve' }]);
  }, T);

  it('6. a steer card sent mid-turn is delivered mid-turn', async () => {
    const w = await bootLoop([{ tools: [READ('a.txt'), READ('b.txt'), READ('c.txt')], delayMs: 150 }]);
    for (const f of ['a.txt', 'b.txt', 'c.txt']) put(w.cwd, f, f);
    const id = await w.session();
    await w.say(id, 'read three files');
    await until(() => engineRows(w, id).some((e) => e.type === 'tool_call'));
    expect((await w.card(id, 'End your answer with PINEAPPLE.', 'steer')).status).toBe(200);
    await w.settled(id, 1);
    expect(engineRows(w, id).filter((e) => e.type === 'card_delivered' && e.channel === 'mid-turn')).toHaveLength(1);
    expect(sentTo(w)).toContain('PINEAPPLE'); // the card went to the model with a tool result, before the answer
    expect(w.rows(id, 'message')).toHaveLength(1);
    expect(w.rows(id, 'cards_unsent')).toEqual([]);
  }, T);

  it('7. two sessions run side by side and their logs do not mix', async () => {
    const w = await bootLoop([{ text: 'A1', on: 'alpha one' }, { text: 'B1', on: 'beta one' }, { text: 'A2', on: 'alpha two' }]);
    const a = await w.session();
    const b = await w.session();
    await Promise.all([w.say(a, 'alpha one'), w.say(b, 'beta one')]);
    await Promise.all([w.settled(a, 1), w.settled(b, 1)]);
    await w.say(a, 'alpha two');
    await w.settled(a, 2);
    const texts = (id: string) => w.rows(id, 'message').map((r) => (r.data as { text: string }).text);
    expect(texts(a)).toEqual(['alpha one', 'alpha two']);
    expect(texts(b)).toEqual(['beta one']);
    for (const id of [a, b]) {
      const seqs = w.store.readLog(id).map((r) => r.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    }
    const said = (id: string) => w.rows(id, 'engine').filter((r) => (r.data as { type: string }).type === 'text').map((r) => (r.data as { text?: string }).text);
    expect(said(a).join('')).toContain('A1');
    expect(said(b).join('')).not.toContain('A');
    const ea = w.store.getSession(a)!.engineSessionId;
    const eb = w.store.getSession(b)!.engineSessionId;
    expect(ea).toEqual(expect.any(String));
    expect(eb).toEqual(expect.any(String));
    expect(ea).not.toBe(eb);
  }, T);

  it('8. after a restart the session list and history are back, and the next message goes on from the saved history', async () => {
    const dir = tmpDir();
    const file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop([TURNS], { store: openStore(file), dir });
    const id = await w1.session({ title: 'Named' });
    await w1.say(id, 'before the restart');
    await w1.settled(id, 1);
    const before = w1.store.readLog(id);
    await w1.srv.close();
    w1.store.close();

    const w2 = await bootLoop([{ text: 'TWO' }], { store: openStore(file), dir, provider: w1.fake });
    const state = (await w2.api('GET', '/api/state')).json;
    expect(state.sessions.map((s: { id: string; title?: string }) => [s.id, s.title])).toEqual([[id, 'Named']]);
    const log = (await w2.api('GET', `/api/sessions/${id}/log`)).json.rows;
    expect(log.slice(0, before.length)).toEqual(before);
    await w2.say(id, 'after the restart');
    await w2.settled(id, 2);
    const last = JSON.stringify(w2.fake.requests.at(-1)!.body.messages);
    expect(last).toContain('before the restart');
    expect(last).toContain('after the restart');
  }, T);

  it('9. a workflow file with a command gets a trust question; after y the same file runs with no question', async () => {
    const w = await bootLoop([{ text: DONE }, { text: DONE }]);
    const id = await w.session();
    const file = put(w.cwd, 'a.reins.md', ECHO);
    expect((await w.post(id, 'run', { path: file })).status).toBe(200);
    const q = await askedQuestion(w.store, id, 'trust');
    expect(q.detail).toBe('echo hi\nnpm test');
    expect(w.rows(id, 'run_started')).toEqual([]);
    expect(w.fake.requests).toEqual([]);
    expect((await w.answer(id, q.id, 'y')).status).toBe(200);
    await until(() => w.rows(id, 'run_finished').length === 1);
    await w.settled(id, 0);
    expect((await w.post(id, 'run', { path: file })).status).toBe(200);
    await until(() => w.rows(id, 'run_finished').length === 2);
    expect(w.rows(id, 'question').filter((r) => (r.data as { kind: string }).kind === 'trust')).toHaveLength(1);
  }, T);

  it('10. after a restart a run from a workflow file that was detached at a gate resumes and finishes', async () => {
    const dir = tmpDir();
    const file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop([{ text: DONE }], { store: openStore(file), dir });
    const id = await w1.session();
    put(w1.cwd, 'blocks/rp.reins.md', RP);
    expect((await w1.post(id, 'run', { path: put(w1.cwd, 'a.reins.md', WITH_BLOCK) })).status).toBe(200);
    await w1.answer(id, (await askedQuestion(w1.store, id, 'trust')).id, 'y');
    await askedQuestion(w1.store, id, 'gate');
    const runId = w1.rows(id, 'run_started')[0]!.runId!;
    await w1.srv.close();
    w1.store.close();

    const w2 = await bootLoop([], { store: openStore(file), dir, provider: w1.fake });
    expect(w2.rows(id, 'run_detached').map((r) => r.runId)).toEqual([runId]);
    expect(w2.rows(id, 'run_finished')).toEqual([]);
    expect((await w2.post(id, 'resume', { runId })).status).toBe(200);
    const q = await askedQuestion(w2.store, id, 'gate');
    expect((await w2.answer(id, q.id, 'approve')).status).toBe(200);
    await until(() => w2.rows(id, 'run_finished').length === 1);
    await receipts(w2, id, 1);
    expect(w2.rows(id, 'receipt')).toHaveLength(1);
  }, T);
});
