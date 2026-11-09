// W3 B2b: the session's memory seams: the injected block, Stop during the memory wait, Stop then Resume, agent writes, the run's note and receipt, release, hostConfig.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Question } from '../src/drive.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { createMemory, memoryHost } from '../src/memory.js';
import { openStore, type LogRow } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { fakeMemory, type FakeMemory } from './memory-fake.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-memsess-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

const NOTE = { id: 'n_9', kind: 'alpha', title: 'Earlier note', text: 'It was decided.', own: true };

function setup(script: TestTurn[] = [], o: { memory?: boolean; fake?: Partial<Omit<FakeMemory, 'factory' | 'calls'>>; drafts?: SessionDeps['drafts'] } = {}) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const fake = fakeMemory(o.fake);
  const cwd = tmp();
  const dir = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const makeEngine: MakeEngine = (e) => { made.push(e); return t.makeEngine(e); };
  const closedNow = () => (store.readLog('s1').filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status === 'closed';
  const calls: Array<{ fn: string; open: string[] }> = [];
  const memory = createMemory({ store, found: { id: 'fake-memory', factory: fake.factory }, host: memoryHost({ home: dir, helperEnv: () => ({}) }), openCwds: () => (closedNow() ? [] : [cwd]) });
  const deps = (withMemory: boolean): SessionDeps => ({
    store, makeEngine, folderTrust: t.folderTrust, dir, ...(withMemory ? { memory: { ...memory, release: () => { calls.push({ fn: 'release', open: closedNow() ? [] : [cwd] }); memory.release(); } } } : {}),
    ...(o.drafts ? { drafts: o.drafts } : {}),
  });
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  const s = openSession(deps(o.memory !== false), row, true);
  const reopen = () => openSession(deps(true), store.getSession('s1')!);
  const log = () => store.readLog('s1');
  const rows = (type: string) => log().filter((r) => r.type === type);
  const data = (type: string) => rows(type).map((r) => r.data as any);
  const memRows = () => data('memory');
  const open = (kind: Question['kind']) => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as Question)
      .filter((q) => q.kind === kind && !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as any).questionId === q.id));
  };
  const question = async (kind: Question['kind']) => { await until(() => open(kind).length > 0); return open(kind)[0]!; };
  /** Starts a workflow and answers its playbook trust question, as a person would. */
  const run = async (text: string) => {
    const file = path.join(cwd, 'w.reins.md');
    fs.writeFileSync(file, text);
    expect(s.runFile(file)).toEqual({ ok: true });
    s.answer((await question('trust')).id, 'y');
  };
  return { store, t, s, reopen, fake, cwd, made, calls, log, rows, data, memRows, open, question, run };
}

const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';
const TWO = `${FRONT}## phase one\n> One.\n\n## phase two\n> Two.\n`;
const SUB = `${FRONT}## subagent a\nmodel: m1\nusd: 0.50\n> A.\n\n## phase use\n> Use it.\n`;
const ONE = `${FRONT}## phase one\n> One.\n`;
const DONE = { text: 'REINS: done' };

/** A recording `deps.drafts`: `noteOn` is mutable, `fromRun` and `proposeNote` log one draft row through the `log` they are given. */
function fakeDrafts() {
  const sent: Array<Parameters<NonNullable<SessionDeps['drafts']>['proposeNote']>[0]> = [];
  const from: Array<Parameters<NonNullable<SessionDeps['drafts']>['fromRun']>[0]> = [];
  const f = {
    on: true, sent, from,
    noteOn: () => f.on,
    fromRun: async (o: (typeof from)[number]) => { from.push(o); o.log?.('draft', { id: 'd_00000001', what: 'workflow', title: 'w', by: 'auto' }); return undefined; },
    proposeNote: async (o: (typeof sent)[number]) => { sent.push(o); o.log('draft', { id: 'd_00000002', what: 'note', title: o.title, by: 'agent' }); return { words: 'Proposed.' }; },
  };
  return f;
}

describe('the injected block', () => {
  it('a first message carries Standing, a second one does not (fresh once per conversation)', async () => {
    const x = setup([{}, {}], { fake: { items: [NOTE] } });
    x.s.message('hello');
    await x.s.idle();
    x.s.message('again');
    await x.s.idle();
    expect(x.t.turns[0]!.startsWith('<memory from="Reins"')).toBe(true);
    expect(x.t.turns[0]!.endsWith('hello')).toBe(true);
    expect(x.t.turns[0]).toContain('Standing:');
    expect(x.t.turns[1]).toBe('again'); // the note was shown already: no block, and no Standing
    expect(x.t.turns[1]).not.toContain('Standing:');
  });

  it('a resumed conversation is not fresh (B8); a brand-new session is', async () => {
    const x = setup([{}, {}], { fake: { items: [NOTE] } });
    x.store.updateSession('s1', { engineSessionId: 'e1' });
    const r = x.reopen();
    r.message('hello');
    await r.idle();
    expect(x.t.turns[0]).toContain('<memory from="Reins"');
    expect(x.t.turns[0]).not.toContain('Standing:');
    const y = setup([{}], { fake: { items: [NOTE] } });
    y.s.message('hello');
    await y.s.idle();
    expect(y.t.turns[0]).toContain('Standing:');
  });
});

describe('Stop during the memory wait (P3)', () => {
  it('plain chat: nothing is sent, no turn_ended row, the session goes idle', async () => {
    const x = setup([{}], { fake: { hang: new Set(['recall']), items: [NOTE] } });
    x.s.message('hello');
    await until(() => x.fake.calls.some((c) => c.fn === 'recall'));
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    await x.s.idle();
    expect(x.t.turns).toEqual([]);
    expect(x.rows('turn_ended')).toEqual([]);
    expect(x.s.status()).toBe('idle');
  });

  it('a subagent turn under a held recall plus a stop rejects with the stopped words', async () => {
    const x = setup([{}, {}, {}], { fake: { hang: new Set(['recall']), items: [NOTE] } });
    await x.run(SUB);
    await until(() => x.fake.calls.some((c) => c.fn === 'recall'));
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    await until(() => JSON.stringify(x.log()).includes('The session was stopped before the reply was sent.'));
    expect(x.t.turns).toEqual([]);
  });

  it('Stop then Resume (B9): the run pauses, and the next turn IS sent with memory and the run ends', async () => {
    const x = setup([DONE, DONE], { fake: { hang: new Set(['recall']), items: [NOTE] } });
    await x.run(TWO);
    await until(() => x.fake.calls.some((c) => c.fn === 'recall'));
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    const q = await x.question('resume');
    expect(x.t.turns).toEqual([]);
    x.fake.hang.delete('recall');
    x.s.answer(q.id, 'resume');
    await x.s.idle();
    expect(x.t.turns.length).toBeGreaterThan(0);
    expect(x.t.turns[0]!.startsWith('<memory from="Reins"')).toBe(true);
    expect(x.rows('run_finished')).toHaveLength(1);
  });
});

describe('agent writes', () => {
  it('a fake_write tool call from the main engine and from a subagent logs a store row by the agent', async () => {
    const w = { tools: [{ tool: 'fake_write', input: {} }], text: 'REINS: done' };
    const x = setup([w, w, w], { fake: { items: [] } });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), SUB);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    const agent = x.memRows().filter((d) => d.op === 'store' && d.by === 'agent');
    expect(agent.length).toBeGreaterThanOrEqual(2);
    expect(agent.every((d) => d.tool === 'fake_write')).toBe(true);
    expect(agent.some((d) => d.step === undefined)).toBe(true);
    expect(agent.some((d) => typeof d.step === 'string')).toBe(true);
    const p = setup([{ tools: [{ tool: 'other_tool', input: {} }] }]);
    p.s.message('hi');
    await p.s.idle();
    expect(p.memRows().filter((d) => d.by === 'agent')).toEqual([]);
  });
});

describe('the run', () => {
  const finished = (x: ReturnType<typeof setup>) => until(() => x.memRows().some((d) => d.op === 'store' && d.by === 'reins'));

  it('a run that ends with run_finished writes once, and its receipt counts the recalls', async () => {
    const x = setup([DONE], { fake: { items: [NOTE] } });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    expect(x.rows('run_finished')).toHaveLength(1);
    await finished(x);
    expect(x.fake.writes).toHaveLength(1);
    expect((x.rows('receipt')[0]!.data as { counts?: Record<string, number> }).counts).toMatchObject({ 'Memory recalls': 1 });
    expect(x.rows('memory').find((r: LogRow) => (r.data as { op?: string }).op === 'store')!.runId).toBeDefined();
  });

  it('a stopped run writes nothing', async () => {
    const x = setup([{ hold: true }], { fake: { items: [NOTE] } });
    await x.run(ONE);
    await until(() => x.t.turns.length === 1);
    x.s.card('', 'stop');
    const q = await x.question('resume');
    x.s.answer(q.id, 'stop');
    await x.s.idle();
    await new Promise((r) => setTimeout(r, 50));
    expect(x.fake.writes).toEqual([]);
    expect(x.memRows().filter((d) => d.op === 'store')).toEqual([]);
  });

  it('a run whose last turn lands while the session is closing writes nothing (the stopping guard, not the missing run_finished)', async () => {
    const x = setup([DONE], { fake: { items: [NOTE] } });
    x.s.settings({ autoApprove: true });
    // the close lands between the run's receipt and the note: run_finished is logged, and the session is stopping
    const append = x.store.appendLog.bind(x.store);
    let closing: Promise<void> | undefined;
    x.store.appendLog = ((id, row) => { const r = append(id, row); if (row.type === 'receipt' && !closing) closing = x.s.close(); return r; }) as typeof x.store.appendLog;
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await until(() => closing !== undefined);
    await closing;
    await new Promise((r) => setTimeout(r, 50));
    expect(x.rows('run_finished')).toHaveLength(1);   // the run did finish: only the guard keeps its note out
    expect(x.fake.writes).toEqual([]);
    expect(x.memRows().filter((d) => d.op === 'store')).toEqual([]);
  });

  it('a run with no memory rows has no counts key added', async () => {
    const x = setup([DONE], { fake: { items: [], packText: '' } });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    expect('counts' in (x.rows('receipt')[0]!.data as object)).toBe(false);
  });
});

describe('release and hostConfig', () => {
  it('closing the session calls stopUnused once, after its status is closed', async () => {
    const x = setup([{}]);
    x.s.message('hi');
    await x.s.idle();
    await x.s.close();
    const stops = x.fake.calls.filter((c) => c.fn === 'stopUnused');
    expect(stops).toHaveLength(1);
    expect(stops[0]!.args[0]).toEqual([]);
    expect(x.calls).toEqual([{ fn: 'release', open: [] }]);
  });

  it('without deps.memory no hostConfig is passed; with it the engine gets one that reaches the backend', async () => {
    const off = setup([{}], { memory: false });
    off.s.message('hi');
    await off.s.idle();
    expect(off.made.length).toBeGreaterThan(0);
    expect(off.made.every((e) => !('hostConfig' in e))).toBe(true);
    const on = setup([{}], { fake: { hostConfig: { env: { A: 'b' } } as never } });
    on.s.message('hi');
    await on.s.idle();
    const hc = on.made[0]!.hostConfig;
    expect(hc).toBeTypeOf('function');
    await expect(hc!('some-host')).resolves.toEqual({ env: { A: 'b' } });
    expect(on.fake.calls.find((c) => c.fn === 'hostConfig')!.args).toEqual(['some-host', { cwd: on.cwd }]);
  });
});

describe('W4: propose and the automatic draft (C1)', () => {
  it('with deps.drafts the main engine gets propose: on() follows noteOn, send reaches proposeNote, its log writes a draft row; without deps.drafts there is no propose key', async () => {
    const d = fakeDrafts();
    const x = setup([{}], { drafts: d });
    x.s.message('hi');
    await x.s.idle();
    const e = x.made[0]!;
    expect(e.propose).toBeDefined();
    expect(e.propose!.on()).toBe(true);
    d.on = false;
    expect(e.propose!.on()).toBe(false);
    d.on = true;
    expect(e.propose!.on()).toBe(true);
    await expect(e.propose!.send({ title: 't', text: 'x' })).resolves.toEqual({ words: 'Proposed.' });
    expect(d.sent).toHaveLength(1);
    expect(d.sent[0]).toMatchObject({ sessionId: 's1', cwd: x.cwd, title: 't', text: 'x' });
    expect('agent' in d.sent[0]!).toBe(false);
    expect(x.data('draft')).toEqual([{ id: 'd_00000002', what: 'note', title: 't', by: 'agent' }]);
    const off = setup([{}]);
    off.s.message('hi');
    await off.s.idle();
    expect(off.made.length).toBeGreaterThan(0);
    expect(off.made.every((m) => !('propose' in m))).toBe(true);
  });

  it('a subagent engine also gets propose, and its send passes the announced agent (the main engine, outside a run, none)', async () => {
    const d = fakeDrafts();
    const x = setup([DONE, DONE, DONE], { drafts: d });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), SUB);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    const sub = x.made.find((m) => m.model === 'm1')!;
    const main = x.made.find((m) => m.model === undefined)!;
    expect(sub.propose).toBeDefined();
    expect(main.propose).toBeDefined();
    const agent = (x.data('agent_started').find((a: { step?: string }) => typeof a.step === 'string') as { agent: string }).agent;
    expect(agent).toBe('m1-1');
    await sub.propose!.send({ title: 'a', text: 'b' });
    await main.propose!.send({ title: 'c', text: 'd' });
    expect(d.sent).toHaveLength(2);
    expect(d.sent[0]).toMatchObject({ agent, title: 'a', text: 'b' });
    expect('agent' in d.sent[1]!).toBe(false);
  });

  it('a run that ends calls fromRun once with the auto request, after its receipt row; the draft row carries the run id', async () => {
    const d = fakeDrafts();
    const x = setup([DONE], { drafts: d });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    await until(() => x.rows('draft').length === 1);
    const rid = x.rows('receipt')[0]!.runId!;
    expect(rid).toBeDefined();
    expect(d.from).toHaveLength(1);
    expect(d.from[0]).toMatchObject({ sessionId: 's1', cwd: x.cwd, runId: rid, by: 'auto' });
    const types = x.log().map((r) => r.type);
    expect(types.indexOf('draft')).toBeGreaterThan(types.indexOf('receipt'));
    expect(x.rows('draft')[0]!.runId).toBe(rid);
  });

  it('a run that detaches does not call fromRun; no deps.drafts calls nothing (the ended run above is the present case)', async () => {
    const d = fakeDrafts();
    const x = setup([{ reject: 'boom' }], { drafts: d });
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    await new Promise((r) => setTimeout(r, 50));
    expect(x.rows('run_detached')).toHaveLength(1);
    expect(d.from).toEqual([]);
    expect(x.rows('draft')).toEqual([]);
  });
});
describe('N5 messages Reins wrote', () => {
  it('a message sent with by reins carries it in the row, plain and tagged; one from the user does not', async () => {
    const x = setup([{}, {}]);
    x.s.message('Fix the failing step', [], 'reins');
    await x.s.idle();
    x.s.message('thanks');
    await x.s.idle();
    expect(x.data('message').map((m) => [m.text, m.by])).toEqual([['Fix the failing step', 'reins'], ['thanks', undefined]]);
    const y = setup([{}]);
    expect(y.s.message('Plan it', [{ tag: 'read-only' }], 'reins')).toEqual({ ok: true });
    expect(y.data('message')).toMatchObject([{ text: 'Plan it', by: 'reins' }]);
  });
});