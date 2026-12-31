// How a playbook's loops, checks and turn budget end, run through the real default pack with a scripted model and scripted commands.
import { describe, expect, it } from 'vitest';
import { FakeEngine, Run, parseWorkflow, validate, type RunSnapshot, type ScriptedTurn } from '@reins/core';
import { playbookFile } from '../src/agent-tools.js';
import { usePack } from './pack-helper.js';

usePack();

const head = (extra = '', budget = 'turns: 40, minutes: 9') => `---\nreins: 1\nname: t\n${extra}budget: { ${budget} }\nalways: []\n---\n\n`;

type Exit = number | number[];
interface Script { turns?: string[]; exits?: Record<string, Exit>; out?: string; judge?: () => Promise<boolean> }

function start(text: string, s: Script = {}, snapshot?: RunSnapshot) {
  const p = parseWorkflow(text);
  expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(validate(p.workflow!).filter((d) => d.severity === 'error')).toEqual([]);
  const script = (s.turns ?? []).map((t): ScriptedTurn => ({ text: t, cost: 0.01 }));
  while (script.length < 30) script.push({ text: `reply ${script.length + 1}`, cost: 0.01 });
  const commands: string[] = [];
  const commandRunner = async (cmd: string) => {
    const nth = commands.filter((c) => c === cmd).length;
    commands.push(cmd);
    const e = s.exits?.[cmd] ?? 0;
    const exitCode = Array.isArray(e) ? e[Math.min(nth, e.length - 1)]! : e;
    return { exitCode, stdout: s.out ?? (exitCode ? 'bad' : 'good'), stderr: '' };
  };
  const opts = { workflow: p.workflow!, engine: new FakeEngine(script), commandRunner, now: () => 1, ...(s.judge ? { judge: s.judge } : {}) };
  const run = snapshot ? Run.restore(snapshot, opts) : new Run(opts);
  const turns = () => run.getEvents().filter((e) => e.type === 'turn_ended').map((e) => e.data.step as string);
  const passes = (step: string) => run.getEvents().filter((e) => e.type === 'loop_iteration' && e.data.step === step).length;
  return { run, commands, turns, passes };
}
async function go(r: ReturnType<typeof start>, steps = 120) {
  for (let i = 0; i < steps && r.run.status === 'running'; i++) await r.run.step();
  return r;
}
const play = (text: string, s?: Script) => go(start(text, s));

describe('a loop keeps its own condition', () => {
  const nested = head() + '## repeat\nid: outer\nuntil: tests pass\nmax: 2\n\n### repeat\nid: inner\nuntil: `npm run lint` passes\nmax: 3\n\n#### phase work\n> work\n\n#### run `npm run lint`\n';

  it('an inner loop ends on its own condition, and the outer one goes on with its own', async () => {
    const r = await play(nested, { exits: { 'npm run lint': 0, 'npm test': 1 } });
    expect(r.passes('inner')).toBe(0);              // one pass each time, never sent back
    expect(r.turns()).toEqual(['work', 'work']);    // one per pass of the outer loop
    expect(r.run.pauseReason).toMatchObject({ type: 'budget-used', stepId: 'outer' });
  });

  it('the outer condition does not end the inner loop', async () => {
    const r = await play(nested + '\n### phase after\n> after\n', { exits: { 'npm run lint': 0, 'npm test': 0 } });
    expect(r.turns()).toEqual(['work', 'after']);   // not jumped out of both loops
    expect(r.run.status).toBe('done');
  });

  it('a command inside an if that did not run leaves the loop to judge for itself', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: tests pass\nmax: 3\n\n### if\nuntil: attempts > 99\n\n#### run `npm test`\n\n### phase fix\n> fix\n', { exits: { 'npm test': 0 } });
    expect(r.turns()).toEqual(['fix']);
    expect(r.run.status).toBe('done');
  });

  it('`same error twice` ends the loop at the second failure', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: same error twice\nmax: 5\n\n### run `npm test`\n', { exits: { 'npm test': 1 } });
    expect(r.commands).toEqual(['npm test', 'npm test']);
    expect(r.run.status).toBe('done');
  });

  it('`agent says done` counts in the pass it is said, though the command failed', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: agent says done\nmax: 3\n\n### run `npm test`\n\n### phase fix\n> fix\n', { turns: ['not yet', 'REINS: done'], exits: { 'npm test': 1 } });
    expect(r.turns()).toEqual(['fix', 'fix']);
    expect(r.run.status).toBe('done');
  });

  it('`agent says done` counts in the pass it is said, also after a command that passed', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: agent says done\nmax: 1\n\n### run `npm test`\n\n### phase fix\n> fix\n', { turns: ['REINS: done'], exits: { 'npm test': 0 } });
    expect(r.turns()).toEqual(['fix']);
    expect(r.run.status).toBe('done');
  });

  it('a playbook saved from a numbered list goes round until its last step says done, and asks nobody', async () => {
    const text = playbookFile('factory', 'Rules.\n\n1. Setup. Go.\n2. Pick. Take one.\n3. Build. Make it.\n4. Repeat from step 2 until the queue is empty.');
    const d = 'REINS: done';
    const r = await play(text, { turns: [d, d, d, 'One left.\nREINS: again', d, d, d], judge: async () => { throw new Error('asked a person'); } });
    expect(r.turns()).toEqual(['step-1', 'step-2', 'step-3', 'step-4', 'step-2', 'step-3', 'step-4']);
    expect(r.run.status).toBe('done');
  });

  it('a saved step "Wait for the user\'s OK" stops the run at each round until the person approves', async () => {
    const text = playbookFile('factory', '1. Build. Make one.\n2. Wait for the user\'s OK. Show the file.\n3. Repeat from step 1 until the queue is empty.');
    const d = 'REINS: done';
    const r = await play(text, { turns: [d, d, 'REINS: again', d, d, d] });
    expect(r.turns()).toEqual(['step-1', 'step-2']);
    expect(r.run.pauseReason).toMatchObject({ type: 'gate', stepId: 'ok-2' });
    r.run.approve();
    await go(r);
    expect(r.turns()).toEqual(['step-1', 'step-2', 'step-3', 'step-1', 'step-2']);
    expect(r.run.pauseReason).toMatchObject({ type: 'gate', stepId: 'ok-2' });
    r.run.approve();
    await go(r);
    expect(r.run.status).toBe('done');
  });

  it('a saved step "by: judge" is judged by a fresh read-only subagent until it passes; "check:" sends its step again while the command fails', async () => {
    const text = playbookFile('shorts', 'Rules.\n\n1. Build. Make the set.\n2. Judge the look. role: review. by: judge. Open a.jpg beside b.jpg.\n3. Voice. Record it. check: `node len.mjs`.\n4. Research. by: subagent. Read the docs.\n5. Repeat from step 1 until the queue is empty.');
    const w = parseWorkflow(text).workflow!;
    const kids = w.steps[0]!.kids!;
    expect(kids.map((s) => s.kind)).toEqual(['phase', 'repeat', 'repeat', 'subagent', 'phase']);
    expect(kids[1]!.kids!.map((s) => [s.kind, s.id])).toEqual([['subagent', 'step-2'], ['phase', 'fix-2']]);
    expect(kids[1]!.kids![0]!.attrs).toMatchObject({ role: 'review', mode: 'read-only' });
    expect(kids[3]!.attrs.mode).toBeUndefined();
    const d = 'REINS: done';
    // build | judge no, fix | judge yes | voice (fails), voice (passes) | research | stop
    const r = await play(text, { turns: [d, 'VERDICT: FAIL', 'Fixed.\nREINS: again', 'VERDICT: PASS', d, d, 'found', d], exits: { 'node len.mjs': [1, 0] }, judge: async () => { throw new Error('asked a person'); } });
    expect(r.passes('loop-2')).toBe(1);
    expect(r.run.getEvents().filter((e) => e.type === 'subagent_result').map((e) => e.data.step)).toEqual(['step-2', 'step-2', 'step-4']);
    expect(r.commands).toEqual(['node len.mjs', 'node len.mjs']);
    expect(r.run.status).toBe('done');
  });

  it('a saved step with a role runs in a subagent on that role, its fixer too; the pick, the OK and the loop stay in the chat', async () => {
    const text = playbookFile('shorts', '1. Pick. role: orchestrator. Take one.\n2. Build. role: build. Load skill:kit-a and make it. check: `node ok.mjs`.\n3. Judge. role: review. by: judge. Look.\n4. Wait for the user\'s OK. role: review. Show it.\n5. Repeat from step 1 until the queue is empty.');
    const kids = parseWorkflow(text).workflow!.steps[0]!.kids!;
    expect(kids.map((s) => s.kind)).toEqual(['phase', 'repeat', 'repeat', 'phase', 'gate', 'phase']);
    expect(kids[1]!.kids![0]).toMatchObject({ kind: 'subagent', attrs: { role: 'build' } });
    expect(text).toContain('role: build\nskills: kit-a\n');
    expect(kids[2]!.kids!.map((s) => [s.kind, s.id, s.attrs.role])).toEqual([['subagent', 'step-3', 'review'], ['subagent', 'fix-3', 'build']]);
    const d = 'REINS: done';
    // pick | build (check fails), build | judge no, fix | judge yes | show
    const r = await play(text, { turns: [d, 'made', 'made', 'VERDICT: FAIL', 'Fixed.\nREINS: again', 'VERDICT: PASS', d], exits: { 'node ok.mjs': [1, 0] }, judge: async () => { throw new Error('asked a person'); } });
    expect(r.run.getEvents().filter((e) => e.type === 'subagent_result').map((e) => e.data.step)).toEqual(['step-2', 'step-2', 'step-3', 'fix-3', 'step-3']);
    expect(r.run.pauseReason).toMatchObject({ type: 'gate', stepId: 'ok-4' });
  });

  it('a judge that never passes the work stops the run for the person when the loop says `at-max: ask`', async () => {
    const text = playbookFile('x', '1. Build. Make it.\n2. Judge. by: judge. Look.\n3. Ship. Go.').replace('at-max: go on', 'at-max: ask');
    const again = 'Fixed.\nREINS: again';
    const r = await play(text, { turns: ['REINS: done', 'VERDICT: FAIL', again, 'VERDICT: FAIL', again, 'VERDICT: FAIL', again] });
    expect(r.run.pauseReason).toMatchObject({ type: 'budget-used', stepId: 'loop-2' });
    expect(r.turns()).not.toContain('step-3');
  });

  it('another command than the one in the body is asked at the end of a pass whose command failed', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: `npm run lint` passes\nmax: 3\n\n### run `npm test`\n\n### phase fix\n> fix\n', { exits: { 'npm test': 1, 'npm run lint': 0 } });
    expect(r.commands).toEqual(['npm test', 'npm run lint']);
    expect(r.run.status).toBe('done');
  });
});

describe('the end of a pass does not ask twice', () => {
  it('a test command that failed in the pass is not run again before the next pass', async () => {
    for (const body of ['### run `npm test`\n\n### phase fix\n> fix\n', '### phase fix\n> fix\n\n### run `npm test`\n']) {
      const r = await play(head() + `## repeat\nid: loop\nuntil: tests pass\nmax: 3\n\n${body}`, { exits: { 'npm test': [1, 0] } });
      expect(r.commands).toEqual(['npm test', 'npm test']);
      expect(r.run.status).toBe('done');
    }
  });

  it('two commands, one failing: neither runs again at the end of the pass', async () => {
    const r = await play(head() + '## repeat\nid: loop\nuntil: tests pass and `npm run lint` passes\nmax: 1\n\n### run `npm run lint`\n\n### run `npm test`\n\n### phase fix\n> fix\n', { exits: { 'npm test': 0, 'npm run lint': 1 } });
    // lint fails; then npm test passes, so the whole condition is asked once: it runs lint again (as it always did) and that is no
    expect(r.commands).toEqual(['npm run lint', 'npm test', 'npm run lint']);
  });

  it('a question to the judge is asked once in a pass', async () => {
    let asked = 0;
    const r = await play(head() + '## repeat\nid: loop\nuntil: llm says "is it good"\nmax: 2\n\n### run `npm test`\n\n### phase fix\n> fix\n', { judge: async () => { asked++; return false; } });
    expect(r.run.pauseReason?.type).toBe('budget-used');
    expect(asked).toBe(2);
  });
});

describe('`tests pass` means the test command of the playbook', () => {
  it('a passing `npm test` does not end the loop while the real test command fails', async () => {
    const r = await play(head('test: npm run test:all\n') + '## repeat\nid: loop\nuntil: tests pass\nmax: 2\n\n### run `npm test`\n\n### phase fix\n> fix\n', { exits: { 'npm test': 0, 'npm run test:all': 1 } });
    expect(r.turns()).toEqual(['fix', 'fix']);
    expect(r.commands).toEqual(['npm test', 'npm run test:all', 'npm test', 'npm run test:all']);
    expect(r.run.pauseReason).toMatchObject({ type: 'budget-used', stepId: 'loop' });
  });
});

describe('a verify that is blocked', () => {
  const text = head() + '## phase plan\n> plan\n\n## verify\nagainst: plan\n\n## phase ship\n> ship\n';
  it('pauses like a phase does, counts no result, and asks again on Resume', async () => {
    const r = await play(text, { turns: ['plan', 'REINS: blocked: cannot read the files', 'REINS: pass', 'shipped'] });
    expect(r.run.status).toBe('paused');
    expect(r.run.pauseReason).toMatchObject({ type: 'agent-blocked', reason: 'cannot read the files' });
    expect(r.run.getEvents().some((e) => e.type === 'verify_result')).toBe(false);
    r.run.resume();
    await go(r);
    expect(r.run.status).toBe('done');
    expect(r.turns()).toEqual(['plan', 'verify-1', 'verify-1', 'ship']);
    expect(r.run.getEvents().filter((e) => e.type === 'verify_result').map((e) => e.data.pass)).toEqual([true]);
  });
  it('a blocked line quoted from another step is not an answer', async () => {
    const r = await play(text, { turns: ['plan', 'The plan said:\n> REINS: blocked: no key\nREINS: blocked: old\nThat is solved now.\nREINS: pass'] });
    expect(r.run.status).toBe('done');
  });
  it('a reply with no REINS line does not go on: asked once more, then it waits', async () => {
    const r = await play(text, { turns: ['plan', 'looks fine', 'looks fine'] });
    expect(r.run.pauseReason).toMatchObject({ type: 'stop', stepId: 'verify-1' });
  });
});

describe('the last allowed turn', () => {
  const two = (tail = '', budget = 'turns: 2, minutes: 9') => head('', budget) + `## phase a\n> a\n\n## phase b\n> b\n${tail}`;
  it('a run whose last step used it is done', async () => {
    expect((await play(two())).run.status).toBe('done');
    expect((await play(two('\n## end\n'))).run.status).toBe('done');
    expect((await play(two('next: end-1\n\n## phase skipped\n> skipped\n\n## end\n'))).run.status).toBe('done');
  });
  it('a loop whose condition the last turn made true ends, and one that needs another turn pauses', async () => {
    const loop = head('', 'turns: 2, minutes: 9') + '## repeat\nid: loop\nuntil: agent says done\nmax: 9\n\n### phase work\n> work\n';
    expect((await play(loop, { turns: ['no', 'REINS: done'] })).run.status).toBe('done');
    const r = await play(loop, { turns: ['no', 'no', 'REINS: done'] });
    expect(r.run.pauseReason).toEqual({ type: 'run-turn-budget-used' });
    expect(r.turns()).toEqual(['work', 'work']);
  });
  it('a step after the loop that the last turn ended does not start', async () => {
    const r = await play(head('', 'turns: 1, minutes: 9') + '## repeat\nid: loop\nuntil: agent says done\nmax: 9\n\n### phase work\n> work\n\n## run `npm test`\n', { turns: ['REINS: done'] });
    expect(r.run.pauseReason).toEqual({ type: 'run-turn-budget-used' });
    expect(r.commands).toEqual([]);
  });
  it('a run with a step left still pauses, and that step does not start', async () => {
    for (const tail of ['\n## phase c\n> c\n', '\n## run `npm test`\n']) {
      const r = await play(two(tail));
      expect(r.run.pauseReason).toEqual({ type: 'run-turn-budget-used' });
      expect(r.turns()).toEqual(['a', 'b']);
      expect(r.commands).toEqual([]);
    }
  });
});

describe('a loop that is entered again', () => {
  const text = head() + '## repeat\nid: loop\nuntil: `npm run lint` passes\nmax: 3\n\n### phase fix\n> fix\n\n### run `npm run lint`\n\n## verify\non-fail: loop (max 2)\n';
  it('has its whole max for the new visit', async () => {
    // first visit: two failures, then a pass; the verify fails; second visit: one failure, then a pass
    const r = await play(text, { turns: ['f', 'f', 'f', 'REINS: fail: x', 'f', 'f', 'REINS: pass'], exits: { 'npm run lint': [1, 1, 0, 1, 0] } });
    expect(r.run.pauseReason).toBeUndefined();
    expect(r.run.status).toBe('done');
  });
  it('the on-fail max still ends a run whose verify never passes', async () => {
    const r = await play(text, { turns: Array(20).fill('REINS: fail: x'), exits: { 'npm run lint': [1, 1, 0] } });
    expect(r.run.pauseReason?.type).toBe('link-budget-used');
  });
});

describe('a run saved in the middle of a loop', () => {
  it('judges at the end of the pass after a resume too', async () => {
    const text = head() + '## repeat\nid: loop\nuntil: `npm run lint` passes\nmax: 3\n\n### run `npm test`\n\n### phase fix\n> fix\n';
    const a = start(text, { exits: { 'npm test': 1 } });
    while (a.turns().length < 1) await a.run.step();
    const saved = () => JSON.parse(JSON.stringify(a.run.snapshot())) as RunSnapshot;
    const b = await go(start(text, { exits: { 'npm run lint': 0 } }, saved()));
    expect(b.commands).toEqual(['npm run lint']);
    expect(b.run.status).toBe('done');
  });
  it('a new visit of a loop keeps its count over a resume, and a run saved without it still resumes', async () => {
    const text = head() + '## repeat\nid: loop\nuntil: `npm run lint` passes\nmax: 2\n\n### phase fix\n> fix\n\n### run `npm run lint`\n\n## verify\non-fail: loop (max 2)\n';
    const script: Script = { turns: ['f', 'f', 'REINS: fail: x', 'f'], exits: { 'npm run lint': [1, 0, 1] } };
    const a = start(text, script);
    while (a.turns().length < 4) await a.run.step();   // in the second visit, before its first check
    const saved = JSON.parse(JSON.stringify(a.run.snapshot())) as RunSnapshot;
    const b = await go(start(text, { turns: ['f', 'REINS: pass'], exits: { 'npm run lint': [1, 0] } }, saved));
    expect(b.run.status).toBe('done');
    delete (saved as { loopStarts?: unknown }).loopStarts;
    const old = await go(start(text, { turns: ['f', 'REINS: pass'], exits: { 'npm run lint': [1, 0] } }, saved));
    expect(old.run.pauseReason).toMatchObject({ type: 'budget-used', stepId: 'loop' });   // counted as before, and it can go on
    old.run.allowMore(1);
    await go(old);
    expect(old.run.status).toBe('done');
  });
});