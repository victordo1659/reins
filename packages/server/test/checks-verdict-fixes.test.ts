// Fixes around the checks: who answers, what a judge's PASS may look like, which loop a judge decides, Stop during a judge, a clear verify pass, and the judge's cost.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeEngine, Run, parseWorkflow, validate, type RunOptions, type ScriptedTurn } from '@reins/core';
import { playbookFile } from '../src/agent-tools.js';
import { openSession } from '../src/session.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { loopTmp } from './loop-harness.js';
import { usePack } from './pack-helper.js';
import { testEngine, type TestTurn } from './test-engine.js';

usePack();

const dirs: string[] = [];
const tmp = () => { const d = loopTmp('verdict2-'); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const head = (budget = 'turns: 40, minutes: 9') => `---\nreins: 1\nname: t\nbudget: { ${budget} }\nalways: []\n---\n\n`;
const DONE = 'REINS: done';

async function play(text: string, turns: Array<string | ScriptedTurn>, opts: Partial<RunOptions> = {}) {
  const p = parseWorkflow(text);
  expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(validate(p.workflow!).filter((d) => d.severity === 'error')).toEqual([]);
  const engine = new FakeEngine(turns.map((t): ScriptedTurn => (typeof t === 'string' ? { text: t, cost: 0.01 } : t)));
  const run = new Run({ workflow: p.workflow!, engine, commandRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' }), now: () => 1, ...opts });
  const go = async () => { for (let i = 0; i < 120 && run.status === 'running'; i++) await run.step(); };
  await go();
  const steps = () => run.getEvents().filter((e) => e.type === 'turn_ended').map((e) => e.data.step as string);
  return { run, go, steps, engine };
}

describe('a judge\'s PASS', () => {
  const file = playbookFile('x', '1. Build. Make it.\n2. Judge. by: judge. Look.\n3. Ship. Go.');
  it.each<[string, boolean]>([
    ['**VERDICT: PASS**\n**REINS: done**', true],
    ['VERDICT: PASS\n\n`REINS: done`\n', true],
    ['VERDICT: PASS (all 5 points)', true],
    ['**VERDICT: PASS** (5/5).', true],
    ['```\nVERDICT: PASS\n```', true],
    ['VERDICT: PASS\n---\n> REINS: pass', true],
    ['VERDICT: FAIL\n**REINS: done**', false],
    ['VERDICT: PASS\nVERDICT: FAIL\n**REINS: done**', false],
    ['VERDICT: UNCLEAR', false],
    ['VERDICT: PASS or FAIL', false],
    ['VERDICT: PASS|FAIL', false],
    ['VERDICT: PASS except the tests fail', false],
    ['VERDICT: PASS (but point 2 fails)', false],
    ['VERDICT: PASS (point 3 is missing)', false],
  ])('%j passes: %s', async (said, passes) => {
    const r = await play(file, [DONE, said, DONE, 'VERDICT: FAIL', DONE, DONE]);
    expect(r.steps().slice(0, 4)).toEqual(passes ? ['step-1', 'step-2', 'fix-2', 'step-3'] : ['step-1', 'step-2', 'fix-2', 'step-2']);
  });
});

describe('a judge decides only the loop it is in', () => {
  const judge = '## subagent J\nid: j\nblind: yes\n> look, then end with VERDICT: PASS or FAIL\n\n';
  const loop = '## repeat\nid: l\nuntil: agent says done\nmax: 3\n\n### phase a\n> a\n';
  it('a judge before a one-step loop does not control it', async () => {
    const r = await play(head() + judge + loop, ['VERDICT: FAIL', 'not yet', DONE]);
    expect([r.steps(), r.run.status]).toEqual([['j', 'a', 'a'], 'done']);
  });
  it('nor when the loop\'s one step is a subagent', async () => {
    const sub = '## repeat\nid: l\nuntil: agent says done\nmax: 3\n\n### subagent A\nid: a\n> a\n';
    const r = await play(head() + judge + sub, ['VERDICT: FAIL', DONE, DONE]);
    expect([r.run.status, r.run.getEvents().filter((e) => e.type === 'loop_iteration')]).toEqual(['done', []]);
  });
});

describe('a loop whose last step is a verify', () => {
  it('a passed verify counts as done; a failed one does not', async () => {
    const wf = `${head()}## phase plan\n> plan\n\n## repeat\nid: l\nuntil: agent says done\nmax: 3\n\n### verify\nid: v\nagainst: plan\n`;
    const r = await play(wf, [DONE, 'REINS: fail: x', 'REINS: pass']);
    expect([r.steps(), r.run.status]).toEqual([['plan', 'v', 'v'], 'done']);
  });
});

describe('verify: which passes are clear', () => {
  const body = `${head()}## phase plan\n> plan it\n\n## verify\nid: check\nagainst: plan\n`;
  it.each<[string, boolean]>([
    ['REINS: pass: nothing is missing', true],
    ['REINS: pass, no failures', true],
    ['REINS: pass (0 errors, nothing failed)', true],
    ['REINS: pass, 2 items incomplete', false],
    ['REINS: pass, one test is pending', false],
    ['REINS: pass, no failures but the docs are missing', false],
  ])('%j is a pass: %s', async (said, pass) => {
    const r = await play(body, [DONE, said, 'Hm.']);
    expect(r.steps().length).toBe(pass ? 2 : 3);
  });
  it('the second question is not sent once the first reply used up the dollars', async () => {
    const r = await play(`${head('turns: 40, minutes: 9, usd: 0.05')}## phase plan\n> plan it\n\n## verify\nid: check\nagainst: plan\n`, [DONE, { text: 'Hm.', cost: 0.2 }, 'REINS: pass']);
    expect([r.steps(), r.run.status]).toEqual([['plan', 'check'], 'paused']);
  });
});

const FORK = '## fork\nnext: l\nnext: y\n\n## phase after\n> after\n\n## end\n\n## repeat\nid: l\nuntil: llm says "ok"\nmax: 3\n\n### phase x\nid: x\n> x\n\n## end\n\n## phase y\nid: y\n> y\n\n## end\n';

describe('a Stop while a judge thinks in a fork leaves the condition unanswered', () => {
  const wf = `${head()}${FORK}`;
  it('counts no round and asks again on resume', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let asked = 0;
    const p = parseWorkflow(wf);
    const engine = new FakeEngine([{ text: DONE }, { text: DONE }, { text: DONE }, { text: DONE }]);
    const run = new Run({
      workflow: p.workflow!, engine, now: () => 1,
      judge: async (_c, ev) => { if (asked++) return true; await held; ev.stopped?.(); return false; },
    });
    const go = async () => { for (let i = 0; i < 120 && run.status === 'running'; i++) await run.step(); };
    const going = go();
    await until(() => asked === 1);
    release();
    await going;
    expect(run.status).toBe('paused');
    expect(run.getEvents().filter((e) => e.type === 'loop_iteration' || e.type === 'judge')).toEqual([]);
    run.resume();
    await go();
    expect([asked, run.status]).toEqual([2, 'done']);
  });
});

describe('what a judge costs', () => {
  it('counts against the limit of the branch that asked, as a turn does', async () => {
    const wf = `${head('turns: 40, minutes: 9, usd: 1')}${FORK}`;
    const r = await play(wf, [DONE, DONE, DONE, DONE], { judge: async (_c, ev) => { ev.charge?.({ cost: 0.6 }); return true; } });
    const rows = r.run.getEvents().filter((e) => e.type === 'engine_cost' && e.data.usd === 0.6);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data.track).toBeTruthy();
  });
});

describe('who answers (session)', () => {
  function setup(script: TestTurn[], who?: string) {
    const store = openStore(':memory:');
    if (who) store.putSetting('playbook.conditions', who);
    const t = testEngine(script);
    const s = openSession({ store, makeEngine: t.makeEngine, dir: tmp() }, store.createSession({ id: 's1', cwd: tmp(), engine: 'claude-sub' }), true);
    const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as Record<string, any>);
    const asked = () => rows('question').filter((q) => q.kind === 'judge');
    return { s, t, rows, asked };
  }
  const loop = (until: string) => [{ tag: 'repeat', arg: until }];
  it.each(['llm says "the tests are there"', 'reviewer approves'])('set to you, %s is put to the person', async (cond) => {
    const x = setup([{ text: DONE }], 'you');
    x.s.message('go', loop(cond));
    await until(() => x.asked().length === 1);
    expect(x.t.turns).toHaveLength(1);
    x.s.answer(x.asked()[0]!.id, 'y');
    await x.s.idle();
    expect(x.rows('run_finished')).toHaveLength(1);
  });
});

describe('`you approve` is never a model\'s to answer', () => {
  it.each<[string, 'gate' | 'done']>([
    ['you approve and llm says "q"', 'gate'],
    ['not (not you approve or not llm says "q")', 'gate'],
    ['llm says "q" and you approve', 'gate'],
    ['you approve or llm says "q"', 'done'],
  ])('%s, when the model says yes to everything: %s', async (cond, end) => {
    const seen: string[] = [];
    const r = await play(`${head()}## gate\nid: g\nuntil: ${cond}\n`, [], { judge: async (c) => { seen.push(c.t); return true; } });
    expect(seen.filter((t) => t !== 'llm')).toEqual([]);
    expect(end === 'gate' ? r.run.pauseReason?.type : r.run.status).toBe(end);
  });
});
