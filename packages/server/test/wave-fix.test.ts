// Pipeline speed S3 T8b: the fix loop in the lane (moveOf, heldBack).
import { afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createWave, needMet } from '../src/parallel-wave.js';
import type { FixDeps } from '../src/parallel-wave.js';
import { addWorktrees, RUN_BRANCH } from '../src/parallel-run.js';
import type { RunDeps } from '../src/parallel-run.js';
import type { ParallelFix } from '../src/store.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 60_000 });

const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const FIN = 'run_finished';

const bases: string[] = [];
afterEach(() => {
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** The check fails (exit 1, one line) while bad.txt is in the folder. */
const CHECK = 'import fs from "node:fs"; if (fs.existsSync("bad.txt")) { console.log("red: bad.txt"); process.exitCode = 1; }';
const row = (tries: number, state?: ParallelFix['state'], limit = { tries: 2, redirects: 0 }): ParallelFix => ({ tries, redirects: 0, limit, ...(state ? { state } : {}) });

type Plan = { run: string; task: string; text: string; planner: string | undefined };
type Ask = { sid: string; q: { prompt: string; detail: string; title: string }; settle(x: string | null): void };

async function rig(names: string[], o: { noFix?: boolean; limits?: { fixTries: number; redirects: number }; hold?: boolean } = {}) {
  const base = loopTmp('wave-fix-');
  bases.push(base);
  const repo = path.join(base, 'repo'), folder = path.join(base, 'wt', 'r1');
  const flag = path.join(base, 'release.flag');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'f.js'), 'export const a = 0;\n');
  const wait = `while (!fs.existsSync(${JSON.stringify(flag)})) await new Promise((r) => setTimeout(r, 20));\n`;
  fs.writeFileSync(path.join(repo, 'chk.mjs'), o.hold ? CHECK.replace('if (fs', `${wait}if (fs`) : CHECK);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const head = g(repo, 'rev-parse', 'HEAD');
  const store = openStore(':memory:');
  const ac = new AbortController();
  const plain: RunDeps = { env: () => process.env, signal: ac.signal, save: () => {}, job: (j) => j.work() };
  const made = await addWorktrees(repo, folder, 'r1', [...names.map((n) => ({ name: n, slug: n.toLowerCase(), playbook: '' })), RUN_BRANCH], [], plain);
  store.createParallel({
    id: 'r1', title: 't', phase: 'running',
    tasks: names.map((n) => ({ name: n, sessionId: `s${n}` })),
    job: { repo, branch: 'main', head, folder, words: '', merged: [], notMerged: [], gateResult: 'not run', tasks: made.slice(0, -1), runBranch: made.at(-1)!, gate: `${NODE} chk.mjs` },
  });
  const deps = (id = 'r1'): RunDeps => ({ ...plain, save: (p) => store.patchParallel(id, p) });
  const ends: Record<string, string | undefined> = {}, idle = new Set<string>(), spawned: Array<Promise<void>> = [];
  const sent: Array<{ sid: string; text: string }> = [];
  const plans: Plan[] = [], asks: Ask[] = [];
  const lim = o.limits ?? { fixTries: 2, redirects: 0 };
  const st = {
    cap: undefined as string | undefined, refuse: undefined as string | undefined, boom: undefined as (() => never) | undefined,
    auto: false, planError: undefined as string | undefined, reply: '', over: false, held: false, onEnv: undefined as (() => void) | undefined,
  };
  plain.env = () => { st.onEnv?.(); return process.env; };
  let pokes = 0;
  const fix: FixDeps = {
    limits: () => lim, auto: () => st.auto, capWords: () => st.cap, redact: (s) => s,
    send: (sid, text) => {
      if (st.boom) st.boom();
      if (st.refuse) return st.refuse;
      sent.push({ sid, text }); idle.delete(sid); ends[sid] = undefined; return undefined;
    },
    plan: (run, t, text, planner) => {
      plans.push({ run: run.id, task: t.name, text, planner });
      return st.planError ? { error: st.planError } : { sessionId: planner ?? `${t.name}-planner` };
    },
    reply: () => st.reply, over: () => st.over,
    ask: (sid, q) => new Promise((settle) => { asks.push({ sid, q, settle }); }),
  };
  const wave = createWave({
    store, deps,
    endOf: (sid) => ends[sid], ended: (sid) => idle.has(sid), unstarted: () => [],
    claim: () => { if (st.held) return undefined; st.held = true; return () => { st.held = false; }; },
    spawn: (_id, release, work) => { spawned.push(work().finally(release)); },
    poke: () => { pokes++; },
    ...(o.noFix ? {} : { fix }),
  });
  const run = () => store.listParallel().find((r) => r.id === 'r1')!;
  const job = () => run().job!;
  const t = (n: string) => job().tasks.find((x) => x.name === n)!;
  const finish = (n: string, file = `${n.toLowerCase()}.txt`, text = 'x') => { fs.writeFileSync(path.join(t(n).dir, file), text); ends[`s${n}`] = FIN; idle.add(`s${n}`); };
  /** The coder fixed it: the bad file is gone and the session ends again. */
  const fixed = (n: string, file = 'bad.txt') => { fs.rmSync(path.join(t(n).dir, file), { force: true }); fs.writeFileSync(path.join(t(n).dir, `${n.toLowerCase()}-fix.txt`), 'fix'); ends[`s${n}`] = FIN; idle.add(`s${n}`); };
  const patch = (j: Record<string, unknown>) => store.patchParallel('r1', { job: j });
  const setBasedOn = (n: string, on: string[]) => patch({ tasks: job().tasks.map((x) => (x.name === n ? { ...x, basedOn: on } : x)) });
  return {
    store, ac, lim, st, sent, ends, idle, run, job, t, finish, fixed, patch, setBasedOn, pokes: () => pokes,
    wave, plans, asks, spawned, flag, deps, base,
    lane: async () => { const n = spawned.length; wave.kick('r1'); await spawned[n]; },
    all: async () => { for (let n = 0; n < spawned.length; n++) await spawned[n]; },
  };
}

const undone = (r: Awaited<ReturnType<typeof rig>>) => r.job().notMerged.map((x) => `${x.name}: ${x.why}`);

describe('the fix loop', () => {
  it('red with fix deps: one send, name out of notMerged, tries 1, state fixing', async () => {
    const r = await rig(['A']);
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.sent.length).toBe(1);
    expect(r.sent[0]!.sid).toBe('sA');
    expect(r.sent[0]!.text).toContain('fix try 1 of 2');
    expect(r.job().notMerged).toEqual([]);
    expect(r.job().fix!.A).toMatchObject({ tries: 1, state: 'fixing', limit: { tries: 2, redirects: 0 } });
  });

  it('no fix deps: S2, stays check failed, undone. Limits 0, 0: the same', async () => {
    const a = await rig(['A'], { noFix: true });
    a.finish('A', 'bad.txt');
    await a.lane();
    expect(undone(a)).toEqual(['A: check failed, undone']);
    const b = await rig(['A'], { limits: { fixTries: 0, redirects: 0 } });
    b.finish('A', 'bad.txt');
    await b.lane();
    expect(b.sent).toEqual([]);
    expect(undone(b)).toEqual(['A: check failed, undone']);
  });

  it('the coder fixes it: re-land, green, merged, state gone, poke counted', async () => {
    const r = await rig(['A']);
    r.finish('A', 'bad.txt');
    await r.lane();
    const before = r.pokes();
    r.fixed('A');
    await r.lane();
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().notMerged).toEqual([]);
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(r.pokes()).toBeGreaterThan(before);
  });

  it('red again and again: two sends, then failed, no third send', async () => {
    const r = await rig(['A']);
    r.finish('A', 'bad.txt');
    await r.lane();
    r.finish('A', 'bad2.txt');
    await r.lane();
    expect(r.sent.length).toBe(2);
    expect(r.job().fix!.A!.tries).toBe(2);
    r.finish('A', 'bad3.txt');
    await r.lane();
    expect(r.sent.length).toBe(2);
    expect(undone(r)).toEqual(['A: failed']);
    expect(r.job().fix!.A!.state).toBeUndefined();
  });

  it('a settings change mid-loop: the limit of the row holds', async () => {
    const r = await rig(['A']);
    r.finish('A', 'bad.txt');
    await r.lane();
    r.lim.fixTries = 0;
    r.finish('A', 'bad2.txt');
    await r.lane();
    expect(r.sent.length).toBe(2);
    expect(r.sent[1]!.text).toContain('fix try 2 of 2');
  });

  it('send refuses: failed with the words, the lane goes on', async () => {
    const r = await rig(['A', 'B']);
    r.st.refuse = 'The session is busy.';
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(undone(r)).toEqual(['A: failed: The session is busy.']);
    expect(r.job().fix!.A!.state).toBeUndefined();
    r.finish('B');
    await r.lane();
    expect(r.job().merged).toEqual(['B']);
  });

  it('capWords set: no send; cleared and a kick: send', async () => {
    const r = await rig(['A']);
    r.st.cap = 'The cap is reached.';
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.sent).toEqual([]);
    expect(undone(r)).toEqual(['A: check failed, undone']);
    r.st.cap = undefined;
    await r.lane();
    expect(r.sent.length).toBe(1);
  });

  it('halted: no send; cleared and a kick: send', async () => {
    const r = await rig(['A']);
    r.patch({ halted: true });
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.sent).toEqual([]);
    r.patch({ halted: false });
    await r.lane();
    expect(r.sent.length).toBe(1);
  });
});

describe('after a kill', () => {
  it('undone with no state: one send on the kick', async () => {
    const r = await rig(['A']);
    r.patch({ notMerged: [{ name: 'A', why: 'check failed, undone' }], failures: { A: 'red: bad.txt' } });
    await r.lane();
    expect(r.sent.length).toBe(1);
    expect(r.sent[0]!.text).toContain('red: bad.txt');
  });

  it('state fixing and the session ended: it lands, no second send', async () => {
    const r = await rig(['A']);
    r.patch({ fix: { A: row(1, 'fixing') } });
    r.finish('A');
    await r.lane();
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(r.sent).toEqual([]);
  });

  it('state fixing and the name in merged: state cleared, the flagged task lands', async () => {
    const r = await rig(['A', 'B']);
    r.setBasedOn('B', ['A']);
    r.patch({ merged: ['A'], fix: { A: row(1, 'fixing') } });
    r.finish('B');
    await r.lane();
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(r.job().merged).toEqual(['A', 'B']);
  });

  it('the same, then the flagged task is red: state cleared, its next try is sent', async () => {
    const r = await rig(['A', 'B']);
    r.setBasedOn('B', ['A']);
    r.patch({ merged: ['A'], fix: { A: row(1, 'fixing') } });
    r.finish('B', 'bad.txt');
    await r.lane();
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(r.sent.map((x) => x.sid)).toEqual(['sB']);
    expect(r.job().fix!.B).toMatchObject({ tries: 1, state: 'fixing' });
  });
});

describe('a stopped fix turn', () => {
  it('run_stopped is kept out, state gone, no send; run_finished drops it and it lands', async () => {
    const r = await rig(['A']);
    r.patch({ fix: { A: row(1, 'fixing') } });
    r.finish('A');
    r.ends.sA = 'run_stopped';
    await r.lane();
    expect(undone(r)).toEqual(['A: run_stopped']);
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(r.sent).toEqual([]);
    r.ends.sA = FIN;
    await r.lane();
    expect(r.job().notMerged).toEqual([]);
    expect(r.job().merged).toEqual(['A']);
  });

  it('with halted it stays', async () => {
    const r = await rig(['A']);
    r.patch({ fix: { A: row(1, 'fixing') }, halted: true });
    r.finish('A');
    r.ends.sA = 'run_stopped';
    await r.lane();
    r.ends.sA = FIN;
    await r.lane();
    expect(undone(r)).toEqual(['A: run_stopped']);
    expect(r.job().merged).toEqual([]);
  });

  it('a conflict on the re-land: conflict words, state gone', async () => {
    const r = await rig(['A', 'B']);
    r.finish('B', 'same.txt', 'from B');
    await r.lane();
    r.patch({ fix: { A: row(1, 'fixing') } });
    r.finish('A', 'same.txt', 'from A');
    await r.lane();
    expect(r.job().failures!.A).toContain('same.txt'); // the clash goes back to the task as a fix, not dropped
  });

  it('no changes on the re-land: settled, its need is met', async () => {
    const r = await rig(['A']);
    r.patch({ fix: { A: row(1, 'fixing') } });
    r.ends.sA = FIN; r.idle.add('sA');
    await r.lane();
    expect(undone(r)).toEqual(['A: no changes']);
    expect(r.job().fix!.A!.state).toBeUndefined();
    expect(needMet(r.job(), 'A')).toBe(true);
  });
});

describe('heldBack', () => {
  it('B on A, A fixing, B ended: B waits, A lands, then B lands on a tip that holds the fix', async () => {
    const r = await rig(['A', 'B']);
    r.setBasedOn('B', ['A']);
    r.patch({ fix: { A: row(1, 'fixing') } });
    r.finish('B');
    await r.lane();
    expect(r.job().merged).toEqual([]);
    r.finish('A');
    await r.lane();
    expect(r.job().merged).toEqual(['A', 'B']);
    expect(fs.existsSync(path.join(r.job().runBranch!.dir, 'a.txt'))).toBe(true);
  });

  it('A failed, B flagged: B lands. A undone and halted, B flagged: B lands', async () => {
    const r = await rig(['A', 'B']);
    r.setBasedOn('B', ['A']);
    r.patch({ notMerged: [{ name: 'A', why: 'failed' }] });
    r.finish('B');
    await r.lane();
    expect(r.job().merged).toEqual(['B']);
    const h = await rig(['A', 'B']);
    h.setBasedOn('B', ['A']);
    h.patch({ notMerged: [{ name: 'A', why: 'check failed, undone' }], halted: true });
    h.finish('B');
    await h.lane();
    expect(h.job().merged).toEqual(['B']);
    expect(h.sent).toEqual([]);
  });
});

describe('a move that throws', () => {
  it('saves failed with the first line, the loop ends, the lane resolves', async () => {
    const r = await rig(['A']);
    r.st.boom = () => { throw new Error('boom\nsecond line'); };
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(undone(r)).toEqual(['A: failed: boom']);
    expect(r.job().fix!.A!.state).toBeUndefined();
  });

  it('after an abort nothing is saved', async () => {
    const r = await rig(['A']);
    r.st.boom = () => { r.ac.abort(); throw new Error('boom'); };
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.job().notMerged.some((x) => x.why.startsWith('failed'))).toBe(false);
  });
});

const GOOD = 'DIRECTION: do it the other way\nREASON: because';
/** A is undone after its fix tries, with the check output in the store; the planner is next. */
const seed = (r: Awaited<ReturnType<typeof rig>>, f: Partial<ParallelFix> = {}, limit = { tries: 1, redirects: 2 }) =>
  r.patch({ notMerged: [{ name: 'A', why: 'check failed, undone' }], failures: { A: 'red: bad.txt' }, fix: { A: { tries: 1, redirects: 0, limit, ...f } } });
/** The planner's direction is in the store and waits for the owner. */
const seedAsking = (r: Awaited<ReturnType<typeof rig>>) => seed(r, { state: 'asking', redirects: 1, planner: 'P', direction: 'do it the other way', reason: 'because' });
const flush = async () => { for (let n = 0; n < 5; n++) await Promise.resolve(); };

describe('the planner', () => {
  it('past fixTries: plan gets task, diff and output; redirects 1, planning, the name stays out', async () => {
    const r = await rig(['A'], { limits: { fixTries: 1, redirects: 2 } });
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.sent.length).toBe(1);
    fs.writeFileSync(path.join(r.t('A').dir, 'seen.txt'), 'x');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'x');
    r.finish('A', 'bad2.txt');
    await r.lane();
    expect(r.sent.length).toBe(1);
    expect(r.plans.length).toBe(1);
    expect(r.plans[0]).toMatchObject({ run: 'r1', task: 'A', planner: undefined });
    expect(r.plans[0]!.text).toContain('new direction 1 of 2');
    expect(r.plans[0]!.text).toContain('seen.txt');
    expect(r.plans[0]!.text).toContain('red: bad.txt');
    expect(r.job().fix!.A).toMatchObject({ redirects: 1, state: 'planning', planner: 'A-planner' });
    expect(undone(r)).toEqual(['A: check failed, undone']);
  });

  it('plan returns an error: failed with the words', async () => {
    const r = await rig(['A']);
    r.st.planError = 'no planner here';
    seed(r);
    await r.lane();
    expect(undone(r)).toEqual(['A: failed: no planner here']);
    expect(r.job().fix!.A!.state).toBeUndefined();
  });

  it('halted set during the awaits: no plan, no save', async () => {
    const r = await rig(['A']);
    seed(r);
    const row0 = JSON.stringify(r.job().fix);
    // the first git call of the lane is the planner's diff, and it reads env as it starts
    r.st.onEnv = () => { r.st.onEnv = undefined; r.patch({ halted: true }); };
    await r.lane();
    expect(r.plans).toEqual([]);
    expect(JSON.stringify(r.job().fix)).toBe(row0);
  });

  it('a playbook that is a link out of the folder: the planner gets nothing of it; one inside is read', async () => {
    const r = await rig(['A']);
    fs.writeFileSync(path.join(path.dirname(path.dirname(r.t('A').dir)), 'outside.md'), 'OUTSIDE TEXT');
    fs.writeFileSync(path.join(r.t('A').dir, 'pb.md'), 'INSIDE TEXT');
    r.patch({ tasks: r.job().tasks.map((x) => ({ ...x, playbook: '../../outside.md' })) });
    seed(r);
    await r.lane();
    expect(r.plans[0]!.text).not.toContain('OUTSIDE TEXT');
    const s = await rig(['A']);
    fs.writeFileSync(path.join(s.t('A').dir, 'pb.md'), 'INSIDE TEXT');
    s.patch({ tasks: s.job().tasks.map((x) => ({ ...x, playbook: 'pb.md' })) });
    seed(s);
    await s.lane();
    expect(s.plans[0]!.text).toContain('INSIDE TEXT');
  });

  it('a second redirect gets the same planner id and its own number', async () => {
    const r = await rig(['A']);
    seed(r, { redirects: 1, planner: 'P1' });
    await r.lane();
    expect(r.plans[0]).toMatchObject({ planner: 'P1' });
    expect(r.plans[0]!.text).toContain('new direction 2 of 2');
    expect(r.job().fix!.A).toMatchObject({ redirects: 2, state: 'planning', planner: 'P1' });
  });

  it('past redirects: failed, the dependent waits, the next task lands, no more sends', async () => {
    const r = await rig(['A', 'B', 'C']);
    r.patch({ tasks: r.job().tasks.map((x) => (x.name === 'B' ? { ...x, needs: ['A'] } : x)) });
    seed(r, { redirects: 2, planner: 'P1' });
    r.finish('C');
    await r.lane();
    expect(r.job().notMerged).toEqual([{ name: 'A', why: 'failed' }]);
    expect(r.job().merged).toEqual(['C']);
    expect(r.job().words).toContain('B waits on A');
    expect(r.sent).toEqual([]);
    expect(r.plans).toEqual([]);
  });
});

describe('the direction', () => {
  it('planner over, reply good, auto on: sent at once, tries 0, fixing, no ask', async () => {
    const r = await rig(['A']);
    r.st.over = true; r.st.reply = GOOD; r.st.auto = true;
    seed(r, { state: 'planning', redirects: 1, planner: 'P' });
    await r.lane();
    expect(r.asks).toEqual([]);
    expect(r.sent.length).toBe(1);
    expect(r.sent[0]!.sid).toBe('sA');
    expect(r.sent[0]!.text).toContain('do it the other way');
    expect(r.job().fix!.A).toMatchObject({ tries: 0, state: 'fixing', direction: 'do it the other way', reason: 'because' });
    expect(r.job().notMerged).toEqual([]);
  });

  it('auto off: one ask with the card words; a kick during the card asks no second time', async () => {
    const r = await rig(['A']);
    r.st.over = true; r.st.reply = GOOD;
    seed(r, { state: 'planning', redirects: 1, planner: 'P' });
    await r.lane();
    expect(r.asks.length).toBe(1);
    expect(r.asks[0]!.sid).toBe('sA');
    expect(r.asks[0]!.q).toEqual({ prompt: 'New direction for A: approve, or write your own', title: 'Planner, direction 1 of 2', detail: 'do it the other way\n\nWhy: because' });
    expect(r.job().fix!.A!.state).toBe('asking');
    await r.lane();
    expect(r.asks.length).toBe(1);
    expect(r.sent).toEqual([]);
  });

  it('approve sends the planner text; changes sends the owner text', async () => {
    const a = await rig(['A']);
    seedAsking(a);
    await a.lane();
    a.asks[0]!.settle('approve');
    await flush(); await a.all();
    expect(a.sent.length).toBe(1);
    expect(a.sent[0]!.text).toContain('do it the other way');
    expect(a.job().fix!.A).toMatchObject({ tries: 0, state: 'fixing' });
    const c = await rig(['A']);
    seedAsking(c);
    await c.lane();
    c.asks[0]!.settle('changes my way');
    await flush(); await c.all();
    expect(c.sent.length).toBe(1);
    expect(c.sent[0]!.text).toContain('my way');
    expect(c.sent[0]!.text).not.toContain('do it the other way');
    expect(c.job().fix!.A!.direction).toBe('my way');
  });

  it('stop: failed by you, no send, state gone, a kick does not re-land', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    await r.lane();
    r.asks[0]!.settle('stop');
    await flush(); await r.all();
    expect(undone(r)).toEqual(['A: failed: stopped by you']);
    expect(r.sent).toEqual([]);
    expect(r.job().fix!.A!.state).toBeUndefined();
    r.finish('A');
    await r.lane();
    expect(undone(r)).toEqual(['A: failed: stopped by you']);
    expect(r.job().merged).toEqual([]);
  });

  it('an answer while a check is held loses nothing; the held claim is retried after release', async () => {
    const r = await rig(['A', 'B'], { hold: true });
    seedAsking(r);
    r.finish('B');
    r.wave.kick('r1');
    await until(() => r.asks.length === 1 && !!r.job().checking);
    r.asks[0]!.settle('approve');
    await flush();
    expect(r.spawned.length).toBe(1);
    fs.writeFileSync(r.flag, 'go');
    await until(() => r.sent.length === 1);
    await flush(); await r.all();
    expect(r.job().merged).toEqual(['B']);
    expect(r.job().notMerged).toEqual([]);
    expect(r.job().fix!.A).toMatchObject({ tries: 0, state: 'fixing' });
    expect(r.spawned.length).toBe(2);
  });

  it('two runs with a task A each, both asking: two asks', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    r.store.createParallel({ id: 'r2', title: 't', phase: 'running', tasks: [{ name: 'A', sessionId: 's2A' }], job: { ...r.job(), folder: path.join(r.base, 'wt', 'r2') } });
    await r.lane();
    r.wave.kick('r2');
    await r.all();
    expect(r.asks.map((x) => x.sid)).toEqual(['sA', 's2A']);
  });

  it('an answer after phase done: nothing', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    await r.lane();
    r.store.patchParallel('r1', { phase: 'done' });
    r.asks[0]!.settle('approve');
    await flush(); await r.all();
    expect(r.sent).toEqual([]);
    expect(r.spawned.length).toBe(1);
  });

  it('a null answer, then a kick: asked again', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    await r.lane();
    r.asks[0]!.settle(null);
    await flush();
    expect(r.spawned.length).toBe(1);
    await r.lane();
    expect(r.asks.length).toBe(2);
  });

  it('a kill with asking and a direction in the store: asked on the boot kick; auto on: sent', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    await r.lane();
    expect(r.asks.length).toBe(1);
    const s = await rig(['A']);
    s.st.auto = true;
    seedAsking(s);
    await s.lane();
    expect(s.asks).toEqual([]);
    expect(s.sent.length).toBe(1);
  });

  it('halted with asking and no card yet: no ask, no send. A waiting stop is consumed', async () => {
    const r = await rig(['A']);
    seedAsking(r);
    r.patch({ halted: true });
    await r.lane();
    expect(r.asks).toEqual([]);
    expect(r.sent).toEqual([]);
    r.patch({ halted: false });
    await r.lane();
    r.patch({ halted: true });
    r.asks[0]!.settle('stop');
    await flush(); await r.all();
    expect(undone(r)).toEqual(['A: failed: stopped by you']);
  });

  it('planner over with an empty reply: failed, not the old direction', async () => {
    const r = await rig(['A']);
    r.st.over = true; r.st.reply = '';
    seed(r, { state: 'planning', redirects: 2, planner: 'P', direction: 'old direction' });
    await r.lane();
    expect(undone(r)).toEqual(['A: failed: the planner gave no direction']);
    expect(r.sent).toEqual([]);
    expect(r.job().fix!.A!.state).toBeUndefined();
  });

  it('planner not over yet: nothing moves', async () => {
    const r = await rig(['A']);
    seed(r, { state: 'planning', redirects: 1, planner: 'P' });
    await r.lane();
    expect(r.asks).toEqual([]);
    expect(r.sent).toEqual([]);
    expect(r.job().fix!.A!.state).toBe('planning');
  });

  it('fresh tries: after a direction, red again is fix try 1 of 1', async () => {
    const r = await rig(['A']);
    r.st.over = true; r.st.reply = GOOD; r.st.auto = true;
    seed(r, { state: 'planning', redirects: 1, planner: 'P' });
    await r.lane();
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.sent.length).toBe(2);
    expect(r.sent[1]!.text).toContain('fix try 1 of 1');
    expect(r.job().fix!.A).toMatchObject({ tries: 1, state: 'fixing' });
  });
});