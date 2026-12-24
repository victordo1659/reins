// W12: the server seams the CLI codes against: the chat's own fence and dollar limit in the settings action, `active()`, the stream's `only`,
// the open questions in a chat's view, the parallel preview's `check`, and the Safety setting.
import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ToolRequest } from '@reins/core';
import { DENY_GIT } from '../src/approve-fence.js';
import type { Question } from '../src/drive.js';
import { shellToolName } from '../src/loop/tools.js';
import { openSession } from '../src/session.js';
import { openStore, type LogRow } from '../src/store.js';
import { FAKE_PROVIDER, until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup } from './http-helpers.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-seams-')); tmps.push(d); return d; };
afterEach(async () => {
  await cleanup();
  for (const d of tmps.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } }
});

const sh = (command: string) => ({ tool: 'Bash', input: { command }, approve: true });
const TURN = { text: 'ONE' };
const APPROVE = { tools: [{ name: shellToolName(process.platform), input: { command: 'echo hi' } }] };   // the shell asks under the default policy (a write inside the folder does not)

/** A session of its own, with the test engine: the chat's own fence is a session matter. */
function chat(script: TestTurn[]) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  let onApprove: ((r: ToolRequest) => Promise<unknown>) | undefined;
  const s = openSession({ store, makeEngine: (o) => { onApprove = o.onApprove as typeof onApprove; return t.makeEngine(o); }, dir: tmp() }, row, true);
  const log = () => store.readLog('s1');
  const open = (kind: Question['kind']) => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as Question)
      .filter((q) => q.kind === kind && !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as { questionId: string }).questionId === q.id));
  };
  const question = async (kind: Question['kind']) => { await until(() => open(kind).length > 0, 3000); return open(kind)[0]!; };
  const answers = () => log().filter((r) => r.type === 'answer').map((r) => r.data as { answer: string; by?: string });
  return { s, t, log, open, question, answers, ask: (r: ToolRequest) => onApprove!(r) };
}

describe('approve: fence in the settings action', () => {
  it('an off-list tool is refused with DENY_GIT and a safe shape is answered, both by the fence', async () => {
    const x = chat([{ tools: [sh('npm run lint'), sh('git push origin main')] }]);
    expect(x.s.settings({ approve: 'fence' })).toEqual({ ok: true });
    x.s.message('go');
    await x.s.idle();
    expect(x.answers().slice(-2)).toEqual([{ questionId: expect.any(String), answer: 'y', by: 'fence' }, { questionId: expect.any(String), answer: DENY_GIT, by: 'fence' }]);
    expect(x.open('tool')).toEqual([]);
  });

  it('the fence is gone after the job: the next message asks', async () => {
    const x = chat([{ tools: [sh('npm run lint')] }, { tools: [sh('npm run lint')] }]);
    expect(x.s.settings({ approve: 'fence' })).toEqual({ ok: true });
    x.s.message('one');
    await x.s.idle();
    expect(x.answers().some((a) => a.by === 'fence')).toBe(true);
    x.s.message('two');
    const q = await x.question('tool');
    expect(q.kind).toBe('tool');
    x.s.answer(q.id, 'y');
    await x.s.idle();
  });

  it('over HTTP: approve: x is 400, and capUsd 0 and "a" are 400 with the words', async () => {
    const w = await bootLoop([TURN]);
    const id = await w.session();
    const bad = await w.post(id, 'settings', { approve: 'x' });
    expect([bad.status, bad.json.error]).toEqual([400, 'approve must be fence.']);
    for (const capUsd of [0, 'a', -1]) {
      const r = await w.post(id, 'settings', { capUsd });
      expect([r.status, r.json.error]).toEqual([400, 'capUsd must be a dollar amount over 0.']);
    }
    expect((await w.post(id, 'settings', { approve: 'fence', capUsd: 3 })).status).toBe(200);
    expect(w.rows(id, 'settings').map((r) => r.data)).toEqual([{ capUsd: 3 }]);
  });
});

describe('active()', () => {
  it('is { busy: [], watchers: 0 } at rest; a stream makes watchers 1 and closing it 0', async () => {
    const w = await bootLoop([TURN]);
    expect(w.srv.active()).toEqual({ busy: [], watchers: 0 });
    const st = streamOnly(w.srv, undefined);
    await until(() => w.srv.active().watchers === 1);
    st.close();
    await until(() => w.srv.active().watchers === 0);
  });

  it('a running chat is in busy', async () => {
    const w = await bootLoop([{ hangMs: 600 }]);
    const id = await w.session({ title: 'Busy one' });
    expect((await w.say(id, 'go')).status).toBe(200);
    await until(() => w.srv.active().busy.length === 1);
    expect(w.srv.active().busy).toEqual([{ id, title: 'Busy one', status: 'running' }]);
    await w.settled(id, 1);
    await until(() => w.srv.active().busy.length === 0);
  });
});

/** An SSE client with the Bearer header and `only`. */
function streamOnly(srv: { port: number; token: string }, only: string[] | undefined, first: string[] = []) {
  const rows: LogRow[] = [];
  let done = false;
  let buf = '';
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: `/api/stream?first=${first.join(',')}${only ? `&only=${only.join(',')}` : ''}`, agent: false, headers: { authorization: `Bearer ${srv.token}` } }, (res) => {
    res.setEncoding('utf8');
    res.on('error', () => {});
    res.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (block.startsWith('data: ')) rows.push(JSON.parse(block.slice(6)));
        else if (block.startsWith('event: replay_done')) done = true;
      }
    });
  });
  req.on('error', () => {});
  req.end();
  return { rows, replayed: () => done, close: () => req.destroy() };
}

describe('GET /api/stream?only=', () => {
  it('replays and streams only the named chats rows', async () => {
    const w = await bootLoop([{ text: 'ONE' }, { text: 'TWO' }]);
    const a = await w.session();
    const b = await w.session();
    const st = streamOnly(w.srv, [a]);
    await until(() => st.replayed());
    expect(st.rows.length).toBeGreaterThan(0);
    expect(new Set(st.rows.map((r) => r.sessionId))).toEqual(new Set([a]));
    expect((await w.say(b, 'to b')).status).toBe(200);
    await w.settled(b, 1);
    expect((await w.say(a, 'to a')).status).toBe(200);
    await w.settled(a, 1);
    await until(() => st.rows.some((r) => r.sessionId === a && r.type === 'turn_ended'));
    expect(st.rows.some((r) => r.sessionId === b)).toBe(false);   // a row logged on chat b never arrives
    // without only, the app's stream gets both
    const all = streamOnly(w.srv, undefined);
    await until(() => all.replayed());
    expect(new Set(all.rows.map((r) => r.sessionId))).toEqual(new Set([a, b]));
    st.close();
    all.close();
  });

  it('sends the chats on screen first, and a row that comes during the replay once and in order', async () => {
    const w = await bootLoop([]);
    const a = await w.session();
    const b = await w.session();
    for (const id of [a, b]) for (let i = 0; i < 900; i++) w.store.appendLog(id, { type: 'note', data: { text: `${i} ${'x'.repeat(500)}` } });
    const st = streamOnly(w.srv, undefined, [b]);
    let n = 0;
    while (!st.replayed()) { await w.api('POST', `/api/sessions/${n++ % 2 ? a : b}/settings`, { body: { title: `name ${n}` } }); }
    expect(n).toBeGreaterThan(0);
    await w.api('POST', `/api/sessions/${a}/settings`, { body: { title: 'last' } });
    const seqs = (rows: LogRow[], id: string) => rows.filter((r) => r.sessionId === id).map((r) => r.seq);
    await until(() => st.rows.length === w.store.readLog(a).length + w.store.readLog(b).length);
    for (const id of [a, b]) expect(seqs(st.rows, id)).toEqual(seqs(w.store.readLog(id), id));
    expect(st.rows[0]!.sessionId).toBe(b);
    st.close();
  });
});

describe('the chat view', () => {
  it('carries open: the pending question with its id, kind, prompt and plain words', async () => {
    const w = await bootLoop([APPROVE]);
    const id = await w.session();
    expect((await w.say(id, 'edit it')).status).toBe(200);
    const q = await askedQuestion(w.store, id, 'tool');
    const state = (await w.api('GET', '/api/state')).json as { sessions: Array<{ id: string; open: unknown[] }> };
    expect(state.sessions.find((s) => s.id === id)!.open).toEqual([{ id: q.id, kind: 'tool', prompt: q.prompt, ...(q.plain !== undefined ? { plain: q.plain } : {}) }]);
    expect((await w.answer(id, q.id, 'y')).status).toBe(200);
    await w.settled(id, 1);
    const after = (await w.api('GET', '/api/state')).json as { sessions: Array<{ id: string; open: unknown[] }> };
    expect(after.sessions.find((s) => s.id === id)!.open).toEqual([]);
  });
});

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function repoWith(files: Record<string, string>) {
  const repo = path.join(tmp(), 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), text);
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'init');
  return repo;
}
const SPEC = { tasks: [{ name: 'A', prompt: 'x', files: [] }] };

describe('the parallel preview with a spec', () => {
  it('names the check: the one found when nothing is saved, with no open chat in the folder', async () => {
    const w = await bootLoop([TURN]);
    const repo = repoWith({ 'go.mod': 'module x\n' });
    const r = await w.api('POST', '/api/parallel/preview', { body: { cwd: repo, spec: SPEC } });
    expect(r.status).toBe(200);
    expect(r.json.check).toBe('go test ./...');
  });

  it('the saved command wins over the found one, and a saved "no check" means none', async () => {
    const w = await bootLoop([TURN]);
    const repo = repoWith({ 'go.mod': 'module x\n' });
    expect((await w.api('POST', '/api/sessions', { body: { cwd: repo, engine: FAKE_PROVIDER } })).status).toBe(200);
    expect((await w.api('PUT', '/api/check', { body: { cwd: repo, command: 'node chk.mjs' } })).status).toBe(200);
    expect((await w.api('POST', '/api/parallel/preview', { body: { cwd: repo, spec: SPEC } })).json.check).toBe('node chk.mjs');
    expect((await w.api('PUT', '/api/check', { body: { cwd: repo } })).status).toBe(200);
    const none = await w.api('POST', '/api/parallel/preview', { body: { cwd: repo, spec: SPEC } });
    expect(none.status).toBe(200);
    expect('check' in none.json).toBe(false);
  });
});

describe('Settings > Safety', () => {
  it('GET has chatCapUsd 0 (no limit); PUT -1 is 400; 5 is 200 and read back', async () => {
    const w = await bootLoop([TURN]);
    expect((await w.api('GET', '/api/restore/settings')).json.chatCapUsd).toBe(0);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'chatCapUsd', value: -1 } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'chatCapUsd', value: 'a' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'chatCapUsd', value: 5 } })).status).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json.chatCapUsd).toBe(5);
  });

  it('the goal and fallback settings the app saves here are read and written', async () => {
    const w = await bootLoop([TURN]);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'goal.stall', value: 5 } })).status).toBe(200);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'goal.judgeModel', value: 'openai:x' } })).status).toBe(200);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'goal.rounds', value: -1 } })).status).toBe(400);
    const got = (await w.api('GET', '/api/restore/settings')).json;
    expect(got['goal.stall']).toBe(5);
    expect(got['goal.judgeModel']).toBe('openai:x');
    expect(got['goal.rounds']).toBe(0);
    expect(got['fallback.models']).toEqual([]);
  });
});
