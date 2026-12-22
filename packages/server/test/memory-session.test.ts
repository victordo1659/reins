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

function setup(script: TestTurn[] = [], o: { memory?: boolean; fake?: Partial<Omit<FakeMemory, 'factory' | 'calls'>> } = {}) {
  const store = openStore(':memory:');
  store.putSetting('memory.turnTokens', 2000);   // per-message recall is off by default (W49): these tests are about it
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
    store, makeEngine, dir, ...(withMemory ? { memory: { ...memory, release: () => { calls.push({ fn: 'release', open: closedNow() ? [] : [cwd] }); memory.release(); } } } : {}),
  });
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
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

describe('W58: memory that fails is said', () => {
  const notes = (x: ReturnType<typeof setup>) => x.data('note').map((d) => d.text as string).filter((t) => t.startsWith('Memory'));

  it('the pending note is said again when its words change, and a hostConfig that throws is said', async () => {
    const x = setup([{}], { fake: { hostConfig: { pending: 'Memory is still starting.' } } });
    x.s.message('hello');
    await x.s.idle();
    const ask = () => x.made[0]!.hostConfig!('reins');
    await ask();
    await ask();
    x.fake.throws.set('hostConfig', 'the store is locked');
    await ask();
    await ask();
    expect(notes(x)).toEqual(['Memory is still starting.', 'Memory failed. the store is locked']);
  });

  it('a call that fails because memory is down gives a red row and the words; any other error gives no row', async () => {
    const x = setup([{}], { fake: { hostConfig: { tools: [{ name: 'knowl_query', description: 'q', schema: { type: 'object' } }] } } });
    x.store.putSetting('autoApprove', true);
    x.s.message('hello');
    await x.s.idle();
    await x.made[0]!.hostConfig!('reins');
    const call = async () => { await x.made[0]!.onApprove({ tool: 'knowl_query', input: {}, agent: 'knowl_query' }); const r = await x.t.opens[0]!.onAgentTool!('knowl_query', {}); return typeof r === 'string' ? r : r.text; };
    x.fake.throws.set('callTool', 'no such item');
    expect(await call()).toBe('no such item');
    expect(x.rows('watch')).toEqual([]);
    const backend = x.fake.factory(undefined as never);
    const down = async () => { throw Object.assign(new Error('Memory stopped.'), { down: true }); };
    backend.callTool = down;
    expect(await call()).toBe('Memory failed. Memory stopped.');
    // W58 F1: one row while it is down, not one per call.
    expect(await call()).toBe('Memory failed. Memory stopped.');
    expect(x.data('watch').map((d) => d.words)).toEqual(['Memory failed. Memory stopped.']);
    // A call that works clears it: the next time it goes down is said again.
    backend.callTool = async () => 'ok';
    expect(await call()).toBe('ok');
    backend.callTool = down;
    await call();
    expect(x.rows('watch')).toHaveLength(2);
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

describe('W19: no automatic draft', () => {
  it('a run that ends with a passing command logs a receipt and no draft row', async () => {
    const x = setup([DONE]);
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), `${FRONT}## run \`node -e 0\`\n\n## phase one\n> One.\n`);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    await until(() => x.rows('receipt').length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(x.rows('draft')).toEqual([]);
  });

  it('a run that detaches logs no draft row either', async () => {
    const x = setup([{ reject: 'boom' }]);
    x.s.settings({ autoApprove: true });
    fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), ONE);
    expect(x.s.runFile(path.join(x.cwd, 'w.reins.md'))).toEqual({ ok: true });
    await x.s.idle();
    await new Promise((r) => setTimeout(r, 50));
    expect(x.rows('run_detached')).toHaveLength(1);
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