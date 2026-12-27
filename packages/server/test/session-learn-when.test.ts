// W40 T10 (spec 2.1, 2.5, 2.6): when the learn pass runs. A scripted engine: made[0] is the chat's own, each later one is a review or a quiet call.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession } from '@reins/core';
import { readLines } from '../src/learn-log.js';
import { applyBatch, userPath } from '../src/memory-files.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-lw-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean) => { for (let i = 0; i < 600 && !f(); i++) await sleep(5); expect(f(), 'the condition was not met in time').toBe(true); };

const RULE_ROW = 'from now on use pnpm';
const LIMIT = "Reins did not look for lessons in this chat: today's limit for learning is reached.";

function setup(o: { settings?: Record<string, unknown>; idle?: number; timeout?: number } = {}) {
  let interrupts = 0;
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  for (const [k, v] of Object.entries({ reviewEvery: 10, ...o.settings })) store.putSetting(k, v);
  const chat: Array<string | (() => Promise<string>)> = [];
  /** Every call that is not the chat's: its prompt. */
  const prompts: string[] = [];
  const replies: string[] = [];
  const hold: { review?: Promise<void> } = {};
  const skills: Array<(args: unknown) => Promise<unknown>> = [];
  const said: string[] = [];
  let k = 0;
  const makeEngine: MakeEngine = () => {
    const mine = k++;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        const s: EngineSession = {
          sessionId: `e${mine}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => { interrupts++; }, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (text) => {
            if (mine === 0) { const r = chat.shift() ?? 'ok'; return { text: typeof r === 'function' ? await r() : r, events: [], cost: 0.01 }; }
            const prompt = typeof text === 'string' ? text : '';
            prompts.push(prompt);
            if (isReview(prompt)) {
              await hold.review;
              for (const f of skills.splice(0)) said.push(String(await f(opts.onAgentTool)));
              return { text: 'Nothing to save.', events: [], cost: 0.002 };
            }
            if (replies[0] === 'HANG') { replies.shift(); return new Promise<never>(() => {}); }
            return { text: replies.shift() ?? (prompt.startsWith('CLASSIFY') ? '{"flag":[]}' : '{"actions":[]}'), events: [], cost: 0.002 };
          },
        };
        return s;
      },
    };
  };
  const skillsDir = path.join(home, 'skills');
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true,
    ...(o.idle !== undefined ? { learnIdleMs: o.idle } : {}),
    ...(o.timeout !== undefined ? { learnTimeoutMs: o.timeout } : {}),
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => (fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).map((name) => ({ name, description: `how to write ${name.replaceAll('-', ' ')}`, dir: path.join(skillsDir, name), source: 'home' as const, read: true })) : []),
      mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'provider' ? [{ id: 'claude-sub', manifest: { small: 'haiku' } }] : []) as never,
    },
    memoryFiles: {
      block: () => ({ text: '', skipped: [] }), move: async () => undefined,
      apply: (c, ops) => applyBatch({ dir: home, cwd: c, ops, has: () => false, budgets: { user: 2000, project: 2000 }, hardCap: false, git: async () => '' }),
    },
  };
  store.putSetting('autoApprove', true);
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const add = (type: string, data: unknown) => store.appendLog('s1', { type, data });
  /** A message and its reply; waits for the turn and for what runs in the review slot after it. */
  const say = async (text: string, reply: string | (() => Promise<string>) = 'ok', wait = true) => {
    chat.push(reply); expect(s.message(text)).toEqual({ ok: true }); await s.idle(); if (wait) await s.reviewDone();
  };
  const rows = () => store.readLog('s1');
  const notes = () => rows().flatMap((r) => (r.type === 'note' ? [(r.data as { text: string }).text] : []));
  const seqOf = (text: string) => rows().find((r) => r.type === 'message' && (r.data as { text?: string }).text === text)!.seq;
  const passes = () => readLines(home).filter((l) => 'pass' in l);
  const learnCalls = () => prompts.filter((p) => !isReview(p));
  const user = () => { try { return fs.readFileSync(userPath(home), 'utf8'); } catch { return ''; } };
  return { s, interrupted: () => interrupts, home, prompts, replies, hold, skills, said, skillsDir, add, say, notes, seqOf, passes, learnCalls, user };
}

const isReview = (p: string) => !p.startsWith('CLASSIFY') && !p.startsWith('LESSONS');

/** `n` collected rows: the first message of a chat has no reply before it, so it takes n + 1. */
const talk = async (w: ReturnType<typeof setup>, n: number, from = 0) => { for (let i = from; i <= n; i++) await w.say(`q${i}`); };

describe('the learn pass: when it runs', () => {
  it('a rule phrase after a reply: a pass at the end of that turn', async () => {
    const w = setup();
    await w.say('set up');
    expect(w.learnCalls()).toHaveLength(0);
    await w.say(RULE_ROW);
    expect(w.passes()).toHaveLength(1);
  });

  it('10 waiting rows: a pass at the end of the turn', async () => {
    const w = setup();
    await talk(w, 9);
    expect(w.learnCalls()).toHaveLength(0);
    await w.say('q10');
    expect(w.passes()).toMatchObject([{ rows: 10 }]);
  });

  it('9 waiting rows: the pass runs after the idle time', async () => {
    const w = setup({ idle: 100 });
    await talk(w, 9);
    expect(w.learnCalls()).toHaveLength(0);
    await until(() => w.passes().length === 1);
    expect(w.passes()[0]).toMatchObject({ rows: 9 });
  });

  it('a new message stops the idle timer until its turn ends', async () => {
    const w = setup({ idle: 40 });
    await w.say('set up');
    await w.say('make it blue');
    let during = -1;
    await w.say('and bigger', async () => { await sleep(120); during = w.learnCalls().length; return 'ok'; });
    expect(during).toBe(0);
    await until(() => w.passes().length === 1);
    expect(w.passes()[0]).toMatchObject({ rows: 2 });
  });

  it('close clears the timer: no pass after it', async () => {
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    try {
      const w = setup({ idle: 54_321 });
      await w.say('set up');
      await w.say('make it blue');
      const armed = set.mock.results[set.mock.calls.map((c) => c[1]).lastIndexOf(54_321)]!.value;
      clear.mockClear();
      await w.s.close();
      expect(clear).toHaveBeenCalledWith(armed);
    } finally { set.mockRestore(); clear.mockRestore(); }
  });

  it.each(['reviewHold', 'reviewOff'] as const)('%s: a rule phrase starts no pass, and /review says nothing runs', async (how) => {
    const w = setup();
    w.s[how]();
    await w.say('set up');
    await w.say(RULE_ROW);
    expect(w.s.reviewNow()).toBe(false);
    await w.s.reviewDone();
    expect(w.learnCalls()).toHaveLength(0);
  });

  it('a learn model that never answers is interrupted, noted once, and frees the review slot', async () => {
    const w = setup({ timeout: 30 });
    await w.say('set up');
    w.replies.push('HANG');
    await w.say(RULE_ROW);
    w.replies.push('HANG');
    await w.say('always run the tests');
    expect(w.interrupted()).toBe(2);
    expect(w.notes().filter((t) => t.startsWith('Reins could not look for lessons in this chat:'))).toEqual(['Reins could not look for lessons in this chat: the model did not answer in time']);
  });

  it('the review setting off does not turn learning off', async () => {
    const w = setup({ settings: { review: false } });
    await w.say('set up');
    await w.say(RULE_ROW);
    expect(w.passes()).toHaveLength(1);
  });

  it('learn.on off: no pass and no learn lines (guard)', async () => {
    const w = setup({ settings: { 'learn.on': false }, idle: 20 });
    await w.say('set up');
    await w.say(RULE_ROW);
    await sleep(60);
    expect(w.learnCalls()).toHaveLength(0);
    expect(readLines(w.home)).toHaveLength(0);
  });

  it('no collected rows: no pass, even after 12 turns (guard)', async () => {
    const w = setup({ idle: 20 });
    for (let i = 0; i < 12; i++) await w.say(`q${i}`, '');   // no reply text, so nothing is collected
    await sleep(60);
    expect(w.learnCalls()).toHaveLength(0);
  });

  it('rows a pass has read are not read again', async () => {
    const w = setup({ idle: 20 });
    await w.say('set up');
    await w.say(RULE_ROW);
    await w.say('make it blue');
    await until(() => w.passes().length === 2);
    expect(w.passes()[1]).toMatchObject({ rows: 1 });
    expect(w.learnCalls().at(-1)).not.toContain(RULE_ROW);
  });

  it('a review due in the same turn runs first, then the pass; the pass sees no tool rows', async () => {
    const w = setup();
    await w.say('set up');
    await w.say(RULE_ROW, async () => { for (let i = 0; i < 10; i++) w.add('engine', { type: 'tool_call', tool: 'Read', input: {} }); return 'ok'; });
    expect(w.prompts).toHaveLength(2);
    expect(isReview(w.prompts[0]!)).toBe(true);
    for (const p of w.learnCalls()) expect(p).not.toMatch(/Tool (result|call):/);
    expect(w.passes()).toHaveLength(1);
  });

  it('rows that arrive while a review runs are read by the pass after it', async () => {
    const w = setup();
    let release!: () => void;
    w.hold.review = new Promise<void>((r) => { release = r; });
    await w.say('set up', async () => { for (let i = 0; i < 10; i++) w.add('engine', { type: 'tool_call', tool: 'Read', input: {} }); return 'ok'; }, false);
    await until(() => w.prompts.length === 1);
    await w.say(RULE_ROW, 'ok', false);
    expect(w.learnCalls()).toHaveLength(0);
    release();
    await w.s.reviewDone();
    expect(w.learnCalls()).toHaveLength(1);
    expect(w.learnCalls()[0]).toContain(RULE_ROW);
  });

  it('learn.dayPasses 1: one pass, and the limit line once', async () => {
    const w = setup({ settings: { 'learn.dayPasses': 1 } });
    await w.say('set up');
    await w.say(RULE_ROW);
    await w.say('always run the tests');
    await w.say('never push to main');
    expect(w.passes()).toHaveLength(1);
    expect(w.notes().filter((t) => t === LIMIT)).toHaveLength(1);
  });

  it('learn.dayMax 1: one of two rules is saved, and the day cap line once', async () => {
    const w = setup({ settings: { 'learn.dayMax': 1 } });
    await w.say('set up');
    await w.say('use pnpm please');
    const n = w.seqOf('use pnpm please');
    const rule = (text: string) => ({ do: 'rule', target: 'user', op: 'add', text, why_seq: [n] });
    w.replies.push(`{"flag":[${n}]}`, JSON.stringify({ actions: [rule('Use pnpm here.'), rule('Please keep pnpm.')] }));
    await w.s.learnNow();
    expect(w.user()).toContain('- Use pnpm here.');
    expect(w.user()).not.toContain('Please keep pnpm.');
    expect(w.notes().filter((t) => t.startsWith('Reins did not save more lessons today'))).toHaveLength(1);
  });

  it('a skill the review creates that copies a home skill is refused', async () => {
    const w = setup();
    fs.mkdirSync(path.join(w.skillsDir, 'release-notes'), { recursive: true });
    fs.writeFileSync(path.join(w.skillsDir, 'release-notes', 'SKILL.md'), '---\nname: release-notes\ndescription: how to write release notes\n---\n\nWrite them.\n');
    w.skills.push(async (call) => (call as (n: string, a: unknown) => Promise<unknown>)('reins_skill', { action: 'create', name: 'writing-release-notes', description: 'how to write release notes', text: 'Write them.' }));
    await w.say('set up', async () => { for (let i = 0; i < 10; i++) w.add('engine', { type: 'tool_call', tool: 'Read', input: {} }); return 'ok'; });
    expect(w.said).toEqual(['A skill like this exists: release-notes. Patch it instead.']);
    expect(fs.existsSync(path.join(w.skillsDir, 'writing-release-notes'))).toBe(false);
  });
});
