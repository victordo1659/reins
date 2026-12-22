// W33 J3: reins_helpers with `background: true`. A scripted engine stands in for the loop (as `session-helpers.test.ts`); the children wait at a gate the test opens.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTool, type EngineSession } from '@reins/core';
import { createBackground } from '../src/background.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { wakeText } from '../src/server.js';
import { openStore } from '../src/store.js';

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-hb-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);
const TASKS = [
  { name: 'cat', prompt: 'Write cat.', files: ['src/cat.rs'] },
  { name: 'sort', prompt: 'Write sort.', files: ['src/sort.rs'] },
];

async function setup() {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  store.putSetting('autoApprove', true);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: Array<{ policy(): import('@reins/core').Policy; onAgentTool?: (n: string, i: unknown) => Promise<string | { text: string }> }> = [];
  const gates: Array<() => void> = [];
  const closed: number[] = [];
  const knobs = { crash: false, ended: [] as import('../src/background.js').BgItem[] };
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts as never);
        let release: () => void = () => {};
        const gate = new Promise<void>((r) => { release = r; });
        if (k > 0) gates.push(release);
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} },
          close: async () => { if (k > 0) closed.push(k); release(); },
          turn: async () => {
            if (k === 0) { await inTurn.shift()?.(); return { text: 'ok', events: [], cost: 0.01 }; }
            await gate;
            if (knobs.crash) throw new Error('the model said no (boom)');
            return { text: `done ${k}`, events: [], cost: 0.02 };
          },
        };
        return s;
      },
    };
  };
  const inTurn: Array<() => Promise<void>> = [];
  const background = createBackground({ log: (sid, type, data) => { store.appendLog(sid, { type, data }); }, onEnd: (item) => { knobs.ended.push(item); } });
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true, background,
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
    },
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const message = async (f: () => Promise<void> = async () => {}) => { inTurn.push(f); expect(s.message('go')).toEqual({ ok: true }); await s.idle(); };
  const helpers = async (input: unknown): Promise<string> => {
    expect((await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' })).behavior).toBe('allow');
    return textOf(await opens[0]!.onAgentTool!('reins_helpers', input));
  };
  const turnEnded = () => store.readLog('s1').filter((r) => r.type === 'turn_ended').map((r) => (r.data as { cost?: number }).cost);
  const ended = () => vi.waitFor(() => expect(background.list('s1').every((i) => i.endedAt !== undefined)).toBe(true));
  return { s, store, cwd, made, opens, gates, closed, message, helpers, turnEnded, background, ended, knobs };
}

describe('reins_helpers in the background', () => {
  it('returns before a helper finishes; the item ends with the handback, the cost is on bg_ended, and no turn_ended carries it', async () => {
    const w = await setup();
    let text = '';
    await w.message(async () => { text = await w.helpers({ tasks: TASKS, background: true }); });
    expect(text).toBe('Started 2 helpers in the background as b1.');
    expect(w.background.count('s1')).toBe(1);   // the parent's turn is over; the helpers still run
    expect(w.turnEnded()).toEqual([0.01]);
    w.gates.forEach((g) => g());
    await w.ended();
    const item = w.background.list('s1')[0]!;
    expect(item.kind).toBe('helpers');
    expect(item.cost).toBeCloseTo(0.04);
    const log = fs.readFileSync(item.log, 'utf8');
    expect(log).toContain('Result of subagent "cat"');
    expect(log).toContain('done 1');
    const row = w.store.readLog('s1').find((r) => r.type === 'bg_ended');
    expect((row?.data as { cost?: number }).cost).toBeCloseTo(0.04);
    expect(w.turnEnded()).toEqual([0.01]);   // nothing was logged for the helpers outside a turn
    await w.message();
    expect(w.turnEnded()).toEqual([0.01, 0.01]);   // and the next turn did not fold their cost in
  });

  // W49 T9: a helper that crashes after the turn ended is told: the item ends as failed with the error, the chat gets a row, and the wake message says it.
  it('a helper that crashes after the turn ended: the item says why, the chat has a row, and the wake carries the error', async () => {
    const w = await setup();
    w.knobs.crash = true;
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    expect(w.turnEnded()).toEqual([0.01]);
    w.gates.forEach((g) => g());
    await w.ended();
    const item = w.knobs.ended[0]!;
    expect(item.why).toMatch(/helper failed.*boom/);
    const rows = w.store.readLog('s1').filter((r) => r.type === 'watch').map((r) => r.data as { kind: string; what: string; last?: string });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'died', what: 'Background helpers b1' });
    expect(rows[0]!.last).toContain('boom');
    const wake = wakeText([item], () => '', (i) => fs.readFileSync(i.log, 'utf8'));
    expect(wake).toMatch(/^\[Reins: background helpers b1 failed/);
    expect(wake).toContain('boom');
    // W58: a failed helper's own note does not say "done".
    const notes = w.store.readLog('s1').filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text).filter((t) => /^Helper \d \(/.test(t) && !t.includes('started'));
    expect(notes.sort()).toEqual(['Helper 1 (cat) did not finish: the model said no (boom).', 'Helper 2 (sort) did not finish: the model said no (boom).']);
  });

  it('answers that cannot be saved end the item as failed, with the why, in the chat and the wake', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    const log = w.background.list('s1')[0]!.log;
    fs.rmSync(log, { force: true });
    fs.mkdirSync(log);   // nothing can be appended to a folder
    w.gates.forEach((g) => g());
    await w.ended();
    const item = w.knobs.ended[0]!;
    expect(item.failed).toBe(true);
    expect(item.why).toMatch(/^the answers could not be saved: ./);
    expect(w.store.readLog('s1').filter((r) => r.type === 'watch')).toHaveLength(1);
    expect(wakeText([item], () => '', () => '')).toContain('could not be saved');
  });

  it('refuses the parent\'s Edit of a helper\'s file while the set runs, and allows it after', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    const edit = (f: string) => checkTool(w.opens[0]!.policy(), 'Edit', { file_path: path.join(w.cwd, f) }, w.cwd);
    expect(edit('src/cat.rs')).toBe('Helper cat owns src/cat.rs until it ends.');
    expect(edit('src/sort.rs')).toBe('Helper sort owns src/sort.rs until it ends.');
    expect(edit('src/other.rs')).toBeNull();
    w.gates.forEach((g) => g());
    await w.ended();
    expect(edit('src/cat.rs')).toBeNull();
  });

  it('a helper\'s card stays open after the parent\'s turn ended and a second turn began, and answering it runs the tool', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    w.store.putSetting('autoApprove', false);
    const d = w.made[1]!.onApprove({ tool: 'Write', input: { file_path: path.join(w.cwd, 'src', 'cat.rs') } });
    expect(w.s.open()).toHaveLength(1);
    await w.message();   // a second parent turn starts and ends
    expect(w.s.open()).toHaveLength(1);
    const qid = w.s.open()[0]!.id;
    expect(w.s.answer(qid, 'y')).toEqual({ ok: true });
    expect((await d).behavior).toBe('allow');
    const q = w.store.readLog('s1').find((r) => r.type === 'question');
    expect(q?.runId).toBeUndefined();   // it belongs to the item, not to a run
    w.gates.forEach((g) => g());
    await w.ended();
  });

  it('stopping the item closes its cards and ends it; a Stop of the chat does not stop it', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    w.store.putSetting('autoApprove', false);
    const d = w.made[1]!.onApprove({ tool: 'Write', input: { file_path: path.join(w.cwd, 'src', 'cat.rs') } });
    w.s.card('', 'stop');
    expect(w.background.count('s1')).toBe(1);
    expect(w.s.open()).toHaveLength(1);
    expect(w.background.stop('b1', 'person')).toBe(true);
    expect((await d).behavior).toBe('deny');
    expect(w.s.open()).toHaveLength(0);
    await w.ended();
    expect(w.background.list('s1')[0]!.why).toBe('stopped');
  });

  it('closing the chat stops the helpers', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    await w.s.close();
    await w.ended();
    expect([...new Set(w.closed)].sort()).toEqual([1, 2]);
    expect(w.background.list('s1')[0]!.stoppedBy).toBe('close');
  });

  it('closing the chat also stops its shell items, and leaves another chat\'s alone', async () => {
    const w = await setup();
    await w.message();
    const mine = w.background.forChat('s1').start({ kind: 'shell', name: 'dev', cwd: w.cwd, outDir: path.join(w.cwd, 'out') });
    const other = w.background.forChat('s2').start({ kind: 'shell', name: 'dev', cwd: w.cwd, outDir: path.join(w.cwd, 'out') });
    await w.s.close();
    const by = (id: string) => w.background.list().find((i) => i.id === id)!;
    expect(by(mine.id).stoppedBy).toBe('close');
    expect(by(mine.id).endedAt).toBeDefined();
    expect(by(other.id).endedAt).toBeUndefined();
  });

  it('the item\'s last line shows its helpers as they finish', async () => {
    const w = await setup();
    const lastLine = () => w.background.forChat('s1').list()[0]!.lastLine;
    await w.message(async () => { await w.helpers({ tasks: TASKS, background: true }); });
    expect(lastLine()).toBe('2 helpers started.');
    w.gates[0]!();
    await vi.waitFor(() => expect(lastLine()).toMatch(/^Helper \d \((cat|sort)\) done, \$0\.02\.$/));
    w.gates.forEach((g) => g());
    await w.ended();
  });
});
