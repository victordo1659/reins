// W34 G1: the goal loop in the session with the real `goal.ts` and the real pack words; the engines are fake, the judge's answers are scripted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineEvent, EngineSession, OpenOptions } from '@reins/core';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';
import { cleanup } from './http-helpers.js';

usePack();

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/mods/goal-default/mod.json'), 'utf8')) as Record<string, unknown>;
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-goal-'))); tmps.push(d); return d; };
afterEach(async () => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); await cleanup(); });
vi.setConfig({ testTimeout: 90_000 });

const J = (verdict: string, missing = '') => JSON.stringify({ verdict, missing });

/** `answers`: what each judge call says (the last one repeats); a function runs instead and may wait. */
function setup(answers: Array<string | (() => Promise<string>)>, extra: Partial<SessionDeps> = {}, during: EngineEvent[] = []) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const calls: string[] = [];
  const judged: string[] = [];
  const opens: OpenOptions[] = [];
  let ctl = new AbortController();   // the signal the fake engine gives onDone
  const makeEngine: MakeEngine = (a) => ({
    id: 'fake',
    probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
    open: async (opts) => {
      opens.push(opts);
      const main = opens.length === 1;
      const s: EngineSession = {
        sessionId: `e${opens.length}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        turn: async (t) => {
          if (!main) {
            judged.push(String(t));
            const a = answers.length > 1 ? answers.shift()! : answers[0]!;
            return { text: typeof a === 'string' ? a : await a(), events: [] };
          }
          calls.push(String(t));
          ctl = new AbortController();
          for (const e of during) a.onLive(e);
          for (let next = await opts.onDone?.('reply', ctl.signal); next; next = await opts.onDone?.('reply', ctl.signal)) calls.push(next);
          return { text: 'ok', events: [] };
        },
      };
      return s;
    },
  });
  const deps: SessionDeps = {
    store, makeEngine, dir: tmp(), env: () => ({ ...process.env }), priced: () => true,
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'goal' ? [{ manifest: PACK }] : []),
    } as unknown as SessionDeps['agentTools'],
    ...extra,
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const send = async () => { expect(s.message('go')).toEqual({ ok: true }); await s.idle(); };
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as Record<string, unknown>);
  const notes = () => rows('note').map((n) => String(n.text));
  return { s, store, calls, judged, send, rows, notes, abort: () => ctl.abort() };
}

describe('the goal loop with the real judge', () => {
  it('continue twice then done: the continue text holds "The judge said" and the judge got the goal', async () => {
    const w = setup([J('continue', 'tests'), J('continue', 'docs'), J('done')]);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toHaveLength(3);
    expect(w.calls[1]).toContain('The judge said this is not done yet: "tests"');
    expect(w.calls[2]).toContain('"docs"');
    expect(w.judged).toHaveLength(3);
    expect(w.judged[0]).toContain('ship it');
    expect(w.rows('goal_check').map((r) => r.verdict)).toEqual(['continue', 'continue', 'done']);
  });

  it('a background job that is still running does not skip the judge (P2)', async () => {
    const w = setup([J('done')], { background: { forChat: () => ({ list: () => [{ id: 'b1', state: 'running' }], stop: () => true }) } as unknown as SessionDeps['background'] });
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.rows('goal_check').map((r) => r.verdict)).toEqual(['done']);
    await w.s.close();
  });

  it('blocked ends the loop', async () => {
    const w = setup([J('blocked', 'needs a key')]);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toEqual(['go']);
    expect(w.rows('goal_check')).toEqual([{ verdict: 'blocked', missing: 'needs a key', round: 1 }]);
  });

  it('the judge prompt holds the keep guard row, not only the reply (F3)', async () => {
    const w = setup([J('continue', 'x'), J('done')]);
    w.s.setGoal('ship it', false);
    w.store.appendLog('s1', { type: 'engine', data: { type: 'hook', event: 'keep-guard', tool: 'Bash', decision: 'changed', reason: 'You replaced ./executable, the reference you cannot read; it is gone.' } });
    await w.send();
    expect(w.judged[0]).toContain('keep-guard changed: You replaced ./executable, the reference you cannot read; it is gone.');
    expect(w.judged[1]).not.toContain('it is gone.');   // only the rows since the last check
  });

  it('the judge sees that a command failed, with the end of its output and no key in it', async () => {
    const redactor = { redact: (t: string) => t.replaceAll('sk-live-1', '[hidden]'), has: () => false } as unknown as NonNullable<SessionDeps['redactor']>;
    const w = setup([J('continue', 'x'), J('done')], { redactor }, [
      { type: 'tool_call', tool: 'Bash', input: { command: 'npm test' }, id: 'c1' }, { type: 'tool_call', tool: 'Read', input: { file_path: 'a' }, id: 'c2' },
      { type: 'tool_result', tool: 'Read', output: 'fine', id: 'c2' }, { type: 'tool_result', tool: 'Bash', output: 'key sk-live-1\n3 tests failed\nexit 1', id: 'c1', error: true },
    ]);
    w.s.setGoal('make the tests pass', false);
    await w.send();
    expect(w.judged[0]).toContain('Bash: {"command":"npm test"} -> failed, its output ends with "key [hidden]\\n3 tests failed\\nexit 1"');
    expect(w.judged[0]).toContain('Read: {"file_path":"a"} -> ok');
    expect(w.judged[1]).not.toContain('3 tests failed');   // only the calls since the last check
  });

  it('after blocked, a wake turn runs without the judge until the user says go on (F3)', async () => {
    const w = setup([J('blocked', 'needs a key'), J('done')]);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.rows('goal_check')).toHaveLength(1);
    expect(w.s.message('[Reins: background job b1 ended]', [], 'reins')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.rows('goal_check')).toHaveLength(1);
    await w.send();   // the user's own message
    expect(w.rows('goal_check').map((r) => r.verdict)).toEqual(['blocked', 'done']);
  });

  it('3 checks with no file change pause, even when the missing words differ', async () => {
    const w = setup([J('continue', 'a'), J('continue', 'b'), J('continue', 'c'), J('continue', 'd')]);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toHaveLength(3);   // go, then two continues; the third check pauses
    expect(w.notes().some((n) => n.startsWith('Goal paused: nothing changed in the files over the last 3 checks'))).toBe(true);
  });

  it('goal.rounds = 1 stops after one continue', async () => {
    const w = setup([J('continue', 'x')]);
    w.store.putSetting('goal.rounds', 1);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toHaveLength(2);
  });

  it('rounds used up: one note says so, and a message of the user starts them anew', async () => {
    const w = setup([J('continue', 'x'), J('done')]);
    w.store.putSetting('goal.rounds', 1);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.notes().filter((n) => n.startsWith('Goal paused: it used its 1 round.'))).toHaveLength(1);
    await w.send();
    expect(w.rows('goal_check').map((r) => r.verdict)).toEqual(['continue', 'done']);
  });

  it('a judge answer that is not JSON counts as continue twice, and pauses the third time (spec D5)', async () => {
    const w = setup(['hmm', 'hmm', 'hmm']);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toHaveLength(3);
    expect(w.notes().some((n) => n.includes('could not be read'))).toBe(true);
  });

  it('a judge that throws pauses with its words and the turn ends normally', async () => {
    const w = setup([async () => { throw new Error('no key for the judge'); }]);
    w.s.setGoal('ship it', false);
    await w.send();
    expect(w.calls).toEqual(['go']);
    expect(w.notes()).toContain('Goal paused: no key for the judge');
    expect(w.rows('turn_failed')).toEqual([]);
  });

  it('a Stop during the judge call ends with no continue', async () => {
    let release!: () => void;
    const w = setup([() => new Promise<string>((r) => { release = () => r(J('continue', 'more')); })]);
    w.s.setGoal('ship it', false);
    expect(w.s.message('go')).toEqual({ ok: true });
    while (!w.judged.length) await new Promise((r) => setTimeout(r, 10));
    w.abort();
    release();
    await w.s.idle();
    expect(w.calls).toEqual(['go']);
    expect(w.rows('goal_check')).toEqual([]);
  });
});
