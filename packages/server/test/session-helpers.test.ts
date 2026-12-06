// W30 4b: reins_helpers in a chat. A scripted engine stands in for the loop: the parent asks the approval and calls `onAgentTool` inside its turn, the children
// are engines opened through `openSubagent` (their turns wait at a barrier until all have started).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTool, type EngineSession, type OpenOptions } from '@reins/core';
import { PassThrough } from 'node:stream';
import { AGENT_TOOL_SPECS, SPEND_UNKNOWN_WORDS } from '../src/agent-tools.js';
import type { CliCtx } from '../src/cli-command.js';
import type { Host } from '../src/cli-host.js';
import { watch } from '../src/cli-terminal.js';
import type { LogRow } from '../src/store.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-hl-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);
const TASKS = [
  { name: 'cat', prompt: 'Write cat.', files: ['src/cat.rs'] },
  { name: 'sort', prompt: 'Write sort.', files: ['src/sort.rs'] },
  { name: 'scan', prompt: 'Look around.' },
];

interface Opts { knowl?: boolean; cap?: number; childCost?: number | null; parentCosts?: Array<number | null>; subagentApprovals?: 'ask' | 'deny' }

async function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  if (o.cap !== undefined) store.putSetting('chatCapUsd', o.cap);
  if (o.subagentApprovals) store.putSetting('subagentApprovals', o.subagentApprovals);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  let started = 0;
  let barrier: () => void = () => {};
  const everyone = new Promise<void>((r) => { barrier = r; });
  const startedBeforeAnswer: number[] = [];
  const inTurn: Array<() => Promise<void>> = [];
  const childPrompts: string[] = [];
  const costs = [...(o.parentCosts ?? [])];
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
            if (k > 0) childPrompts.push(textOf(text));
            if (k === 0) { await inTurn.shift()?.(); const c = costs.shift(); return c === null ? { text: 'ok', events: [] } : { text: 'ok', events: [], cost: c ?? 0.01 }; }
            if (++started === 3) barrier();
            await everyone;
            startedBeforeAnswer.push(started);
            e.onLive({ type: 'tool_call', tool: 'Read', input: { file_path: 'a' } });
            e.onLive({ type: 'text', text: `CHILD WORDS ${k}` });
            return o.childCost === null ? { text: `done ${k}`, events: [] } : { text: `done ${k}`, events: [], cost: o.childCost ?? 0.02 };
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
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      suggest: async () => ({ error: 'none' }),
    },
    // a stand-in memory backend whose only tool is knowl_store, as the engine's hostConfig asks for it
    ...(o.knowl ? { memory: { hostConfig: async () => ({ tools: [{ name: 'knowl_store' }] }), noteTool: () => {} } as unknown as SessionDeps['memory'] } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  /** A message whose parent turn runs `f` first, as the engine does a tool call. */
  const message = async (f: () => Promise<void>, text = 'go') => { inTurn.push(f); expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const helpers = async (input: unknown): Promise<string> => {
    const d = await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' });
    expect(d.behavior).toBe('allow');
    return textOf(await opens[0]!.onAgentTool!('reins_helpers', input));
  };
  const turnEnded = () => store.readLog('s1').filter((r) => r.type === 'turn_ended').map((r) => r.data as { cost?: number; unknown?: boolean });
  return { s, store, cwd, made, opens, startedBeforeAnswer, message, helpers, turnEnded, childPrompts };
}

describe('reins_helpers', () => {
  it('runs the children at once and gives the parent the quoted results in its own turn', async () => {
    const w = await setup();
    let text = '';
    let endedInside = -1;
    await w.message(async () => { text = await w.helpers({ tasks: TASKS }); endedInside = w.turnEnded().length; });
    expect(w.startedBeforeAnswer).toEqual([3, 3, 3]);
    expect(w.opens).toHaveLength(4);
    for (const n of ['cat', 'sort', 'scan']) expect(text).toContain(`Result of subagent "${n}"`);
    expect(text).toContain('quoted as data');
    expect(text).toContain('done 1');
    expect(text).toContain('done 3');
    expect(endedInside).toBe(0);   // the answer came inside the parent's turn
    expect(w.turnEnded()).toHaveLength(1);   // and the turn went on and ended once
  });

  it('the old wrapped call, reins_call { id: tool:reins_helpers }, still runs the same', async () => {
    const w = await setup();
    let text = '';
    await w.message(async () => {
      const input = { id: 'tool:reins_helpers', input: { tasks: TASKS } };
      expect((await w.made[0]!.onApprove({ tool: 'reins_call', input, agent: 'reins_call' })).behavior).toBe('allow');
      text = textOf(await w.opens[0]!.onAgentTool!('reins_call', input));
    });
    expect(text).toContain('Result of subagent "cat"');
  });

  it('logs each child\'s tool calls under its helper step, and a child\'s write request goes through subagentApprovals', async () => {
    const w = await setup({ subagentApprovals: 'deny' });
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    const rows = w.store.readLog('s1').filter((r) => r.type === 'engine').map((r) => r.data as { type: string; step?: string });
    for (const step of ['helper-1', 'helper-2', 'helper-3']) expect(rows.some((r) => r.type === 'tool_call' && r.step === step)).toBe(true);
    const d = await w.made[1]!.onApprove({ tool: 'Write', input: { file_path: path.join(w.cwd, 'src', 'cat.rs') } });
    expect(d.behavior).toBe('deny');
  });

  it('a helper writes only its own files; a helper without files only reads', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    const at = (k: number, tool: string, file: string) => checkTool(w.opens[k]!.policy(), tool, { file_path: file, command: file }, w.cwd);
    expect(at(1, 'Write', 'src/cat.rs')).toBeNull();
    expect(at(1, 'Write', 'src/sort.rs')).toMatch(/only its own files/);
    expect(at(1, 'Write', 'Cargo.toml')).toMatch(/only its own files/);
    expect(at(2, 'Write', 'src/cat.rs')).toMatch(/only its own files/);
    expect(at(1, 'Bash', 'cat src/sort.rs')).toMatch(/guarded/);
    expect(at(3, 'Write', 'src/cat.rs')).toMatch(/read-only/);
    expect(at(3, 'Bash', 'cargo test')).toMatch(/read-only/);
    expect(at(3, 'Read', 'src/cat.rs')).toBeNull();
  });

  it('spend: the parent\'s room drops by the children\'s cost before its next call, turn_ended holds it, and each child gets at most a third', async () => {
    const w = await setup({ cap: 1 });
    const room: Array<number | undefined> = [];
    await w.message(async () => { room.push(w.opens[0]!.usdRoom!()); await w.helpers({ tasks: TASKS }); room.push(w.opens[0]!.usdRoom!()); });
    expect(room[0]).toBeCloseTo(1, 9);
    expect(room[1]).toBeCloseTo(1 - 3 * 0.02, 9);
    for (const k of [1, 2, 3]) expect(w.opens[k]!.usdRoom!()).toBeLessThanOrEqual(1 / 3 + 1e-9);
    expect(w.turnEnded()).toHaveLength(1);
    expect(w.turnEnded()[0]!.cost).toBeCloseTo(0.01 + 3 * 0.02, 9);
    expect(w.opens[1]!.maxUsd).toBeUndefined();
  });

  it('a child whose cost is not known makes the turn\'s cost unknown', async () => {
    const w = await setup({ cap: 1, childCost: null });
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    expect(w.turnEnded()[0]!.unknown).toBe(true);
  });

  it('is refused when the chat\'s spend is not known', async () => {
    const w = await setup({ cap: 1, parentCosts: [null] });
    await w.message(async () => {});   // a turn with no cost: the spend is not known now
    let text = '';
    await w.message(async () => { text = await w.helpers({ tasks: TASKS }); });
    expect(text).toBe(SPEND_UNKNOWN_WORDS);
    expect(w.opens).toHaveLength(1);
  });

  it('a helper\'s opening prompt holds its own part, its files and "one of N", not the user\'s message', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS }); }, 'Use subagents for this: write cat, sort and scan.');
    expect(w.childPrompts).toHaveLength(3);
    const first = w.childPrompts.find((p) => p.includes('Write cat.'))!;
    expect(first).toMatch(/helper 1 of 3/);
    expect(first).toContain('src/cat.rs');
    expect(first).not.toContain('Write sort.');
    for (const p of w.childPrompts) expect(p).not.toMatch(/Use subagents|whole job/);
    expect(w.childPrompts.find((p) => p.includes('Look around.'))).toMatch(/only read/);
  });

  it('the terminal shows a started and a done line per helper, not what a helper said or did', async () => {
    const w = await setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    const all = w.store.readLog('s1');
    expect(all.some((r) => r.type === 'engine' && String((r.data as { text?: string }).text).startsWith('CHILD WORDS'))).toBe(true);   // kept in the step rows
    const host = { own: true, url: '', call: async () => ({ status: 200, json: {} }), release: async () => {}, close: async () => {}, rows: (_o: string[], onRow: (r: LogRow) => void) => { setTimeout(() => all.forEach(onRow), 0); return () => {}; } } as unknown as Host;
    let out = '';
    const c = { dir: 'home', io: { tty: false, stdin: new PassThrough(), env: {} }, out: (s: string) => { out += `${s}\n`; }, err: () => {} } as unknown as CliCtx;
    await watch(host, c, ['s1'], { since: 0 });
    for (const [n, name] of [[1, 'cat'], [2, 'sort'], [3, 'scan']] as const) {
      expect(out).toContain(`Helper ${n} (${name}) started.`);
      expect(out).toContain(`Helper ${n} (${name}) done, $0.02.`);
    }
    expect(out).not.toContain('CHILD WORDS');
    expect(out).not.toMatch(/Read/);
  });

  it('a large job (10 calls, 3 files) gets the note that offers reins_suggest_playbook, with no "comes back" condition; the tool and its guidance carry none either', async () => {
    const w = await setup();
    await w.message(async () => {});
    const add = (type: string, data: unknown) => w.store.appendLog('s1', { type, data });
    add('message', { role: 'user', text: 'Build the whole thing.' });
    for (let i = 0; i < 10; i++) add('engine', { type: 'tool_call', tool: 'Read' });
    for (const f of ['a', 'b', 'c']) add('agent_edit', { file: f });
    expect(await w.opens[0]!.hostNotes!()).toEqual([]);   // not in the middle of the job
    const [note] = await w.opens[0]!.hostNotes!(true);
    expect(note).toContain('tool:reins_suggest_playbook');
    expect(await w.opens[0]!.hostNotes!(true)).toEqual([]);   // once per chat
    add('message', { role: 'user', text: 'And again.' });
    expect(await w.opens[0]!.hostNotes!(true)).toEqual([]);
    expect(note).not.toMatch(/again|comes back/);
    expect(AGENT_TOOL_SPECS.find((t) => t.name === 'reins_suggest_playbook')!.description).not.toMatch(/comes? back/);
    expect(fs.readFileSync(path.join(__dirname, '../src/mods/guidance-claude-code/40-save.md'), 'utf8')).not.toMatch(/comes? back/);  });

  it('the final-answer note also asks for lasting findings in Knowl, only when Knowl is on', async () => {
    const note = async (knowl: boolean) => {
      const w = await setup({ knowl });
      await w.message(async () => {});
      if (knowl) await w.made[0]!.hostConfig!('claude-sub');
      const add = (type: string, data: unknown) => w.store.appendLog('s1', { type, data });
      add('message', { role: 'user', text: 'Build the whole thing.' });
      for (let i = 0; i < 10; i++) add('engine', { type: 'tool_call', tool: 'Read' });
      for (const f of ['a', 'b', 'c']) add('agent_edit', { file: f });
      return (await w.opens[0]!.hostNotes!(true))[0]!;
    };
    const on = await note(true);
    expect(on).toContain('knowl_store');
    expect(on).toContain('knowl_update');
    expect(on).toContain('1 to 3 lasting findings');
    expect(on).toContain('tool:reins_suggest_playbook');
    expect(await note(false)).not.toMatch(/knowl/);
  });

  it('a small fix (5 calls, 1 file) gets only the Knowl findings note, once, and none without Knowl', async () => {
    const note = async (knowl: boolean, calls: number, files: number) => {
      const w = await setup({ knowl });
      await w.message(async () => {});
      if (knowl) await w.made[0]!.hostConfig!('claude-sub');
      const add = (type: string, data: unknown) => w.store.appendLog('s1', { type, data });
      add('message', { role: 'user', text: 'npm test fails, fix it.' });
      for (let i = 0; i < calls; i++) add('engine', { type: 'tool_call', tool: 'Read' });
      for (let i = 0; i < files; i++) add('agent_edit', { file: `f${i}` });
      return [await w.opens[0]!.hostNotes!(true), await w.opens[0]!.hostNotes!(true)];
    };
    const [first, again] = await note(true, 5, 1);
    expect(first).toHaveLength(1);
    expect(first![0]).toContain('knowl_store');
    expect(first![0]).not.toContain('reins_suggest_playbook');
    expect(again).toEqual([]);
    expect((await note(true, 4, 1))[0]).toEqual([]);
    expect((await note(true, 5, 0))[0]).toEqual([]);
    expect((await note(false, 5, 1))[0]).toEqual([]);
  });

  it('refuses a bad task list in words, with no helper opened', async () => {
    const w = await setup();
    let text = '';
    await w.message(async () => { text = await w.helpers({ tasks: [TASKS[0]] }); });
    expect(text).toMatch(/helpers take 2 to 6 tasks/);
    expect(w.opens).toHaveLength(1);
  });
});
