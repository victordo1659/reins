// W34 K0b2: the session's goal seam (spec D5). `goal.ts` is mocked (its real body is G1's): the judge's answers are scripted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';

const judge = vi.hoisted(() => ({ answers: [] as unknown[], stalled: false, asked: [] as string[], throws: undefined as Error | undefined }));
vi.mock('../src/goal.js', () => ({
  judgeGoal: async (o: { ask(p: string): Promise<string> }) => {
    judge.asked.push(await o.ask('JUDGE PROMPT'));
    if (judge.throws) throw judge.throws;
    return judge.answers.shift() ?? { verdict: 'done', missing: '' };
  },
  continueText: (_p: unknown, goal: string, missing: string) => `CONTINUE ${goal} / ${missing}`,
  stalled: () => judge.stalled,
  fingerprint: async () => 'print',
  oneLine: (s: string) => s,
  factsOf: () => [],
  callLines: () => [],
  noteResult: () => {},
}));

import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';
import { until } from './helpers.js';
import { bootLoop, cleanup } from './http-helpers.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-goal-'))); tmps.push(d); return d; };
afterEach(async () => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); await cleanup(); });
beforeEach(() => { judge.answers = []; judge.stalled = false; judge.asked = []; judge.throws = undefined; });
vi.setConfig({ testTimeout: 90_000 });

const PACK = { order: 1, judge: 'j', user: 'u', continue: 'c' };

function setup(o: { pack?: boolean } = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  const calls: string[] = [];
  const opens: OpenOptions[] = [];
  const makeEngine: MakeEngine = () => ({
    id: 'fake',
    probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
    open: async (opts) => {
      opens.push(opts);
      const main = opens.length === 1;
      const s: EngineSession = {
        sessionId: `e${opens.length}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        turn: async (t) => {
          if (!main) return { text: 'ASKED', events: [] };
          calls.push(String(t));
          // the engine's done point: each string the host gives is one more user message in the same turn
          for (let next = await opts.onDone?.('reply', new AbortController().signal); next; next = await opts.onDone?.('reply', new AbortController().signal)) calls.push(next);
          return { text: 'ok', events: [] };
        },
      };
      return s;
    },
  });
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true,
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'goal' && o.pack !== false ? [{ manifest: PACK }] : []),
    } as unknown as SessionDeps['agentTools'],
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  const s = openSession(deps, row, true);
  const send = async (text = 'go') => { expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as Record<string, unknown>);
  return { s, store, calls, opens, send, rows };
}

describe('the goal seam in the session', () => {
  it('continues twice, then done: three replies in one turn and three goal_check rows', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.answers = [{ verdict: 'continue', missing: 'tests' }, { verdict: 'continue', missing: 'docs' }, { verdict: 'done', missing: '' }];
    await w.send();
    expect(w.calls).toEqual(['go', 'CONTINUE ship it / tests', 'CONTINUE ship it / docs']);
    expect(w.rows('goal_check')).toEqual([
      { verdict: 'continue', missing: 'tests', round: 1 }, { verdict: 'continue', missing: 'docs', round: 2 }, { verdict: 'done', missing: '', round: 3 },
    ]);
    expect(w.rows('turn_ended')).toHaveLength(1);
  });

  it('no goal: the judge is never asked', async () => {
    const w = setup();
    await w.send();
    expect(judge.asked).toEqual([]);
    expect(w.rows('goal_check')).toEqual([]);
  });

  it('a cleared goal is not judged', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    w.s.setGoal('clear', false);
    await w.send();
    expect(judge.asked).toEqual([]);
  });

  it('a playbook run turn is never judged', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.answers = [{ verdict: 'continue', missing: 'x' }];
    expect(w.s.runPrompt('do the thing')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.opens.length).toBeGreaterThan(0);
    expect(judge.asked).toEqual([]);
    expect(w.rows('goal_check')).toEqual([]);
  });

  it('the judge is asked on a quiet engine that reads no project instruction files', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    await w.send();
    expect(judge.asked).toEqual(['ASKED']);
    expect(w.opens).toHaveLength(2);
    expect(w.opens[0]!.instructions).toBeUndefined();
    expect(w.opens[1]!.instructions).toBe(false);
  });

  it('a stall pauses with words and no continue', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.answers = [{ verdict: 'continue', missing: 'x' }];
    judge.stalled = true;
    await w.send();
    expect(w.calls).toEqual(['go']);
    expect(w.rows('note').some((n) => String(n.text).startsWith('Goal paused: nothing changed'))).toBe(true);
  });

  it('a judge that throws pauses with its words, and the turn ends normally', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.throws = new Error('no key for the judge');
    await w.send();
    expect(w.calls).toEqual(['go']);
    expect(w.rows('note').some((n) => n.text === 'Goal paused: no key for the judge')).toBe(true);
    expect(w.rows('turn_failed')).toEqual([]);
  });

  it('two answers that cannot be read count as continue, the third in a row pauses (spec D5)', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.answers = [{ failed: 'garbage' }, { failed: 'garbage' }, { failed: 'garbage' }];
    await w.send();
    expect(w.calls).toEqual(['go', 'CONTINUE ship it / ', 'CONTINUE ship it / ']);
    expect(w.rows('note').some((n) => String(n.text).includes('could not be read'))).toBe(true);
  });

  it('a readable answer between unreadable ones starts the count again', async () => {
    const w = setup();
    w.s.setGoal('ship it', false);
    judge.answers = [{ failed: 'g' }, { failed: 'g' }, { verdict: 'continue', missing: 'x' }, { failed: 'g' }, { failed: 'g' }];
    await w.send();
    expect(w.calls).toHaveLength(6);
    expect(w.rows('note').some((n) => String(n.text).includes('could not be read'))).toBe(false);
  });

  it('/goal with no text shows the goal and keeps it; /goal clear clears it', async () => {
    const w = setup();
    expect(w.s.setGoal('', false)).toEqual({ ok: true });
    expect(w.rows('note').at(-1)!.text).toMatch(/^No goal is set/);
    w.s.setGoal('ship it', false);
    expect(w.s.setGoal('  ', false)).toEqual({ ok: true });
    expect(w.rows('note').at(-1)).toEqual({ text: 'Goal: ship it' });
    expect(w.rows('goal')).toEqual([{ text: 'ship it' }]);
    await w.send();
    expect(judge.asked).toHaveLength(1);
    w.s.setGoal('Clear', false);
    expect(w.rows('goal').at(-1)).toEqual({ text: '' });
  });

  it('goal.rounds stops the checks', async () => {
    const w = setup();
    w.store.putSetting('goal.rounds', 1);
    w.s.setGoal('ship it', false);
    judge.answers = [{ verdict: 'continue', missing: 'x' }, { verdict: 'continue', missing: 'y' }];
    await w.send();
    expect(w.calls).toEqual(['go', 'CONTINUE ship it / x']);
  });

  it('setGoal with send false logs the row and starts no turn; with send it starts one', async () => {
    const w = setup();
    expect(w.s.setGoal('ship it', false)).toEqual({ ok: true });
    await w.s.idle();
    expect(w.rows('goal')).toEqual([{ text: 'ship it' }]);
    expect(w.calls).toEqual([]);
    expect(w.s.setGoal('ship it again')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.calls[0]).toBe('ship it again');
  });
});

describe('the goal action', () => {
  it('logs the row; send false starts no turn, send true starts one; a bad body is a 400', async () => {
    const w = await bootLoop([{ text: 'done' }]);
    const id = await w.session();
    expect((await w.api('POST', `/api/sessions/${id}/goal`, { body: { text: 'ship it', send: false } })).status).toBe(200);
    expect(w.rows(id, 'goal').map((r) => r.data)).toEqual([{ text: 'ship it' }]);
    expect(w.rows(id, 'message')).toEqual([]);
    expect((await w.api('POST', `/api/sessions/${id}/goal`, { body: { text: '' } })).status).toBe(200); // the palette's `/goal` with no text
    expect(w.rows(id, 'note').at(-1)!.data).toEqual({ text: 'Goal: ship it' });
    expect(w.rows(id, 'goal')).toHaveLength(1);
    expect((await w.api('POST', `/api/sessions/${id}/goal`, { body: { text: 'ship it', send: 'yes' } })).status).toBe(400);
    expect((await w.api('POST', `/api/sessions/${id}/goal`, { body: {} })).status).toBe(400);
    expect((await w.api('POST', `/api/sessions/${id}/goal`, { body: { text: 'ship it' } })).status).toBe(200);
    await until(() => w.rows(id, 'turn_ended').length >= 1, 40_000);
    expect(w.rows(id, 'message').map((r) => (r.data as { text: string }).text)).toEqual(['ship it']);
  });
});
