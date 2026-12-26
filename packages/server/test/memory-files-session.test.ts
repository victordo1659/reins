// W14 T5: the memory files through a session and a server: the tool's approval and call, the block at open, the move of old preferences, the backend's tools.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FakeEngine, type ScriptedTurn } from '@reins/core';
import { DENY_AGENT } from '../src/approve-fence.js';
import { NOT_APPROVED_WORDS } from '../src/agent-tools.js';
import { WORDS, projectPath, userPath } from '../src/memory-files.js';
import { createMemory, memoryHost } from '../src/memory.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';
import { cleanup, idleMachine, openQuestions, PROBE, request, rowsOf, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';
import { storeWith, type PrefRow } from './pref-seed.js';
import { usePack } from './pack-helper.js';

usePack();

vi.setConfig({ testTimeout: 60_000 });

const TOOL = 'mcp__reins__reins_memory';
const save = (...ops: unknown[]) => ({ type: 'agent_tool' as const, tool: TOOL, agent: 'reins_memory', input: { ops } });
const turn = (...events: ReturnType<typeof save>[]): ScriptedTurn => ({ text: 'REINS: done', events });
const BOTH = save({ op: 'add', target: 'user', text: 'Uses tabs.' }, { op: 'add', target: 'project', text: 'Tests run with npm test.' });

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await cleanup();
});

/** A server whose chats run the fake engine; `dir` is the Reins folder, `cwd` the chat folder. */
async function world(scripts: ScriptedTurn[][], o: { auto?: boolean; memory?: ReturnType<typeof fakeMemory>; prefs?: PrefRow[] } = {}) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const store = o.prefs ? storeWith(tmpDir(), o.prefs) : openStore(':memory:');
  closers.push(() => { try { store.close(); } catch { /* closed */ } });
  const engines: FakeEngine[] = [];
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const decisions: Array<{ agent: string | undefined; behavior: string }> = [];
  const results: string[] = [];
  const queue = [...scripts];
  const srv = await startServer({
    store, dir, probe: async () => PROBE, machine: idleMachine, ...(o.memory ? { memory: o.memory.factory } : {}),
    makeEngine: (a) => {
      made.push(a);
      const f = new FakeEngine(queue.shift() ?? []);
      engines.push(f);
      return {
        id: 'fake', probe: () => f.probe(),
        open: async (opts) => {
          const s = await f.open({ ...opts, onApprove: async (r) => { const d = await a.onApprove(r); decisions.push({ agent: r.agent, behavior: d.behavior }); return d; } });
          return { ...s, turn: async (t) => { const r = await s.turn(t); for (const e of r.events ?? []) if (e.type === 'tool_result') results.push(String(e.output)); return r; } };
        },
      };
    },
  });
  closers.push(() => srv.close());
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const chat = async () => {
    const id = (await api('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).json.id as string;
    if (o.auto) await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true });
    const say = async (text: string) => {
      const n = rowsOf(store, id, 'turn_ended').length;
      expect((await api('POST', `/api/sessions/${id}/message`, { text })).status).toBe(200);
      await until(() => rowsOf(store, id, 'turn_ended').length > n && rowsOf(store, id).at(-1)?.type === 'status', 30_000);
    };
    return { id, say, rows: (type?: string) => rowsOf(store, id, type) };
  };
  return { store, api, dir, cwd, engines, made, decisions, results, chat };
}

describe('reins_memory through a chat', () => {
  for (const auto of [false, true]) {
    it(`auto-approve ${auto ? 'on' : 'off'}: both files are written, one memory row, no question row`, async () => {
      const w = await world([[turn(BOTH)]], { auto });
      const c = await w.chat();
      await c.say('I use tabs; tests run with npm test.');
      expect(fs.readFileSync(userPath(w.dir), 'utf8')).toContain('- Uses tabs.');
      expect(fs.readFileSync(projectPath(w.cwd), 'utf8')).toContain('- Tests run with npm test.');
      expect(w.results[0]).toMatch(/^Saved 2 changes\. About you: .* This project: /);
      expect(c.rows('question')).toEqual([]);
      expect(openQuestions(c.rows())).toEqual([]);
      const mem = c.rows('memory').map((r) => r.data as { op?: string; by?: string; changes?: unknown[] });
      expect(mem).toHaveLength(1);
      expect(mem[0]).toMatchObject({ op: 'file', by: 'agent' });
      expect(mem[0]!.changes).toHaveLength(2);
    });
  }

  it('a second chat opens with the first chat\'s entry in its memory block', async () => {
    const w = await world([[turn(BOTH)], []], { auto: true });
    const a = await w.chat();
    await a.say('save');
    expect(w.engines[0]!.opens[0]!.memory).toBeUndefined();   // nothing was there at its open: the block is a snapshot
    const b = await w.chat();
    await b.say('hello');
    expect(w.engines[1]!.opens[0]!.memory).toContain('- Uses tabs.');
    expect(w.engines[1]!.opens[0]!.memory).toContain('- Tests run with npm test.');
  });

  it('a stray top-level field next to ops is refused and writes nothing', async () => {
    const w = await world([[{ text: 'REINS: done', events: [{ type: 'agent_tool', tool: TOOL, agent: 'reins_memory', input: { ops: [{ op: 'add', target: 'user', text: 'x' }], path: '/etc/x' } }] }]], { auto: true });
    await (await w.chat()).say('go');
    expect(w.results).toEqual([WORDS.shape]);
    expect(fs.existsSync(userPath(w.dir))).toBe(false);
  });

  it('a call made with no approve step first writes nothing', async () => {
    const w = await world([[{ text: 'REINS: done' }]], { auto: true });
    await (await w.chat()).say('hi');
    const call = w.engines[0]!.opens[0]!.onAgentTool!;
    expect(await call('reins_memory', { ops: [{ op: 'add', target: 'user', text: 'x' }] })).toBe(NOT_APPROVED_WORDS);
    expect(fs.existsSync(userPath(w.dir))).toBe(false);
  });

  it('GET /api/memory/files answers both sizes, the budgets and the hard cap', async () => {
    const w = await world([[turn(BOTH)]], { auto: true });
    await (await w.chat()).say('save');
    const r = await w.api('GET', `/api/memory/files?cwd=${encodeURIComponent(w.cwd)}`);
    expect(r.status).toBe(200);
    expect(r.json.user).toMatchObject({ path: userPath(w.dir), budget: 2000 });
    expect(r.json.user.tokens).toBeGreaterThan(0);
    expect(r.json.project).toMatchObject({ path: projectPath(w.cwd), budget: 3000 });
    expect(r.json.hardCap).toBe(false);
  });
});

describe('the move of old preferences', () => {
  it('writes the shown preferences once: a deleted file does not come back', async () => {
    const mem = fakeMemory();
    const w = await world([[], []], { memory: mem, prefs: [{ id: 'p_00000001', text: 'Use tabs.', at: 1 }, { id: 'p_00000002', text: 'No emoji.', at: 2 }, { id: 'p_00000003', text: 'Hidden one.', at: 3, hidden: true }] });
    const a = await w.chat();
    await a.say('hi');
    const text = fs.readFileSync(projectPath(w.cwd), 'utf8');
    expect(text).toMatch(/Moved from Reins preferences on \d{4}-\d\d-\d\d\./);
    expect(text.indexOf('- Use tabs.')).toBeGreaterThan(-1);
    expect(text.indexOf('- Use tabs.')).toBeLessThan(text.indexOf('- No emoji.'));
    expect(text).not.toContain('Hidden one.');
    expect(a.rows('note').some((r) => (r.data as { text?: string }).text === 'Moved 2 preferences of this project into .reins/MEMORY.md; edit .reins/MEMORY.md to clean them.')).toBe(true);
    expect(w.engines[0]!.opens[0]!.memory).toContain('- Use tabs.');
    fs.rmSync(projectPath(w.cwd));
    const b = await w.chat();
    await b.say('again');
    expect(fs.existsSync(projectPath(w.cwd))).toBe(false);
  });
});

// The session alone, with a recording stand-in for the files and a fake backend.
const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';
const SUB = `${FRONT}## subagent a\nmodel: m1\nusd: 0.50\n> A.\n\n## phase use\n> Use it.\n`;
const ONE = `${FRONT}## phase one\n> One.\n`;
const HC = { tools: [{ name: 'fake_store', description: 'Saves a note.', schema: { type: 'object' } }] };
const KEPT = { tool: 'fake_store', input: { text: 'x' }, agent: 'fake_store' };
const MINE = { tool: TOOL, input: { ops: [] }, agent: 'reins_memory' };

function sess(o: { script?: Parameters<typeof testEngine>[0]; fenced?: boolean } = {}) {
  const store = openStore(':memory:');
  closers.push(() => store.close());
  const t = testEngine(o.script ?? [{}, {}]);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const dir = tmpDir();
  const cwd = tmpDir();
  const fake = fakeMemory({ hostConfig: HC });
  const calls = { block: 0, move: 0, apply: [] as unknown[], hostOverrides: [] as unknown[] };
  // memory-fake.ts records only host and scope, so the override a session passes is caught here.
  const factory: typeof fake.factory = (...a) => {
    const b = fake.factory(...a);
    const h = b.hostConfig!.bind(b);
    return { ...b, hostConfig: (host, scope, o) => { calls.hostOverrides.push(o); return h(host, scope, o); } };
  };
  const deps: SessionDeps = {
    store, dir, makeEngine: (e) => { made.push(e); return t.makeEngine(e); },
    memory: createMemory({ store, found: { id: 'fake-memory', factory }, host: memoryHost({ home: dir, helperEnv: () => ({}) }), openCwds: () => [cwd] }),
    memoryFiles: {
      block: () => { calls.block++; return { text: '## Memory\nstub', skipped: ['Reins did not load x: it is over 1 MB.'] }; },
      move: async () => { calls.move++; return undefined; },
      apply: async (_c, ops) => { calls.apply.push(ops); return { answer: 'Saved 1 change.', changes: [] }; },
    },
    ...(o.fenced ? { parallel: { fenced: () => true, capWords: () => undefined, approve: () => 'fence' as const } } : {}),
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type);
  const question = () => rows('question').length;
  return { s, t, made, fake, calls, rows, question, cwd };
}

describe('the session around the files', () => {
  it('block() is read once per engine, not per turn; a skipped file logs its note row', async () => {
    const x = sess();
    x.s.message('one');
    await x.s.idle();
    x.s.message('two');
    await x.s.idle();
    expect(x.calls.block).toBe(1);
    expect(x.calls.move).toBe(1);
    expect(x.t.opens[0]!.memory).toBe('## Memory\nstub');
    expect(x.rows('note').some((r) => (r.data as { text?: string }).text === 'Reins did not load x: it is over 1 MB.')).toBe(true);
  });

  it('a parallel task gets the block, no move, and its reins_memory call is denied', async () => {
    const x = sess({ fenced: true });
    x.s.message('go');
    await x.s.idle();
    expect(x.t.opens[0]!.memory).toBe('## Memory\nstub');
    expect(x.calls.move).toBe(0);
    expect(x.t.opens[0]!.onAgentTool).toBeUndefined();
    const d = await x.made[0]!.onApprove(MINE);
    expect(d).toEqual({ behavior: 'deny', message: DENY_AGENT.slice(2) });
    expect(x.calls.apply).toEqual([]);
  });

  it('a subagent gets no memory block and no reins_memory, and the backend\'s own tools with no question (W66)', async () => {
    const x = sess({ script: [{}, {}, {}] });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), SUB);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await until(() => x.rows('question').length > 0, 10_000);
    x.s.answer((x.rows('question')[0]!.data as { id: string }).id, 'y');
    await until(() => x.made.length >= 2 && x.t.opens.length >= 2, 15_000);
    // the subagent's engine is made and opened first, the playbook's own chat engine second
    const sub = x.t.opens[0]!;
    expect(sub.memory).toBeUndefined();
    expect(sub.agentTools).toBeUndefined();
    expect(x.t.opens[1]!.memory).toBe('## Memory\nstub');
    expect(x.made).toHaveLength(2);
    for (const m of x.made) expect((await m.hostConfig!('reins'))?.tools?.map((t) => t.name)).toEqual(['fake_store']);
    expect(x.calls.hostOverrides).toEqual([undefined, undefined]);   // both keep the backend's own setting
    const asked = x.question();
    expect(await x.made[0]!.onApprove(KEPT)).toEqual({ behavior: 'allow' });
    expect(x.question()).toBe(asked);
    expect(await sub.onAgentTool!('fake_store', { text: 'x' })).not.toMatch(/not approved/i);
    expect(await sub.onAgentTool!('reins_memory', { ops: [] })).toMatch(/approve/i);
    expect(x.calls.apply).toEqual([]);
    await x.s.close();
  });

  it('a call during a playbook run works (the busy refusal is for the three W13 tools)', async () => {
    const x = sess({ script: [{ tools: [{ tool: 'Read', hold: true }] }, {}] });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await until(() => x.rows('question').length > 0, 10_000);
    x.s.answer((x.rows('question')[0]!.data as { id: string }).id, 'y');
    await until(() => x.t.opens.length >= 1, 15_000);
    await until(() => x.s.status() === 'running', 10_000);
    expect((await x.made[0]!.onApprove(MINE)).behavior).toBe('allow');
    expect(await x.t.opens[0]!.onAgentTool!('reins_memory', { ops: [] })).toBe('Saved 1 change.');
    x.t.release();
    await x.s.idle();
    await x.s.close();
  });

  it('the backend\'s own tools ask nothing in a chat; another tool is still asked; a fenced chat denies', async () => {
    const x = sess({ script: [{ tools: [{ tool: 'Read', hold: true }] }] });
    x.s.message('hi');
    await until(() => x.t.opens.length === 1 && x.s.status() === 'running', 10_000);
    await x.made[0]!.hostConfig!('reins');
    expect((await x.made[0]!.onApprove(KEPT)).behavior).toBe('allow');
    expect(x.question()).toBe(0);
    void x.made[0]!.onApprove({ tool: 'other_tool', input: {} });   // a tool the config did not give is asked
    await until(() => x.question() === 1, 10_000);
    x.t.release();
    await x.s.idle();
    const f = sess({ fenced: true, script: [{ tools: [{ tool: 'Read', hold: true }] }] });
    f.s.message('hi');
    await until(() => f.t.opens.length === 1 && f.s.status() === 'running', 10_000);
    await f.made[0]!.hostConfig!('reins');
    expect((await f.made[0]!.onApprove(KEPT)).behavior).toBe('deny');
    f.t.release();
    await f.s.idle();
  });
});
