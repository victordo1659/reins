// W12 item 1: the per-chat dollar limit. Every model call of a chat goes through capCheck, so one question holds a plain chat, a run, a compaction and a subagent turn.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore, type LogRow } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-chatcap-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

const STOP_WORDS = (limit: string) => `Stopped at this chat's $${limit} limit. Send a message and answer allow $<amount> more to go on.`;

/** `cap`: the chatCapUsd setting (default 2 when not given). */
function setup(script: TestTurn[], cap?: number, deps: Partial<SessionDeps> = {}) {
  const store = openStore(':memory:');
  if (cap !== undefined) store.putSetting('chatCapUsd', cap);
  const t = testEngine(script);
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  const seen: LogRow[] = [];
  const s = openSession({ store, makeEngine: t.makeEngine, folderTrust: t.folderTrust, dir: tmp(), onRow: (r) => seen.push(r), ...deps }, row, true);
  const log = () => store.readLog('s1');
  const open = () => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as { id: string; kind: string; prompt: string; detail?: string })
      .filter((q) => !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as { questionId: string }).questionId === q.id));
  };
  const question = async (kind: string) => { await until(() => open().some((q) => q.kind === kind)); return open().find((q) => q.kind === kind)!; };
  const ends = () => log().filter((r) => r.type === 'turn_ended').length;
  const failed = () => log().filter((r) => r.type === 'turn_failed').map((r) => (r.data as { error: string }).error);
  const capRows = () => log().filter((r) => r.type === 'settings' && typeof (r.data as { capUsd?: unknown }).capUsd === 'number').map((r) => (r.data as { capUsd: number }).capUsd);
  /** Sends a message and waits for the job to end or for a question to open. */
  const say = async (text: string) => { const n = ends() + failed().length; expect(s.message(text)).toEqual({ ok: true }); await until(() => ends() + failed().length > n || open().some((q) => q.kind === 'usd')); };
  const playbook = (front: string, body: string) => {
    const file = path.join(cwd, 'w.reins.md');
    fs.writeFileSync(file, `---\nreins: 1\nname: w\nbudget: { ${front} }\nalways: []\n---\n\n${body}\n`);
    return file;
  };
  const runFile = async (file: string) => { expect(s.runFile(file)).toEqual({ ok: true }); s.answer((await question('trust')).id, 'y'); };
  return { store, t, s, log, open, question, ends, failed, capRows, say, playbook, runFile, seen };
}

describe('the per-chat limit', () => {
  it('turn 1 runs; message 2 asks with the spent and limit words and makes no second engine call', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.3);
    await x.say('one');
    expect(x.t.turns).toHaveLength(1);
    await x.say('two');
    const q = await x.question('usd');
    expect(q.prompt).toBe('allow $<amount> more / stop');
    expect(q.detail).toBe('This chat has spent $0.40 of its $0.30 limit, so Reins paused before the next AI call.');
    expect(x.s.status()).toBe('waiting');
    expect(x.t.turns).toHaveLength(1);   // the call was held: the engine was asked once
  });

  it('allow $5 more: the turn runs and a settings row holds the new limit; stop: the exact words', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }, { cost: 0.4 }], 0.3);
    await x.say('one');
    await x.say('two');
    x.s.answer((await x.question('usd')).id, 'allow $5 more');
    await until(() => x.ends() === 2);
    expect(x.t.turns).toHaveLength(2);
    expect(x.capRows()).toEqual([5.4]);   // 5 more from what was spent (0.40, over the 0.30), not from the old limit
    const y = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.3);
    await y.say('one');
    await y.say('two');
    y.s.answer((await y.question('usd')).id, 'stop');
    await until(() => y.failed().length === 1);
    expect(y.failed()).toEqual([STOP_WORDS('0.30')]);
    expect(y.t.turns).toHaveLength(1);
    expect(y.capRows()).toEqual([]);
  });

  it('overshoot: $0.40 spent over a $0.30 limit, allow $1 more leaves $1 of room (limit 1.40)', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.01 }], 0.3);
    await x.say('one');
    await x.say('two');
    x.s.answer((await x.question('usd')).id, 'allow $1 more');
    await until(() => x.ends() === 2);
    expect(x.capRows()).toEqual([1.4]);
  });

  it('an answer that is not allowed or stop is asked again, with the hint', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.01 }], 0.3);
    await x.say('one');
    await x.say('two');
    const q = await x.question('usd');
    x.s.answer(q.id, 'maybe');
    await until(() => x.open().some((o) => o.kind === 'usd' && o.id !== q.id));
    expect(x.log().some((r) => r.type === 'say' && String((r.data as { text: string }).text).includes('allow $0.50'))).toBe(true);
    x.s.answer((await x.question('usd')).id, 'stop');
    await until(() => x.failed().length === 1);
  });

  it('chatCapUsd 0: no limit, no question', async () => {
    const x = setup([{ cost: 5 }, { cost: 5 }, { cost: 5 }], 0);
    await x.say('one');
    await x.say('two');
    await x.say('three');
    expect(x.t.turns).toHaveLength(3);
    expect(x.open()).toEqual([]);
  });

  it('the default is no limit: a $50 turn is followed by the next turn, no question', async () => {
    const x = setup([{ cost: 50 }, {}]);
    await x.say('one');
    await x.say('two');
    expect(x.ends()).toBe(2);
    expect(x.open().some((q) => q.kind === 'usd')).toBe(false);
  });

  it('a cap the user set still asks: $2 set, a $2.50 turn is followed by a question', async () => {
    const x = setup([{ cost: 2.5 }, {}], 2);
    await x.say('one');
    await x.say('two');
    expect((await x.question('usd')).detail).toBe('This chat has spent $2.50 of its $2.00 limit, so Reins paused before the next AI call.');
  });

  it('capUsd from the settings action wins over the setting, both ways', async () => {
    const low = setup([{ cost: 0.4 }, {}], 100);
    expect(low.s.settings({ capUsd: 0.1 })).toEqual({ ok: true });
    await low.say('one');
    await low.say('two');
    await low.question('usd');
    const high = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.1);
    expect(high.s.settings({ capUsd: 100 })).toEqual({ ok: true });
    await high.say('one');
    await high.say('two');
    expect(high.open()).toEqual([]);
    expect(high.t.turns).toHaveLength(2);
  });

  it('a run with no run budget is held by the chat limit; stop ends it with no resume / stop question after', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.3);
    await x.runFile(x.playbook('turns: 10, minutes: 10', '## phase one\n> Go.\n\n## phase two\n> Again.'));
    const q = await x.question('usd');
    expect(x.t.turns).toHaveLength(1);
    x.s.answer(q.id, 'stop');
    await x.s.idle();
    expect(x.log().filter((r) => r.type === 'question').map((r) => (r.data as { kind: string }).kind)).not.toContain('resume');
    expect(x.s.status()).toBe('idle');
    expect(x.t.turns).toHaveLength(1);
  });

  it('a run with its own usd budget above the chat limit runs to its own budget', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.3);
    await x.runFile(x.playbook('turns: 10, minutes: 10, usd: 10', '## phase one\n> Go.\n\n## phase two\n> Again.'));
    await x.s.idle();
    expect(x.t.turns).toHaveLength(2);
    expect(x.log().some((r) => r.type === 'question' && (r.data as { kind: string }).kind === 'usd')).toBe(false);
  });

  it('a block usd slice does not free a run that has no run budget: still held at $0.01', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }, { cost: 0.4 }], 0.01);
    await x.runFile(x.playbook('turns: 10, minutes: 10', '## model m\nusd: 10\n\n## phase one\n> Go.\n\n## phase two\n> Again.'));
    const q = await x.question('usd');
    expect(q.detail).toContain('limit');
    x.s.answer(q.id, 'stop');
    await x.s.idle();
  });

  it('a parallel task is not held by the chat limit (its run cap only)', async () => {
    const x = setup([{ cost: 0.4 }, { cost: 0.4 }], 0.3, { parallel: { fenced: () => true, capWords: () => undefined } });
    await x.say('one');
    await x.say('two');
    expect(x.t.turns).toHaveLength(2);
    expect(x.open()).toEqual([]);
  });

  it('auto-approve never answers the usd question', async () => {
    const x = setup([{ cost: 0.4 }, {}], 0.3);
    expect(x.s.settings({ autoApprove: true })).toEqual({ ok: true });
    await x.say('one');
    await x.say('two');
    await x.question('usd');
    await new Promise((r) => setTimeout(r, 50));
    expect(x.log().some((r) => r.type === 'answer')).toBe(false);
    expect(x.t.turns).toHaveLength(1);
  });
});
