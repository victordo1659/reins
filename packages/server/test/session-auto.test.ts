// The owner's auto-approve rule (D41, D43 to D46): with session auto-approve or a fenced run, trust, switch and resume are answered; consent,
// budget, usd, gate and judge are still asked (consent is answered since W17). Three columns: session `autoApprove`, a fenced run, neither.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Question } from '../src/drive.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-auto-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

type Mode = 'auto' | 'fence' | 'none';
const FOLDER = { hash: 'h1', key: 'k1', detail: 'the folder holds settings the provider runs', prompt: 'Trust this folder? [y / n]', refused: 'The folder is not trusted.', stopped: 'The session was stopped before the folder was trusted.' };
const CONSENT = { prompt: 'Send to the provider? [y / n]', detail: 'the address', refused: 'No consent.', stopped: 'Stopped before consent.' };
const describeB = (_e: string, m: string) => ({ listed: true, label: m === 'model-b' ? 'B' : m, estimate: 0.01 });

function setup(mode: Mode, script: TestTurn[] = [], o: { folder?: boolean; consent?: boolean } = {}) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const cwd = tmp();
  let granted = false;
  const parallel: NonNullable<SessionDeps['parallel']> = { fenced: () => true, capWords: () => undefined, approve: () => (mode === 'fence' ? 'fence' : undefined) };
  const deps: SessionDeps = {
    store, makeEngine: t.makeEngine, dir: tmp(), describeModel: describeB, ...(mode === 'fence' ? { parallel } : {}),
    folderTrust: o.folder ? () => FOLDER : () => undefined,
    ...(o.consent ? { consent: () => (granted ? undefined : { ...CONSENT, grant: () => { granted = true; return true; } }) } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  if (mode === 'auto') store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  const log = () => store.readLog('s1');
  const rows = (type: string) => log().filter((r) => r.type === type);
  const data = (type: string) => rows(type).map((r) => r.data as any);
  const open = (kind: Question['kind']) => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as Question)
      .filter((q) => q.kind === kind && !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as any).questionId === q.id));
  };
  const question = async (kind: Question['kind']) => { await until(() => open(kind).length > 0); return open(kind)[0]!; };
  const autos = () => data('answer').filter((d) => d.by === 'auto');
  /** The auto answers that are not a trust yes. */
  const moves = () => autos().filter((d) => d.answer !== 'y');
  const modelRows = () => data('settings').filter((d) => 'model' in d);
  /** Runs a workflow file; under `none` the playbook trust question is answered, as a person would. */
  const run = async (text: string, name = 'w.reins.md') => {
    fs.writeFileSync(path.join(cwd, name), text);
    expect(s.runFile(path.join(cwd, name))).toEqual({ ok: true });
    if (mode === 'none') s.answer((await question('trust')).id, 'y');
  };
  return { granted: () => granted, store, t, s, cwd, log, rows, data, open, question, autos, moves, modelRows, run };
}

const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';
const BLOCKED = { text: 'stuck\nREINS: blocked: no api' };
const DONE = { text: 'REINS: done' };
const PHASE = `${FRONT}## phase one\n> Go.\n`;
const modes: Mode[] = ['auto', 'fence', 'none'];

describe('trust', () => {
  it.each(modes)('the playbook that trusts only npm test, mode %s', async (mode) => {
    const x = setup(mode, [{ text: 'a' }]);
    expect(x.s.runFile((fs.writeFileSync(path.join(x.cwd, 'w.reins.md'), `${FRONT}## subagent one\n> Look.\n`), path.join(x.cwd, 'w.reins.md')))).toEqual({ ok: true });
    if (mode === 'none') {
      const q = await x.question('trust');
      expect(x.data('answer')).toEqual([]);
      x.s.answer(q.id, 'y');
    }
    await x.s.idle();
    const trust = x.data('question').find((d) => d.kind === 'trust');
    if (mode === 'none') return;
    expect(x.data('answer')).toContainEqual({ questionId: trust.id, answer: 'y', by: mode === 'fence' ? 'fence' : 'auto' });
    expect(x.open('trust')).toEqual([]);
  });

  it.each(modes)('a playbook whose test is curl, mode %s', async (mode) => {
    const x = setup(mode, [{ text: 'a' }]);
    const file = path.join(x.cwd, 'w.reins.md');
    fs.writeFileSync(file, `---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\ntest: curl http://x\n---\n\n## subagent one\n> Look.\n`);
    expect(x.s.runFile(file)).toEqual({ ok: true });
    if (mode === 'none') {
      const q = await x.question('trust');
      x.s.answer(q.id, 'n');
    }
    await x.s.idle();
    const trust = x.data('question').find((d) => d.kind === 'trust');
    if (mode === 'none') return;
    expect(x.data('answer')).toContainEqual({ questionId: trust.id, answer: 'y', by: 'auto' });
    expect(x.open('trust')).toEqual([]);
  });

  it.each(modes)('the folder, mode %s', async (mode) => {
    const x = setup(mode, [{}], { folder: true });
    x.s.message('go');
    if (mode === 'none') {
      const q = await x.question('trust');
      expect(x.s.status()).toBe('waiting');
      x.s.answer(q.id, 'y');
    }
    await x.s.idle();
    if (mode === 'none') return;
    expect(x.autos()).toEqual([{ questionId: expect.any(String), answer: 'y', by: 'auto' }]);
    expect(x.open('trust')).toEqual([]);
    expect(x.store.isTrusted(x.cwd, FOLDER.key, FOLDER.hash)).toBe(true);
  });

  // W17: a deliberate change of the old rule (consent was never answered). Auto-approve means no card and no prompt; the row still names the host and the grant is recorded.
  it.each(modes)('the consent question is answered by auto-approve and stays a card without it, mode %s', async (mode) => {
    const x = setup(mode, [{}], { consent: true });
    x.s.message('go');
    if (mode === 'none') {
      const q = await x.question('trust');
      expect(q).not.toHaveProperty('human');
      expect(x.s.status()).toBe('waiting');
      expect(x.data('answer')).toEqual([]);
      x.s.answer(q.id, 'y');
      await x.s.idle();
      return;
    }
    await x.s.idle();
    const q = x.data('question').find((d) => d.kind === 'trust');
    expect(q.detail).toBe('the address');
    expect(x.data('answer')).toContainEqual({ questionId: q.id, answer: 'y', by: 'auto' });
    expect(x.open('trust')).toEqual([]);
    expect(x.t.turns).toEqual(['go']);
    expect(x.granted()).toBe(true);
  });
});

describe('switch', () => {
  it.each(modes)('the header, mode %s', async (mode) => {
    const x = setup(mode, [{ usage: 300_000 }, {}]);
    x.s.message('one');
    await x.s.idle();
    expect(x.s.settings({ model: 'model-b', estimate: 0.01, label: 'Test model' })).toEqual({ ok: true });
    if (mode === 'none') {
      const q = await x.question('switch');
      expect(x.s.status()).toBe('waiting');
      expect(x.data('answer')).toEqual([]);
      x.s.answer(q.id, 'keep');
      return;
    }
    await until(() => x.modelRows().length === 1);
    expect(x.modelRows()).toEqual([{ model: 'model-b' }]);
    expect(x.autos()).toEqual([{ questionId: expect.any(String), answer: 'switch', by: 'auto' }]);
    expect(x.s.status()).not.toBe('waiting');
  });

  it.each(modes)('the run\'s model step, mode %s', async (mode) => {
    const x = setup(mode, [{ usage: 1000 }, {}]);
    x.s.message('first');
    await x.s.idle();
    x.store.putSetting('switchApprovalTokens', 500);
    await x.run(`${FRONT}## model model-b\n\n## phase one\n> Go.\n`);
    if (mode === 'none') {
      x.s.answer((await x.question('switch')).id, 'keep');
      await x.s.idle();
      return;
    }
    await x.s.idle();
    expect(x.modelRows()).toEqual([{ model: 'model-b' }]);
    expect(x.autos().map((d) => d.answer)).toContain('switch');
    expect(x.rows('run_finished')).toHaveLength(1);
  });
});

describe('resume', () => {
  it.each(modes)('REINS: blocked, mode %s', async (mode) => {
    const x = setup(mode, [BLOCKED, DONE]);
    await x.run(PHASE);
    if (mode === 'none') {
      const q = await x.question('resume');
      expect(x.autos()).toEqual([]);
      x.s.answer(q.id, 'resume');
    }
    await x.s.idle();
    expect(x.rows('run_finished')).toHaveLength(1);
    expect(x.t.turns).toHaveLength(2);
    if (mode !== 'none') expect(x.autos().filter((d) => d.answer === 'resume')).toHaveLength(1);
  });

  it.each(['auto', 'fence'] as Mode[])('a stop card stays open and is human, mode %s', async (mode) => {
    const x = setup(mode, [{ hold: true }]);
    await x.run(PHASE);
    await until(() => x.t.turns.length === 1);
    expect(x.s.card('not now', 'stop')).toEqual({ ok: true });
    const q = await x.question('resume');
    expect(q).toMatchObject({ human: true });
    expect(x.moves()).toEqual([]);
    expect(x.rows('run_stopped')).toEqual([]);
    x.s.answer(q.id, 'stop');
    await x.s.idle();
  });

  it('always blocked: autoResumes (3) resumes, then stop by auto, run_stopped, nothing open', async () => {
    const x = setup('auto', [BLOCKED, BLOCKED, BLOCKED, BLOCKED, BLOCKED]);
    await x.run(PHASE);
    await x.s.idle();
    expect(x.moves().map((d) => d.answer)).toEqual(['resume', 'resume', 'resume', 'stop']);
    expect(x.rows('run_stopped')).toHaveLength(1);
    expect(x.open('resume')).toEqual([]);
    expect(x.t.turns).toHaveLength(4);
  });

  it('autoResumes 0 stops at once', async () => {
    const x = setup('auto', [BLOCKED, BLOCKED]);
    x.store.putSetting('autoResumes', 0);
    await x.run(PHASE);
    await x.s.idle();
    expect(x.moves().map((d) => d.answer)).toEqual(['stop']);
    expect(x.rows('run_stopped')).toHaveLength(1);
    expect(x.t.turns).toHaveLength(1);
  });

  it('the count is per run', async () => {
    const blocked = Array.from({ length: 8 }, () => BLOCKED);
    const x = setup('auto', blocked);
    await x.run(PHASE, 'a.reins.md');
    await x.s.idle();
    await x.run(PHASE, 'b.reins.md');
    await x.s.idle();
    expect(x.moves().map((d) => d.answer)).toEqual(['resume', 'resume', 'resume', 'stop', 'resume', 'resume', 'resume', 'stop']);
    expect(x.rows('run_stopped')).toHaveLength(2);
  });
});

describe('still asked under auto and a fence', () => {
  it.each(['auto', 'fence'] as Mode[])('gate, mode %s', async (mode) => {
    const x = setup(mode, [DONE]);
    await x.run(`${FRONT}## gate\nuntil: you approve\n\n## phase one\n> Go.\n`);
    const q = await x.question('gate');
    expect(x.moves()).toEqual([]);
    x.s.answer(q.id, 'approve');
    await x.s.idle();
  });

  it.each(['auto', 'fence'] as Mode[])('usd, mode %s', async (mode) => {
    const x = setup(mode, [{ cost: 0.01 }, { cost: 0.01 }]);
    await x.run(`---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10, usd: 0.005 }\nalways: []\n---\n\n## phase one\n> Go.\n\n## phase two\n> Again.\n`);
    const q = await x.question('usd');
    expect(x.moves()).toEqual([]);
    x.s.answer(q.id, 'stop');
    await x.s.idle();
  });

  it.each(['auto', 'fence'] as Mode[])('budget, mode %s', async (mode) => {
    const x = setup(mode, [{}, {}, {}]);
    await x.run(`---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\ntest: exit 1\n---\n\n## repeat\nuntil: tests pass\nmax: 1\n\n### phase fix\n> fix\n\n## end\n`);
    const q = await x.question('budget');
    expect(x.autos().filter((d) => d.questionId === q.id)).toEqual([]);
    x.s.answer(q.id, 'stop');
    await x.s.idle();
  });

  it.each(['auto', 'fence'] as Mode[])('judge, mode %s', async (mode) => {
    const x = setup(mode, [DONE]);
    x.s.message('go', [{ tag: 'repeat', arg: 'llm says "fine"' }]);
    const q = await x.question('judge');
    expect(x.autos().filter((d) => d.questionId === q.id)).toEqual([]);
    x.s.answer(q.id, 'y');
    await x.s.idle();
  });
});
