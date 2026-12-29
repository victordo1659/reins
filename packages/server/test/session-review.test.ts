// W31 T6: the background review of a chat. A scripted engine stands in for the loop: made[0] is the chat's own engine, made[1] the review agent (opened through openSubagent).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { dueOf, growthRefusal, reviewPrompt, transcript } from '../src/review.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import type { Skill } from '../src/skills.js';
import { openStore, type LogRow } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-rv-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const until = async (f: () => boolean) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f(), 'the condition was not met in time').toBe(true); };

const X: Skill = { name: 'x', description: 'a skill', dir: '/nowhere/x', source: 'home', read: true };

interface Opts { knowl?: boolean; auto?: boolean; skills?: Skill[]; fenced?: boolean; settings?: Record<string, unknown> }

function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  for (const [k, v] of Object.entries({ reviewEvery: 10, ...o.settings })) store.putSetting(k, v);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const before: Array<() => Promise<void> | void> = [];
  const review = { answer: 'Nothing to save.', prompts: [] as string[], run: undefined as undefined | ((k: number) => Promise<void>) };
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
            if (k === 0) { await before.shift()?.(); return { text: 'ok', events: [], cost: 0.01 }; }
            review.prompts.push(typeof text === 'string' ? text : '');
            await review.run?.(k);
            return { text: review.answer, events: [], cost: 0.02 };
          },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true,
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => o.skills ?? [], mcpLabels: () => [], blocks: () => [],
    },
    ...(o.fenced ? { parallel: { fenced: () => true, capWords: () => undefined } as unknown as SessionDeps['parallel'] } : {}),
    ...(o.knowl ? { memory: { hostConfig: async () => ({ tools: [{ name: 'knowl_query' }, { name: 'knowl_store' }, { name: 'knowl_update' }] }), writes: (n: string) => n !== 'knowl_query', noteTool: () => {}, beforeTurn: async (m: { text: string }) => m.text, callTool: async (_c: string, _n: string, input: { text?: string }) => (input.text === 'refused' ? 'NOT STORED' : 'stored'), storedId: (a: string) => (a === 'stored' ? 'n1' : undefined), release: () => {} } as unknown as SessionDeps['memory'] } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto !== false) store.putSetting('autoApprove', true);
  const s = openSession(deps, row, true);
  const add = (type: string, data: unknown) => store.appendLog('s1', { type, data });
  const calls = (n: number) => { for (let i = 0; i < n; i++) add('engine', { type: 'tool_call', tool: 'Read', input: {} }); };
  /** A message whose parent turn first runs `f` (it adds rows as the engine would). Waits for the turn, not for the review. */
  const say = async (f: () => Promise<void> | void = () => {}, text = 'go') => { before.push(f); expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const reviewed = async () => { await s.reviewDone(); };
  const result = () => store.readLog('s1').find((r) => r.type === 'note' && (r.data as { review?: boolean }).review)?.data as { text: string; saved: string[]; memory: number } | undefined;
  return { s, store, cwd, home, made, opens, before, review, add, calls, say, reviewed, result };
}

describe('the background review: when it is due', () => {
  it('10 tool calls make it due; 9 do not', async () => {
    const a = setup();
    await a.say(() => a.calls(10)); await a.reviewed();
    expect(a.made).toHaveLength(2);
    expect(a.result()).toBeUndefined();   // W50: "nothing to save" is no note
    const b = setup();
    await b.say(() => b.calls(9)); await b.reviewed();
    expect(b.made).toHaveLength(1);
    expect(b.result()).toBeUndefined();
  });

  it('the reviewEvery setting moves the bar', async () => {
    const a = setup({ settings: { reviewEvery: 3 } });
    await a.say(() => a.calls(3)); await a.reviewed();
    expect(a.made).toHaveLength(2);
  });

  it('an error after a loaded skill does not make it due by itself (W67)', async () => {
    const w = setup({ skills: [X] });
    await w.say(() => {
      w.add('engine', { type: 'tool_call', tool: 'reins_load', input: { id: 'skill:x' } });
      w.add('engine', { type: 'tool_result', tool: 'Bash', output: 'boom', error: true });
    });
    await w.reviewed();
    expect(w.made).toHaveLength(1);
  });

  it('a memory review needs Knowl on and 10 user turns', async () => {
    const memory = async (knowl: boolean, turns: number) => {
      const w = setup({ knowl });
      await w.say();   // opens the engine
      if (knowl) await w.made[0]!.hostConfig!('claude-sub');
      for (let i = 0; i < turns - 2; i++) w.add('message', { role: 'user', text: `q${i}` });
      await w.say(); await w.reviewed();
      return w.made.length === 2;
    };
    expect(await memory(true, 10)).toBe(true);
    expect(await memory(true, 9)).toBe(false);
    expect(await memory(false, 10)).toBe(false);
  });

  it('none while a playbook runs', async () => {
    const w = setup();
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> Go.\n');
    let during: boolean | undefined;
    const open = () => w.store.readLog('s1').filter((r) => r.type === 'question').map((r) => r.data as { id: string; kind: string });
    // the step's turn is a turn of the borrowed chat session: the due check is asked from inside it, with 12 calls in the log
    w.before.push(() => { w.calls(12); during = w.s.reviewNow(); });
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => open().some((q) => q.kind === 'trust'));
    w.s.answer(open().find((q) => q.kind === 'trust')!.id, 'y');
    await until(() => w.store.readLog('s1').some((r) => r.type === 'turn_ended'));
    expect(during).toBe(false);
    expect(w.made).toHaveLength(1);
  });

  it('none in a chat that is a parallel task', async () => {
    const w = setup({ fenced: true });
    await w.say(() => w.calls(12)); await w.reviewed();
    expect(w.made).toHaveLength(1);
  });

  it('the setting off means never', async () => {
    const w = setup({ settings: { review: false } });
    await w.say(() => w.calls(12)); await w.reviewed();
    expect(w.made).toHaveLength(1);
  });

  it('counts start again after a review: 9 more calls do not make a second one', async () => {
    const w = setup();
    await w.say(() => w.calls(10)); await w.reviewed();
    await w.say(() => w.calls(9)); await w.reviewed();
    expect(w.made).toHaveLength(2);
    await w.say(() => w.calls(1)); await w.reviewed();
    expect(w.made).toHaveLength(3);
  });

  it('only one at a time, and a new message does not wait for it', async () => {
    const w = setup();
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    w.review.run = async () => { await held; };
    await w.say(() => w.calls(10));
    await until(() => w.made.length === 2);
    await w.say(() => w.calls(10));   // the turn ends while the review still runs
    expect(w.s.reviewNow()).toBe(true);
    expect(w.made).toHaveLength(2);   // still one review
    release();
    await w.reviewed();
    expect(w.made).toHaveLength(2);
  });
});

describe('the background review: what it gets and what it writes', () => {
  it('offers exactly reins_find, reins_load and reins_skill, and refuses every other tool', async () => {
    const w = setup();
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(w.opens[1]!.agentTools!.map((t) => t.name).sort()).toEqual(['reins_find', 'reins_load', 'reins_skill']);
    expect(w.opens[1]!.agentTools!.every((t) => AGENT_TOOL_SPECS.some((x) => x.name === t.name))).toBe(true);
    const ok = (tool: string) => w.made[1]!.preTool!(tool, {}, undefined, new AbortController().signal);
    for (const t of ['reins_find', 'reins_load', 'reins_skill']) expect(await ok(t)).toBeUndefined();
    for (const t of ['Read', 'Bash', 'Write', 'reins_call', 'reins_memory', 'reins_helpers', 'knowl_store']) expect(await ok(t)).toMatch(/not allowed in a review/);
    expect((await w.made[1]!.onApprove({ tool: 'Bash', input: {} })).behavior).toBe('deny');
    expect((await w.made[1]!.onApprove({ tool: 'reins_skill', input: {}, agent: 'reins_skill' })).behavior).toBe('allow');
  });

  it('with Knowl on and a memory review due it also gets knowl_query, knowl_store and knowl_update, and nothing else', async () => {
    const w = setup({ knowl: true });
    await w.say();
    await w.made[0]!.hostConfig!('claude-sub');
    for (let i = 0; i < 9; i++) w.add('message', { role: 'user', text: `q${i}` });
    await w.say(); await w.reviewed();
    expect(w.made).toHaveLength(2);
    const cfg = await w.made[1]!.hostConfig!('claude-sub');
    expect(cfg?.tools?.map((t) => t.name)).toEqual(['knowl_query', 'knowl_store', 'knowl_update']);
    const ok = (tool: string) => w.made[1]!.preTool!(tool, {}, undefined, new AbortController().signal);
    expect(await ok('knowl_store')).toBeUndefined();
    expect(await ok('knowl_delete')).toMatch(/not allowed/);
    expect(await w.opens[1]!.onAgentTool!('knowl_store', {})).toBe('stored');
    expect(w.review.prompts[0]).toContain('its search tool');
  });

  it('the prompt has no em dash, allows "Nothing to save.", and carries the chat as plain text', async () => {
    const w = setup();
    await w.say(() => w.calls(10), 'Make the report'); await w.reviewed();
    const p = w.review.prompts[0]!;
    expect(p).not.toContain('—');
    expect(p).toContain('Nothing to save.');
    expect(p).toContain('User: Make the report');
    expect(p).toContain('Tool call: Read');
    expect(p).toContain('Reins home skills');
    expect(reviewPrompt({ skill: true, memory: true, canSave: false, chat: 'c' })).not.toContain('—');
    expect(reviewPrompt({ skill: true, memory: true, canSave: false, chat: 'c' })).toMatch(/Saving is off/);
  });

  it('a save by the review writes a skill, logs the skill note and one review row naming it, and the cost joins the chat', async () => {
    const w = setup();
    w.review.answer = 'Saved csv-report.';
    w.review.run = async (k) => {
      const input = { action: 'create', name: 'csv-report', description: 'Make a CSV report.', text: 'Step 1. Read the file.' };
      expect((await w.made[k]!.onApprove({ tool: 'reins_skill', input, agent: 'reins_skill' })).behavior).toBe('allow');
      expect(await w.opens[k]!.onAgentTool!('reins_skill', input)).toMatch(/csv-report/);
    };
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(fs.existsSync(path.join(w.home, 'skills', 'csv-report', 'SKILL.md'))).toBe(true);
    const rows = w.store.readLog('s1');
    expect(rows.some((r) => r.type === 'note' && (r.data as { text?: string }).text === 'Saved the skill csv-report (create).')).toBe(true);
    // the chat draws a review's save inside the review line: its row says so
    expect(rows.find((r) => r.type === 'note' && (r.data as { skill?: string }).skill === 'csv-report')?.data).toMatchObject({ by: 'review', sha: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(w.result()?.text).toBe('Reins reviewed this chat: saved the skill csv-report (create).');
    expect(w.result()?.saved).toEqual(['the skill csv-report (create)']);
    const costs = rows.filter((r) => r.type === 'turn_ended').map((r) => (r.data as { cost?: number }).cost);
    expect(costs).toContain(0.02);   // the review's own cost, on the chat
  });

  it('a review saves one skill change at most, and cannot make a skill much longer (W67)', async () => {
    const skills: Skill[] = [];
    const w = setup({ skills });
    const said: string[] = [];
    const md = path.join(w.home, 'skills', 'csv-report', 'SKILL.md');
    const patch = (old_text: string, text: string) => ({ action: 'patch', name: 'csv-report', old_text, text });
    w.review.run = async (k) => {
      const save = async (input: unknown) => { said.push(String(await w.opens[k]!.onAgentTool!('reins_skill', input))); };
      if (k === 1) {
        await save({ action: 'create', name: 'csv-report', description: 'Make a CSV report.', text: 'Step 1. Read the file.' });
        await save(patch('Read the file.', 'Read it.'));
      } else {
        await save(patch('Read the file.', 'x'.repeat(900)));
        await save(patch('Read the file.', 'Read it.'));   // a refused save does not use up the one
      }
    };
    await w.say(() => w.calls(10)); await w.reviewed();
    skills.push({ ...X, name: 'csv-report', dir: path.dirname(md) });   // the server lists it from now on
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(said.map((s) => s.slice(0, 9))).toEqual(['Saved the', 'Not saved', 'Not saved', 'Saved the']);
    expect(fs.readFileSync(md, 'utf8')).toContain('Step 1. Read it.');
    expect(growthRefusal('x'.repeat(9000), 'old', 'longer')).toMatch(/long already/);
    expect(growthRefusal('x'.repeat(9000), 'older', 'new')).toBeUndefined();
  });

  it('a Knowl save is counted in the row', async () => {
    const w = setup({ knowl: true });
    await w.say();
    await w.made[0]!.hostConfig!('claude-sub');
    for (let i = 0; i < 9; i++) w.add('message', { role: 'user', text: `q${i}` });
    // the second one is refused by the backend: it is not counted
    w.review.run = async (k) => { await w.made[k]!.hostConfig!('claude-sub'); for (const text of ['a finding', 'refused']) await w.opens[k]!.onAgentTool!('knowl_store', { text }); };
    await w.say(); await w.reviewed();
    expect(w.result()?.text).toBe('Reins reviewed this chat: stored 1 memory finding.');
  });

  it('with auto-approve off it saves nothing and writes its proposal as text in the row; no card', async () => {
    const w = setup({ auto: false });
    w.review.answer = 'Proposed: create csv-report with the text Step 1.';
    let said = '';
    w.review.run = async (k) => { said = String(await w.opens[k]!.onAgentTool!('reins_skill', { action: 'create', name: 'csv-report', description: 'd', text: 't' })); };
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(said).toMatch(/^Not saved/);
    expect(fs.existsSync(path.join(w.home, 'skills'))).toBe(false);
    expect(w.result()?.text).toContain('not saved');
    expect(w.result()?.text).toContain('Proposed: create csv-report');
    expect(w.store.readLog('s1').some((r) => r.type === 'question')).toBe(false);
    expect(w.review.prompts[0]).toMatch(/Saving is off/);
  });

  it('a review that cannot finish says so in one note and does not break the chat', async () => {
    const w = setup();
    w.review.run = async () => { throw new Error('the model is gone'); };
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(w.result()?.text).toBe('Reins could not review this chat: the model is gone');
    expect(w.s.status()).toBe('idle');
  });

  it('the review does not mark skills loaded in the chat', async () => {
    const w = setup({ skills: [X] });
    w.review.run = async (k) => { await w.opens[k]!.onAgentTool!('reins_find', { query: 'a skill' }); };
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(w.result()).toBeUndefined();
  });
});

describe('W50 T1: what the feed sees', () => {
  const ends = (w: ReturnType<typeof setup>) => w.store.readLog('s1').filter((r) => r.type === 'turn_ended').map((r) => r.data as { text: string; cost?: number; by?: string; stopped?: boolean });

  it('a review that saves nothing logs no note, and its cost row says by: review', async () => {
    const w = setup();
    await w.say(() => w.calls(10)); await w.reviewed();
    expect(w.made).toHaveLength(2);
    expect(w.result()).toBeUndefined();
    expect(ends(w).filter((d) => d.by === 'review')).toHaveLength(1);
  });

  for (const how of ['resolves', 'rejects'] as const) {
    it(`Stop while the turn holds (the interrupt ${how}): one stopped turn_ended, no turn_failed, no review`, async () => {
      const w = setup({ settings: { reviewEvery: 1 } });
      let open!: () => void;
      let started = false;
      const gate = new Promise<void>((r) => { open = r; });
      w.before.push(async () => { w.calls(2); started = true; await gate; if (how === 'rejects') throw Object.assign(new Error('interrupted'), { paid: { cost: 0.01 } }); });
      expect(w.s.message('go')).toEqual({ ok: true });
      await until(() => started);
      expect(w.s.card('halt', 'stop')).toEqual({ ok: true });
      open();
      await w.s.idle(); await w.reviewed();
      const rows = w.store.readLog('s1');
      expect(rows.some((r) => r.type === 'turn_failed')).toBe(false);
      const own = ends(w).filter((d) => d.by === undefined);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ stopped: true });
      if (how === 'rejects') expect(ends(w).filter((d) => d.by === 'cost')).toEqual([{ text: '', cost: 0.01, by: 'cost' }]);
      expect(ends(w).some((d) => d.by === 'review')).toBe(false);
      expect(w.made).toHaveLength(1);
      expect(w.result()).toBeUndefined();
    });
  }

  it('a real failure that is not a stop still logs turn_failed', async () => {
    const w = setup();
    w.before.push(() => { throw new Error('the model is gone'); });
    w.s.message('go');
    await w.s.idle();
    expect(w.store.readLog('s1').some((r) => r.type === 'turn_failed')).toBe(true);
    expect(ends(w).some((d) => d.stopped)).toBe(false);
  });
});

describe('W52 T4: the review may start inside a long turn', () => {
  const MID = 'You are a background reviewer. The chat below is still in a long turn';
  const ended = (w: ReturnType<typeof setup>) => w.store.readLog('s1').filter((r) => r.type === 'turn_ended' && (r.data as { by?: string }).by === undefined).length;
  const result = (w: ReturnType<typeof setup>) => w.made[0]!.onLive({ type: 'tool_result', tool: 'Read', output: 'x' });

  it('3 calls with reviewEvery 2: the review request reaches the fake before the turn ends', async () => {
    const w = setup({ settings: { reviewEvery: 2 } });
    let endedThen = -1;
    let promptThen = '';
    await w.say(async () => {
      w.calls(3); result(w);
      await until(() => w.review.prompts.length === 1);
      endedThen = ended(w); promptThen = w.review.prompts[0]!;
    });
    await w.reviewed();
    expect(endedThen).toBe(0);
    expect(promptThen.startsWith(MID)).toBe(true);
  });

  it('inside a playbook run: no review before the run ends', async () => {
    const w = setup({ settings: { reviewEvery: 2 } });
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> Go.\n');
    let during = -1;
    w.before.push(() => { w.calls(3); result(w); during = w.made.length; });
    const open = () => w.store.readLog('s1').filter((r) => r.type === 'question').map((r) => r.data as { id: string; kind: string });
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => open().some((q) => q.kind === 'trust'));
    w.s.answer(open().find((q) => q.kind === 'trust')!.id, 'y');
    await until(() => w.store.readLog('s1').some((r) => r.type === 'turn_ended'));
    expect(during).toBe(1);
    expect(w.review.prompts).toHaveLength(0);
  });

  it('the turn itself is the same with the review off, and the review adds nothing to its messages', async () => {
    const turns = async (review: boolean) => {
      const w = setup({ settings: { reviewEvery: 2, review } });
      await w.say(async () => { w.calls(3); result(w); if (review) await until(() => w.review.prompts.length === 1); });
      await w.reviewed();
      return w.store.readLog('s1').filter((r) => r.type === 'message' || (r.type === 'turn_ended' && (r.data as { by?: string }).by === undefined)).map((r) => [r.type, (r.data as { text?: string }).text]);
    };
    expect(await turns(true)).toEqual(await turns(false));
  });

  it('reviewHold (the `reins ask` path): no review starts mid-turn', async () => {
    const w = setup({ settings: { reviewEvery: 2 } });
    w.s.reviewHold();
    await w.say(() => { w.calls(3); result(w); });
    expect(w.made).toHaveLength(1);
    expect(w.review.prompts).toHaveLength(0);
  });

  it('at the turn end right after a mid-turn review no second review starts, until reviewEvery more calls came', async () => {
    const w = setup({ settings: { reviewEvery: 2 } });
    await w.say(async () => { w.calls(3); result(w); await until(() => w.review.prompts.length === 1); });
    await w.reviewed();
    expect(w.made).toHaveLength(2);
    await w.say(() => w.calls(1)); await w.reviewed();
    expect(w.made).toHaveLength(2);
    await w.say(() => w.calls(1)); await w.reviewed();
    expect(w.made).toHaveLength(3);
  });
});

describe('the review helpers', () => {
  const row = (type: string, data: unknown): LogRow => ({ sessionId: 's', seq: 1, ts: 0, type, data });
  it('dueOf: calls and turns', () => {
    const calls = (n: number) => Array.from({ length: n }, () => row('engine', { type: 'tool_call', tool: 'Read' }));
    expect(dueOf(calls(10), { every: 10, memoryOn: false })).toEqual({ skill: true, memory: false });
    expect(dueOf(calls(9), { every: 10, memoryOn: false })).toBeUndefined();
    // a subagent's or helper's calls (a row with a step) are not the chat's own
    expect(dueOf(Array.from({ length: 12 }, () => row('engine', { type: 'tool_call', tool: 'Read', step: 'helper-1' })), { every: 10, memoryOn: false })).toBeUndefined();
    const turns = Array.from({ length: 10 }, () => row('message', { role: 'user', text: 'q' }));
    expect(dueOf(turns, { every: 10, memoryOn: true })).toEqual({ skill: false, memory: true });
    expect(dueOf(turns, { every: 10, memoryOn: false })).toBeUndefined();
    expect(dueOf([...turns.slice(1), row('message', { role: 'user', text: 'q', fromCards: true })], { every: 10, memoryOn: true })).toBeUndefined();
  });

  it('transcript: redacted, newest kept, bounded', () => {
    const rows = [row('message', { role: 'user', text: 'old words sk-SECRET1' }), ...Array.from({ length: 50 }, (_, i) => row('turn_ended', { text: `answer ${i} ${'x'.repeat(200)}` }))];
    const t = transcript(rows, (s) => s.replace(/sk-\w+/g, '[key]'), 2000);
    expect(t.length).toBeLessThan(2100);
    expect(t).toContain('answer 49');
    expect(t).not.toContain('old words');
    expect(t).toMatch(/^\[The earlier part is left out\.\]/);
    expect(transcript(rows.slice(0, 1), (s) => s.replace(/sk-\w+/g, '[key]'))).toBe('User: old words [key]');
  });
});
