// W5 C1: where a job takes restore points, the check after it, templates, choose, plain words on tool rows.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Question } from '../src/drive.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { Redactor, KEY_IN_WORKFLOW } from '../src/secrets.js';
import { buildTagged } from '../src/tags.js';
import { toolWords } from '../src/tool-words.js';
import type { CheckResult, PointFile, ProjectCheck, RestoreService, Snap } from '../src/safety-types.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-pts-')); tmps.push(d); return d; };
afterEach(() => { vi.useRealTimers(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

const KEY = 'sk-test-ABCDEFGH12345678';
const FILE: PointFile = { path: 'a.txt', add: 1, del: 0, was: 'added' };
const PASSED: CheckResult = { command: 'npm test', exitCode: 0, passed: true, ms: 1, tail: '' };
const WORDS = 'The parallel run "r" has spent $5.00 of its $5.00 cap, so no new model call starts. Raise the cap in the rail, then Resume.';

function rig(o: { script?: TestTurn[]; safety?: boolean; fenced?: boolean; redact?: boolean; words?: boolean; capWords?: string } = {}) {
  const store = openStore(':memory:');
  // A plain message that only reads takes no after-point (W27), so each turn here runs a Write: these tests are about the points of a job that changed the folder.
  const t = testEngine([...(o.script ?? []), ...Array.from({ length: 12 }, (): TestTurn => ({}))].map((x) => (x.tools ? x : { ...x, tools: [{ tool: 'Write' }] })));
  const dir = tmp();
  const cwd = tmp();
  const st = {
    takes: [] as string[], repins: 0, order: [] as string[], runs: [] as string[], begins: 0, ends: 0,
    delay: 0,
    snap: (name: string): Snap | { why: string } => ({ commit: `c-${name}`, tree: `t-${name}`, files: 1, at: 1000 }),
    files: [FILE] as PointFile[],
    check: undefined as ProjectCheck | undefined,
    afterJob: true, on: true,
    moved: undefined as string | undefined,
    overlap: false,
    run: (_c: string, _o: { cwd: string; signal: AbortSignal }): Promise<CheckResult> => Promise.resolve(PASSED),
    capWords: o.capWords as string | undefined,
  };
  const restore = {
    take: async (_cwd: string, name: string) => {
      st.takes.push(name);
      if (st.delay) await new Promise((r) => setTimeout(r, st.delay));
      return st.snap(name);
    },
    changed: async () => ({ files: st.files }),
    begin: () => { st.begins++; return () => { st.ends++; return { overlap: st.overlap }; }; },
  } as unknown as RestoreService;
  const redactor = o.redact ? new Redactor({ home: tmp(), env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] }) : undefined;
  const deps: SessionDeps = {
    store, makeEngine: t.makeEngine, dir,
    ...(redactor ? { redactor } : {}),
    parallel: { fenced: () => o.fenced ?? false, capWords: () => st.capWords },
    ...(o.safety === false ? {} : {
      safety: {
        restore,
        check: () => st.check,
        pinsMoved: () => st.moved,
        repin: () => { st.repins++; st.order.push('repin'); },
        runCheck: (c, x) => { st.runs.push(c); st.order.push('run'); return st.run(c, x); },
        afterJob: () => st.afterJob,
        on: () => st.on,
      },
    }),
    ...(o.words ? { toolWords: (p: string, tool: string) => ({ text: `${p}/${tool}`, more: 0 }) } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  const s = openSession(deps, row, true);
  const log = () => store.readLog('s1');
  const rows = (type: string) => log().filter((r) => r.type === type);
  const data = (type: string) => rows(type).map((r) => r.data as any);
  const open = (): Question[] => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as Question)
      .filter((q) => !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as any).questionId === q.id));
  };
  const question = async (kind: Question['kind']) => { await until(() => open().some((q) => q.kind === kind)); return open().find((q) => q.kind === kind)!; };
  return { store, t, s, st, dir, cwd, log, rows, data, open, question, types: () => log().map((r) => r.type), redactor };
}
type Rig = ReturnType<typeof rig>;

const TEXT = (extra = '') => buildTagged('hello', []).ok ? (buildTagged('hello', []) as { text: string }).text + extra : '';
const tpl = (o: Partial<{ id: string; label: string; text: string; bundled: boolean }> = {}) => ({ id: 'template-x', label: 'Fix things', text: TEXT(), bundled: true, ...o });

describe('each entry takes one point (1)', () => {
  const once = async (x: Rig, go: () => void, trust = false) => {
    const before = x.st.takes.length;
    const points = x.rows('point').length;
    go();
    if (trust) x.s.answer((await x.question('trust')).id, 'y');
    await x.s.idle();
    expect(x.st.takes.slice(before)).toHaveLength(2);
    expect(x.st.takes[before]).toMatch(/^r_[0-9a-f]{8}-before$/);
    expect(x.st.takes[before + 1]).toMatch(/^r_[0-9a-f]{8}-after$/);
    expect(x.rows('point')).toHaveLength(points + 1);
    expect(x.rows('point').at(-1)!.data).toMatchObject({ files: [FILE], before: expect.stringMatching(/^c-r_/), after: expect.stringMatching(/^c-r_/) });
  };

  it('a plain message, a tagged message, a playbook, a compress and a template', async () => {
    const x = rig({ script: [{}, {}, {}, {}, {}, {}] });
    await once(x, () => x.s.message('plain'));
    await once(x, () => x.s.message('tagged', [{ tag: 'read-only' }]));
    const file = path.join(x.cwd, 'w.reins.md');
    fs.writeFileSync(file, TEXT());
    await once(x, () => expect(x.s.runFile(file)).toEqual({ ok: true }), true);
    await once(x, () => expect(x.s.compress()).toEqual({ ok: true }));
    await once(x, () => expect(x.s.template(tpl(), 'do it')).toEqual({ ok: true }));
  });

  it('a resume', async () => {
    const x = rig({ script: [{ text: 'REINS: done' }], capWords: WORDS });
    x.s.message('go', [{ tag: 'read-only' }]);
    await x.s.idle();
    const runId = x.rows('run_started')[0]!.runId!;
    expect(x.rows('run_detached')).toHaveLength(1);
    x.st.capWords = undefined;
    await once(x, () => expect(x.s.resume(runId)).toEqual({ ok: true }));
  });
});

describe('checkNow (2)', () => {
  it('takes no point, logs check_started then check_ran, and re-pins once before the run', async () => {
    const x = rig();
    x.s.message('go');
    await x.s.idle();
    const pid = (x.rows('point')[0]!.data as { id: string }).id;
    x.st.check = { command: 'npm test', at: 1 };
    x.st.takes.length = 0;
    x.st.order.length = 0;
    expect(x.s.checkNow(pid)).toEqual({ ok: true });
    await x.s.idle();
    expect(x.st.takes).toEqual([]);
    expect(x.st.repins).toBe(1);
    expect(x.st.order).toEqual(['repin', 'run']);
    const types = x.types();
    expect(types.indexOf('check_started')).toBeGreaterThan(types.indexOf('point'));
    expect(types.indexOf('check_ran')).toBeGreaterThan(types.indexOf('check_started'));
    expect(x.data('check_started')).toEqual([{ command: 'npm test' }]);
    expect(x.data('check_ran')).toEqual([{ id: pid, check: PASSED }]);
    expect(x.rows('point')).toHaveLength(1);
  });

  it('answers for a point that is not this chat\'s, a project with no check, and a busy chat', async () => {
    const x = rig({ script: [{ hold: true }] });
    expect(x.s.checkNow('r_00000000')).toMatchObject({ ok: false, code: 404 });
    x.s.message('go');
    await until(() => x.s.status() === 'running' && x.t.turns.length === 1);
    expect(x.s.checkNow('r_00000000')).toMatchObject({ ok: false, code: 404 });
    x.t.release();
    await x.s.idle();
    const pid = (x.rows('point')[0]!.data as { id: string }).id;
    expect(x.s.checkNow(pid)).toEqual({ ok: false, code: 400, error: 'No check is set for this project.' });
    x.st.check = { command: 'npm test', at: 1 };
    x.st.run = () => new Promise(() => undefined);
    expect(x.s.checkNow(pid)).toEqual({ ok: true });
    expect(x.s.checkNow(pid)).toMatchObject({ ok: false, code: 409 });
  });
});

describe('what a job logs (3, 4, 4b, 11)', () => {
  it('tells of files too large to copy once in a chat, beside the words of a partial point', async () => {
    const x = rig();
    const big = '3 files over 20 MB are not in this restore point.';
    x.st.snap = (name) => ({ commit: `c-${name}`, tree: 't', files: 1, at: 1000, partial: 'Some could not be read.', large: big });
    for (const m of ['one', 'two']) { x.s.message(m); await x.s.idle(); }
    expect(x.data('point').map((p) => p.why)).toEqual([`Some could not be read. ${big}`, 'Some could not be read.']);
  });

  it('no change, no point row', async () => {
    const x = rig();
    x.st.files = [];
    x.s.message('go');
    await x.s.idle();
    expect(x.st.takes).toHaveLength(2);
    expect(x.rows('point')).toEqual([]);
  });

  it('a take that fails is one row per distinct words, with no before', async () => {
    const x = rig({ script: [{}, {}, {}] });
    let why = 'w1';
    x.st.snap = () => ({ why });
    x.s.message('one');
    await x.s.idle();
    x.s.message('two');
    await x.s.idle();
    expect(x.data('point')).toHaveLength(1);
    expect(x.data('point')[0]).toMatchObject({ files: [], why: 'w1' });
    expect(x.data('point')[0]).not.toHaveProperty('before');
    why = 'w2';
    x.s.message('three');
    await x.s.idle();
    expect(x.data('point').map((p) => p.why)).toEqual(['w1', 'w2']);
    expect(x.st.ends).toBe(3);
  });

  it('a partial snapshot keeps before and says why; a whole one says nothing', async () => {
    const x = rig({ script: [{}, {}] });
    x.st.snap = (name) => ({ commit: `c-${name}`, tree: 't', files: 1, at: 1, ...(name.endsWith('-before') ? { partial: 'p' } : {}) });
    x.s.message('one');
    await x.s.idle();
    expect(x.data('point')[0]).toMatchObject({ before: expect.any(String), why: 'p' });
    x.st.snap = (name) => ({ commit: `c-${name}`, tree: 't', files: 1, at: 1 });
    x.s.message('two');
    await x.s.idle();
    expect(x.data('point')[1]).toMatchObject({ before: expect.any(String) });
    expect(x.data('point')[1]).not.toHaveProperty('why');
  });

  it('an after that fails still logs the point, with the words', async () => {
    const x = rig();
    x.st.snap = (name) => (name.endsWith('-after') ? { why: 'no git' } : { commit: 'c', tree: 't', files: 1, at: 1 });
    x.s.message('go');
    await x.s.idle();
    expect(x.data('point')[0]).toMatchObject({ before: 'c', why: 'Reins could not look at the folder after the job: no git' });
  });

  it('another chat in the folder marks the point shared (pair: none, no mark)', async () => {
    const x = rig({ script: [{}, {}] });
    x.st.overlap = true;
    x.s.message('one');
    await x.s.idle();
    expect(x.data('point')[0]!.shared).toBe(true);
    x.st.overlap = false;
    x.s.message('two');
    await x.s.idle();
    expect(x.data('point')[1]).not.toHaveProperty('shared');
  });

  it('the point row comes before the idle status', async () => {
    const x = rig();
    x.s.message('go');
    await x.s.idle();
    const types = x.types();
    expect(types.lastIndexOf('point')).toBeGreaterThan(-1);
    expect(types.lastIndexOf('point')).toBeLessThan(types.lastIndexOf('status'));
    expect(x.data('status').at(-1)).toEqual({ status: 'idle' });
  });

  it('a fenced chat takes none; a chat with the setting off takes none; no safety, none (pair: the plain chat takes two)', async () => {
    const f = rig({ fenced: true });
    f.s.message('go');
    await f.s.idle();
    expect(f.st.takes).toEqual([]);
    expect(f.rows('point')).toEqual([]);
    const off = rig();
    off.st.on = false;
    off.s.message('go');
    await off.s.idle();
    expect(off.st.takes).toEqual([]);
    const none = rig({ safety: false });
    none.s.message('go');
    await none.s.idle();
    expect(none.rows('point')).toEqual([]);
    const on = rig();
    on.s.message('go');
    await on.s.idle();
    expect(on.st.takes).toHaveLength(2);
  });
});

describe('the note while a point is taken (5)', () => {
  const NOTE = 'Taking a restore point of the folder first.';
  const notes = (x: Rig) => x.data('note').map((n) => n.text);
  const waits = (x: Rig) => x.data('note').map((n) => n.wait);
  it('appears when taking it lasts 1,001 ms', async () => {
    vi.useFakeTimers();
    const x = rig();
    x.st.delay = 1001;
    x.s.message('go', [{ tag: 'read-only' }]);   // a plain message says it only when its first tool batch waits (session-restore-bg); a run waits for the take as before
    await vi.advanceTimersByTimeAsync(1000);
    expect(notes(x)).toEqual([NOTE]);
    expect(waits(x)).toEqual([true]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(x.s.status()).toBe('idle');
  });
  it('does not appear when it lasts 999 ms', async () => {
    vi.useFakeTimers();
    const x = rig();
    x.st.delay = 999;
    x.s.message('go');
    await vi.advanceTimersByTimeAsync(3000);
    expect(notes(x)).toEqual([]);
    expect(x.s.status()).toBe('idle');
    expect(x.rows('point')).toHaveLength(1);
  });
});

describe('the check after a job (6, 7, 8, 9)', () => {
  it('runs once with a saved command and afterJob on; not with afterJob off, nor with no command', async () => {
    const a = rig();
    a.st.check = { command: 'npm test', at: 1 };
    a.s.message('go');
    await a.s.idle();
    expect(a.st.runs).toEqual(['npm test']);
    expect(a.data('point')[0]!.check).toEqual(PASSED);
    expect(a.data('check_started')).toEqual([{ command: 'npm test' }]);
    const b = rig();
    b.st.check = { command: 'npm test', at: 1 };
    b.st.afterJob = false;
    b.s.message('go');
    await b.s.idle();
    expect(b.st.runs).toEqual([]);
    const c = rig();
    c.s.message('go');
    await c.s.idle();
    expect(c.st.runs).toEqual([]);
    expect(c.data('point')[0]).not.toHaveProperty('check');
  });

  it('a moved pin says so and runs nothing', async () => {
    const x = rig();
    x.st.check = { command: 'npm test', at: 1 };
    x.st.moved = 'package.json scripts.test changed during the job.';
    x.s.message('go');
    await x.s.idle();
    expect(x.st.runs).toEqual([]);
    expect(x.data('point')[0]!.check).toEqual({ command: 'npm test', exitCode: -1, passed: false, ms: 0, tail: '', skipped: 'package.json scripts.test changed during the job.', moved: true });
  });

  it('a Stop during the job: the check does not start', async () => {
    const x = rig({ script: [{ hold: true }] });
    x.st.check = { command: 'npm test', at: 1 };
    x.s.message('go');
    await until(() => x.t.turns.length === 1);
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    await x.s.idle();
    expect(x.st.runs).toEqual([]);
    expect(x.rows('point')).toHaveLength(1);
  });

  it('a Stop while the check runs aborts it and says Stopped.', async () => {
    const x = rig();
    x.st.check = { command: 'npm test', at: 1 };
    let signal!: AbortSignal;
    x.st.run = (c, o) => new Promise((res) => {
      signal = o.signal;
      o.signal.addEventListener('abort', () => res({ command: c, exitCode: -1, passed: false, ms: 1, tail: '' }));
    });
    x.s.message('go');
    await until(() => x.st.runs.length === 1);
    expect(signal.aborted).toBe(false);
    x.s.card('', 'stop');
    expect(signal.aborted).toBe(true);
    await x.s.idle();
    expect(x.data('point')[0]!.check).toMatchObject({ skipped: 'Stopped.' });
  });

  it('a message typed while the check runs is the next turn, after the point row (W26: it was handed back as unsent)', async () => {
    const x = rig({ script: [{}, {}] });
    x.st.check = { command: 'npm test', at: 1 };
    let done!: (r: CheckResult) => void;
    x.st.run = () => new Promise((res) => { done = res; });
    x.s.message('go');
    await until(() => x.st.runs.length === 1);
    expect(x.s.message('later')).toEqual({ ok: true });
    x.st.run = () => Promise.resolve(PASSED);   // the carried turn's own check passes at once
    done(PASSED);
    await x.s.idle();
    const types = x.types();
    expect(x.rows('cards_unsent')).toEqual([]);
    const later = x.log().findIndex((r) => r.type === 'message' && (r.data as { text?: string }).text === 'later');
    expect(later).toBeGreaterThan(types.indexOf('point'));
    expect(x.rows('turn_ended')).toHaveLength(2);
  });
});

describe('template (12)', () => {
  it('refuses while busy, with a key, and with a text that does not parse', async () => {
    const x = rig({ script: [{ hold: true }], redact: true });
    x.s.message('go');
    await until(() => x.t.turns.length === 1);
    expect(x.s.template(tpl(), 'task')).toEqual({ ok: false, code: 409, error: 'The session is busy; a template starts a new run, so wait until it is idle.' });
    x.t.release();
    await x.s.idle();
    expect(x.s.template(tpl(), `use ${KEY}`)).toEqual({ ok: false, code: 400, error: KEY_IN_WORKFLOW });
    const n = x.log().length;
    expect(x.s.template(tpl({ text: 'not a playbook' }), 'task')).toMatchObject({ ok: false, code: 400 });
    expect(x.log()).toHaveLength(n);
  });

  it('logs the message with the template label and writes the filled run file', async () => {
    const x = rig();
    x.st.check = { command: 'npm test', at: 1 };
    expect(x.s.template(tpl(), 'make "it" work')).toEqual({ ok: true });
    await x.s.idle();
    expect(x.data('message')).toEqual([{ role: 'user', text: 'make "it" work', template: 'Fix things' }]);
    const rid = x.rows('run_started')[0]!.runId!;
    const text = fs.readFileSync(path.join(x.dir, 'runs', `${rid}.reins.md`), 'utf8');
    expect(text).toContain(`task: ${JSON.stringify('make "it" work')}`);
    expect(text).toContain(`test: ${JSON.stringify('npm test')}`);
  });

  it('a template that is not bundled asks to trust it once; a bundled one asks nothing', async () => {
    const a = rig();
    expect(a.s.template(tpl({ bundled: false }), 'task')).toEqual({ ok: true });
    const q = await a.question('trust');
    a.s.answer(q.id, 'y');
    await a.s.idle();
    expect(a.data('question').filter((d) => d.kind === 'trust')).toHaveLength(1);
    const b = rig();
    expect(b.s.template(tpl(), 'task')).toEqual({ ok: true });
    await b.s.idle();
    expect(b.data('question').filter((d) => d.kind === 'trust')).toEqual([]);
  });
});

describe('choose (13)', () => {
  it('logs a choice for this chat\'s point, refuses any other id, and restored only from the flow', async () => {
    const x = rig();
    x.s.message('go');
    await x.s.idle();
    const id = (x.rows('point')[0]!.data as { id: string }).id;
    expect(x.s.choose({ id, to: 'kept', at: 5 })).toEqual({ ok: true });
    expect(x.data('point_choice')).toEqual([{ id, to: 'kept', at: 5 }]);
    expect(x.s.choose({ id: 'r_00000000', to: 'kept', at: 5 })).toMatchObject({ ok: false, code: 400 });
    expect(x.s.choose({ id, to: 'restored', at: 6, undo: 'u' })).toEqual({ ok: false, code: 400, error: 'Use Restore to put files back.' });
    expect(x.data('point_choice')).toHaveLength(1);
    expect(x.s.choose({ id, to: 'restored', at: 6, undo: 'u' }, true)).toEqual({ ok: true });
    expect(x.data('point_choice')).toHaveLength(2);
  });
});

describe('plain words (14, 14b, 15)', () => {
  const tool = (input: unknown = { file_path: 'a' }) => ({ tool: 'Read', input });
  const calls = (x: Rig) => x.data('engine').filter((e) => e.type === 'tool_call');

  it('tool_call rows carry plain at the main site, and none without deps.toolWords', async () => {
    const a = rig({ script: [{ tools: [tool()] }], words: true });
    a.s.message('go');
    await a.s.idle();
    expect(calls(a).map((e) => e.plain)).toEqual(['claude-sub/Read']);
    const b = rig({ script: [{ tools: [tool()] }] });
    b.s.message('go');
    await b.s.idle();
    expect(calls(b)).toHaveLength(1);
    expect(calls(b)[0]).not.toHaveProperty('plain');
  });

  it('a subagent\'s tool_call row carries plain too, with its step', async () => {
    const x = rig({ script: [{ tools: [tool()] }, {}], words: true });
    const file = path.join(x.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## subagent one\n> Look.\n');
    expect(x.s.runFile(file)).toEqual({ ok: true });
    x.s.answer((await x.question('trust')).id, 'y');
    await x.s.idle();
    const c = calls(x).filter((e) => e.step !== undefined);
    expect(c.map((e) => e.plain)).toEqual(['claude-sub/Read']);
  });

  it('redacts before it cuts: a key that spans the 120th character is hidden', async () => {
    const command = 'a'.repeat(110) + KEY;
    const src = { protocolWords: () => ({ Bash: 'Run a command: {command}' }), loopText: () => undefined, loopWords: () => undefined, served: () => undefined };
    const x = rig({ script: [{ tools: [{ tool: 'Bash', input: { command } }] }], redact: true });
    const redactor = x.redactor!;
    const row = x.store.createSession({ id: 's2', cwd: tmp(), engine: 'claude-sub' });
    const s2 = openSession({
      store: x.store, makeEngine: x.t.makeEngine, dir: tmp(), redactor,
      toolWords: (p, tn, i) => toolWords(src, p, tn, i, { redact: (z) => redactor.redact(z) }),
    }, row, true);
    s2.message('go');
    await s2.idle();
    const call = x.store.readLog('s2').map((r) => r.data as any).find((d) => d?.type === 'tool_call')!;
    expect(call.plain.startsWith('Run a command: aaaa')).toBe(true);
    expect(call.plain).toContain('[key X_API');
    for (let i = 0; i + 8 <= KEY.length; i++) expect(call.plain).not.toContain(KEY.slice(i, i + 8));
  });
  it('a tool question has plain', async () => {
    const x = rig({ script: [{ tools: [{ ...tool(), approve: true }] }], words: true });
    x.s.message('go');
    const q1 = await x.question('tool');
    expect(q1.plain).toBe('claude-sub/Read');
    x.s.answer(q1.id, 'y');
    await x.s.idle();
    const none = rig({ script: [{ tools: [{ ...tool(), approve: true }] }] });
    none.s.message('go');
    const q = await none.question('tool');
    expect(q).not.toHaveProperty('plain');
    none.s.answer(q.id, 'y');
    await none.s.idle();
  });
});

describe('a message while the after-point is taken (W26 dogfood)', () => {
  it('becomes the next turn, not a card handed back', async () => {
    const x = rig({ script: [{ text: 'one' }, { text: 'two' }] });
    x.st.delay = 300;   // each point takes 300 ms, so the second message lands while the first job's after-point is taken
    x.s.message('first');
    await until(() => x.rows('turn_ended').length === 1);
    x.s.message('second');
    await until(() => x.rows('turn_ended').length === 2);
    await x.s.idle();
    expect(x.rows('cards_unsent')).toEqual([]);
    expect(x.data('message').map((m) => m.text)).toEqual(['first', 'second']);
    expect(x.rows('point')).toHaveLength(2);   // the carried turn is its own job, with its own points
  });
});
