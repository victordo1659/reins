// W40 T9 (spec 2.1, 2.4, 2.5): the learn pass, run on demand. A scripted engine: made[0] is the chat's own, each later one is a quiet call answering the next reply.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import type { CatalogModel } from '../src/catalog.js';
import { appendLine, readLines, type LearnLine } from '../src/learn-log.js';
import { applyBatch, userPath } from '../src/memory-files.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ln-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const NO_CHEAP = 'Learning is off for this chat: no cheap model found. Pick one under Models > roles (bgreview).';
const BAD = 'Reins could not look for lessons in this chat: the answer was not in the expected form';

interface Opts {
  small?: string; priced?: boolean; prices?: SessionDeps['learnPrices']; roles?: Record<string, { provider: string; model: string }>;
  settings?: Record<string, unknown>; redact?: string;
}

function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  for (const [k, v] of Object.entries(o.settings ?? {})) store.putSetting(k, v);
  if (o.roles) store.putSetting('roles.map', o.roles);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const prompts: string[] = [];
  const replies: Array<string | ((prompt: string) => string)> = [];
  const chat: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (text) => {
            if (k === 0) return { text: chat.shift() ?? 'ok', events: [], cost: 0.01 };
            const prompt = typeof text === 'string' ? text : '';
            prompts.push(prompt);
            const r = replies.shift() ?? '';
            return { text: typeof r === 'function' ? r(prompt) : r, events: [], cost: 0.002 };
          },
        };
        return s;
      },
    };
  };
  const skillsDir = path.join(home, 'skills');
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => o.priced ?? true,
    ...(o.redact ? { redactor: { redact: (s: string) => s.replaceAll(o.redact!, '[redacted]'), has: (s: string) => s.includes(o.redact!) } as unknown as SessionDeps['redactor'] } : {}),
    ...(o.prices ? { learnPrices: o.prices } : {}),
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => (fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).map((name) => ({ name, description: `how to do ${name}`, dir: path.join(skillsDir, name), source: 'home' as const, read: true })) : []),
      mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'provider' ? [{ id: 'claude-sub', manifest: o.small ? { small: o.small } : {} }]
        : kind === 'roles' ? [{ id: 'base', manifest: { roles: [{ id: 'judge', default: ['bgreview'] }] } }] : []) as never,
    },
    memoryFiles: {
      block: () => ({ text: 'MEMORY-BLOCK', skipped: [] }), move: async () => undefined,
      apply: (c, ops) => applyBatch({ dir: home, cwd: c, ops, has: () => false, budgets: { user: 2000, project: 2000 }, hardCap: false, git: async () => '' }),
    },
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  s.reviewHold();   // passes run only when a test calls learnNow (T10 starts them at a turn's end)
  const add = (type: string, data: unknown) => store.appendLog('s1', { type, data });
  const say = async (text: string, reply = 'ok') => { chat.push(reply); expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const rows = () => store.readLog('s1');
  const notes = () => rows().flatMap((r) => (r.type === 'note' ? [(r.data as { text: string }).text] : []));
  const seqOf = (text: string) => rows().find((r) => r.type === 'message' && (r.data as { text?: string }).text === text)!.seq;
  const changes = () => readLines(home).filter((l): l is LearnLine => 'id' in l);
  const passes = () => readLines(home).filter((l) => 'pass' in l);
  const user = () => { try { return fs.readFileSync(userPath(home), 'utf8'); } catch { return ''; } };
  const skill = (name: string, text: string) => {
    fs.mkdirSync(path.join(skillsDir, name), { recursive: true });
    fs.writeFileSync(path.join(skillsDir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: how to do ${name}\n---\n\n${text}\n`);
  };
  return { s, store, home, cwd, made, opens, prompts, replies, add, say, rows, notes, seqOf, changes, passes, user, skill, skillsDir };
}

const flag = (...n: number[]) => JSON.stringify({ flag: n });
const acts = (...actions: unknown[]) => JSON.stringify({ actions });
const rule = (n: number, text = 'Use pnpm, not npm.') => ({ do: 'rule', target: 'user', op: 'add', text, why_seq: [n] });
const PNPM = 'no man, pnpm not npm';

/** A reply, then the owner's correction. */
async function corrected(w: ReturnType<typeof setup>, text = PNPM) {
  await w.say('set up the project', `${'x'.repeat(300)}REPLY-MARKER-9${'y'.repeat(200)} I ran npm install.`);
  await w.say(text, 'OK.');
  return w.seqOf(text);
}

describe('the learn pass', () => {
  it('classifies, then writes the lesson, with a log line, a pass line and the chat line', async () => {
    const w = setup({ small: 'haiku' });
    const n = await corrected(w);
    w.replies.push(flag(n), acts(rule(n)));
    await w.s.learnNow();
    expect(w.prompts[0]).toContain(PNPM);
    expect(w.prompts[0]).toContain('I ran npm install.');
    expect(w.prompts[1]).toContain(PNPM);
    expect(w.prompts[1]).toContain('MEMORY-BLOCK');
    expect(w.user()).toContain('- Use pnpm, not npm.');
    const [line] = w.changes();
    expect(w.changes()).toHaveLength(1);
    expect(line).toMatchObject({ kind: 'memory', by: 'learn', why: { signal: 'model', quote: PNPM } });
    expect(w.passes()).toHaveLength(1);
    expect(w.passes()[0]).toMatchObject({ rows: 1, flagged: 1, spent: 0.004, unknown: false, session: 's1' });
    const said = w.rows().find((r) => r.type === 'note' && (r.data as { learn?: string }).learn === line!.id)!;
    expect((said.data as { text: string }).text).toBe(`Learned a rule in About you: "Use pnpm, not npm." (Undo: /learned ${line!.id.slice(2, 6)})`);
    expect(line!.chat.seq).toBe(said.seq);
  });

  it('a rule phrase needs no classify call', async () => {
    const w = setup({ small: 'haiku' });
    const text = 'from now on new entries go at the top';
    const n = await corrected(w, text);
    w.replies.push(acts(rule(n, 'New entries go at the top.')));
    await w.s.learnNow();
    expect(w.prompts).toHaveLength(1);
    expect(w.prompts[0]!.startsWith('LESSONS')).toBe(true);
    expect(w.changes()[0]!.why!.signal).toBe('rule');
  });

  it('a rule phrase in the first message of the chat is read', async () => {
    const w = setup({ small: 'haiku' });
    await w.say('always use pnpm here');
    w.replies.push(acts(rule(w.seqOf('always use pnpm here'), 'Always use pnpm.')));
    await w.s.learnNow();
    expect(w.user()).toContain('- Always use pnpm.');
  });

  it('neither prompt holds a tool result or more than the tail of a reply', async () => {
    const w = setup({ small: 'haiku' });
    await w.say('set up the project', `REPLY-MARKER-9 always use yarn ${'y'.repeat(300)}`);
    w.add('engine', { type: 'tool_result', tool: 'Bash', output: 'TOOL-MARKER-7 from now on always use yarn' });
    await w.say(PNPM);
    const n = w.seqOf(PNPM);
    w.replies.push(flag(n), acts());
    await w.s.learnNow();
    expect(w.prompts).toHaveLength(2);
    for (const p of w.prompts) {
      expect(p).not.toContain('TOOL-MARKER-7');
      expect(p).not.toContain('REPLY-MARKER-9');
      expect(p.split('---\n').at(-1)).not.toContain('yarn');
    }
  });

  it('redacts the owner words and the tail before either prompt, also a key the 200-char cut would split', async () => {
    const w = setup({ small: 'haiku', redact: 'SECRETKEY123456' });
    await w.say('set up', `${'a'.repeat(50)}SECRETKEY123456${'b'.repeat(192)}`);
    await w.say('no, not SECRETKEY123456');
    w.replies.push(flag(w.seqOf('no, not SECRETKEY123456')), acts());
    await w.s.learnNow();
    for (const p of w.prompts) expect(p).not.toContain('123456');
  });

  it.each([['Sure, flagged 3'], [flag(99999)]])('a bad classifier answer (%s): no lesson call, one note', async (answer) => {
    const w = setup({ small: 'haiku' });
    await corrected(w);
    w.replies.push(answer, answer);
    await w.s.learnNow();
    await w.s.learnNow();
    expect(w.prompts.every((p) => p.startsWith('CLASSIFY'))).toBe(true);
    expect(w.user()).toBe('');
    expect(w.notes().filter((t) => t === BAD)).toHaveLength(1);
  });

  it('a bad lesson answer saves nothing and says so once', async () => {
    const w = setup({ small: 'haiku' });
    const n = await corrected(w);
    w.replies.push(flag(n), 'no', flag(n), 'no');
    await w.s.learnNow();
    await w.s.learnNow();
    expect(w.user()).toBe('');
    expect(w.changes()).toHaveLength(0);
    expect(w.notes().filter((t) => t === BAD)).toHaveLength(1);
  });

  it('patches a loaded home skill: its text is sent, with a backup, a line and one chat row', async () => {
    const w = setup({ small: 'haiku' });
    w.skill('release-notes', 'Add new entries at the bottom.');
    w.add('engine', { type: 'tool_call', tool: 'reins_load', input: { id: 'skill:release-notes' } });
    const n = await corrected(w, 'new entries go at the top');
    w.replies.push(flag(n), acts({ do: 'patch', skill: 'release-notes', file: 'SKILL.md', old_text: 'at the bottom', text: 'at the top', why_seq: [n] }));
    await w.s.learnNow();
    expect(w.prompts[1]).toContain('Add new entries at the bottom.');
    expect(fs.readFileSync(path.join(w.skillsDir, 'release-notes', 'SKILL.md'), 'utf8')).toContain('at the top');
    const [line] = w.changes();
    expect(line).toMatchObject({ kind: 'skill', by: 'learn', why: { signal: 'model', quote: 'new entries go at the top' } });
    const said = w.rows().filter((r) => r.type === 'note' && (r.data as { learn?: string }).learn);
    expect(said).toHaveLength(1);
    expect(said[0]!.data).toMatchObject({ skill: 'release-notes', by: 'learn', learn: line!.id, text: `Learned a fix to the skill release-notes (SKILL.md). (Undo: /learned ${line!.id.slice(2, 6)})` });
    expect((said[0]!.data as { backup?: string }).backup).toBeTruthy();
    expect(line!.chat.seq).toBe(said[0]!.seq);
  });

  it('refuses a create with one moment, and a rule with no word of the quote', async () => {
    const w = setup({ small: 'haiku' });
    const n = await corrected(w);
    w.replies.push(flag(n), acts({ do: 'create', kind: 'skill', name: 'packages', description: 'd', text: 'pnpm', why_seq: [n] }, rule(n, 'Water the garden.')));
    await w.s.learnNow();
    expect(fs.existsSync(path.join(w.skillsDir, 'packages'))).toBe(false);
    expect(w.user()).toBe('');
    expect(w.notes()).toContain('Not saved: a new skill needs two or more moments with the same wish.');
    expect(w.notes()).toContain("Not saved: the rule must come from the owner's words.");
  });

  it('the words of an undone lesson go to the lesson call', async () => {
    const w = setup({ small: 'haiku' });
    appendLine(w.home, { v: 1, id: 'l_aaaaaaaa', at: Date.now(), kind: 'skill', by: 'learn', what: 'w', why: { signal: 'model', quote: 'UNDONE-QUOTE' }, chat: { session: 's0', seq: 1 }, undo: null });
    appendLine(w.home, { v: 1, undid: 'l_aaaaaaaa', at: Date.now() });
    const n = await corrected(w);
    w.replies.push(flag(n), acts());
    await w.s.learnNow();
    expect(w.prompts[1]).toContain('"undone":["UNDONE-QUOTE"]');
  });

  it('opens both calls with no tools, a spend cap and no instructions, and logs their cost as its own rows', async () => {
    const w = setup({ small: 'haiku' });
    const n = await corrected(w);
    const before = w.rows().length;
    w.replies.push(flag(n), acts());
    await w.s.learnNow();
    expect(w.opens.slice(1)).toMatchObject([{ maxUsd: 0.02, instructions: false, readOnly: true }, { maxUsd: 0.05, instructions: false, readOnly: true }]);
    const costs = w.rows().slice(before).filter((r) => r.type === 'turn_ended').map((r) => r.data);
    expect(costs).toEqual([{ text: '', by: 'learn', cost: 0.002 }, { text: '', by: 'learn', cost: 0.002 }]);
  });

  it('a small model with no price gets no spend cap', async () => {
    const w = setup({ small: 'haiku', priced: false });
    const n = await corrected(w);
    w.replies.push(flag(n), acts());
    await w.s.learnNow();
    expect(w.opens).toHaveLength(3);
    for (const o of w.opens.slice(1)) expect(o).not.toHaveProperty('maxUsd');
  });

  it('learn.on off: no call', async () => {
    const w = setup({ small: 'haiku', settings: { 'learn.on': false } });
    await corrected(w, 'always use pnpm');
    await w.s.learnNow();
    expect(w.made).toHaveLength(1);
  });

  it('a chat closed during a pass saves nothing', async () => {
    const w = setup({ small: 'haiku' });
    const n = await corrected(w);
    let closing: Promise<void> | undefined;
    w.replies.push(() => { closing = w.s.close(); return flag(n); }, acts(rule(n)));
    await w.s.learnNow();
    await closing;
    expect(w.prompts).toHaveLength(1);
    expect(w.user()).toBe('');
  });

  it("today's limit: no call, one note", async () => {
    const w = setup({ small: 'haiku', settings: { 'learn.dayPasses': 1 } });
    appendLine(w.home, { v: 1, pass: true, rows: 1, flagged: 0, spent: 0, unknown: false, at: Date.now(), session: 's0' });
    await corrected(w);
    await w.s.learnNow();
    await w.s.learnNow();
    expect(w.made).toHaveLength(1);
    expect(w.notes().filter((t) => t === "Reins did not look for lessons in this chat: today's limit for learning is reached.")).toHaveLength(1);
  });
});

describe('the learn pass: its model', () => {
  const m = (id: string, input: number, output: number): CatalogModel => ({ id, label: id, context: 100_000, price: { input, output } });
  const catalog = [m('big', 3, 15), m('tiny:8b', 0.1, 0.4)];
  const run = async (o: Opts) => {
    const w = setup(o);
    const n = await corrected(w);
    w.replies.push(flag(n), acts());
    await w.s.learnNow();
    await w.s.learnNow();
    return { w, models: w.made.slice(1).map((x) => x.model) };
  };

  it('1: the bgreview role the owner set, over small', async () => {
    const { models } = await run({ small: 'haiku', roles: { judge: { provider: 'claude-sub', model: 'mine' } } });
    expect(models.slice(0, 2)).toEqual(['mine', 'mine']);
  });
  it('2: else small', async () => {
    const { models } = await run({ small: 'haiku', prices: () => ({ catalog }) });
    expect(models.slice(0, 2)).toEqual(['haiku', 'haiku']);
  });
  it('3: else the cheapest catalog model of the provider', async () => {
    const { models, w } = await run({ prices: () => ({ catalog, chat: { input: 3, output: 15 } }), priced: false });
    expect(models.slice(0, 2)).toEqual(['tiny:8b', 'tiny:8b']);
    // Reins' own loop refuses a cap on a model with no price in its table.
    expect(w.opens[1]).not.toHaveProperty('maxUsd');
  });
  it("4: else the chat's model when it is free", async () => {
    const { w } = await run({ prices: () => ({ catalog: [], chat: { input: 0, output: 0 } }) });
    expect(w.made.length).toBeGreaterThan(1);
    expect(w.made[1]!.model).toBeUndefined();
  });
  it('5: else no call, and the note once', async () => {
    const { w } = await run({ prices: () => ({ catalog: [], chat: { input: 3, output: 15 } }) });
    expect(w.made).toHaveLength(1);
    expect(w.notes().filter((t) => t === NO_CHEAP)).toHaveLength(1);
    expect(w.passes()).toHaveLength(0);
  });
});
