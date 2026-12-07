// W17 T6: the session seam of the loop's host tools: which agent tools a chat is offered, the memory backend's tools (never asked, reach memory.callTool,
// the fence denies them), and the work rules on every open.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Decision, EngineSession, OpenOptions } from '@reins/core';
import type { HostConfig } from '../src/mods/types.js';
import { NOT_APPROVED_WORDS } from '../src/agent-tools.js';
import type { SessionMemory } from '../src/memory.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w17-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const BACKEND_TOOLS = [{ name: 'knowl_store', description: 'Save a note', schema: { type: 'object' } }, { name: 'knowl_query', description: 'Find notes', schema: { type: 'object' } }];
const AGENT_STUB: NonNullable<SessionDeps['agentTools']> = {
  repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
  stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
  mcpLabels: () => [], blocks: () => [],
};

interface Opts { agentTools?: boolean; files?: boolean; memory?: boolean; fenced?: boolean; fence?: boolean; auto?: boolean }

async function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const opens: OpenOptions[] = [];
  const asks: Array<(h: string) => Promise<HostConfig | undefined>> = [];
  const approvals: Array<(r: { tool: string; input: unknown; agent?: string }) => Promise<Decision>> = [];
  const makeEngine: MakeEngine = ({ onApprove, hostConfig }) => {
    approvals.push(onApprove);
    if (hostConfig) asks.push(hostConfig);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', turn: async () => ({ text: 'ok', events: [], cost: 0 }), compact: async () => ({ text: '', events: [] }),
          interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        };
        return s;
      },
    };
  };
  const calls: Array<{ cwd: string; name: string; input: unknown; signal: AbortSignal }> = [];
  const memory = {
    beforeTurn: async () => '', storeRun: () => {}, noteTool: () => {}, release: () => {},
    hostConfig: async (): Promise<HostConfig> => ({ tools: BACKEND_TOOLS, guidance: 'G' }),
    callTool: async (c: string, name: string, input: unknown, signal: AbortSignal) => { calls.push({ cwd: c, name, input, signal }); return `answer of ${name}`; },
  } as unknown as SessionMemory;
  const deps: SessionDeps = {
    store, makeEngine, dir: tmp(),
    workRules: () => 'RULES',
    ...(o.agentTools ? { agentTools: AGENT_STUB } : {}),
    ...(o.files ? { memoryFiles: { block: () => ({ skipped: [] }), move: async () => undefined, apply: async () => ({ answer: 'ok', changes: [] }) } } : {}),
    ...(o.memory ? { memory } : {}),
    ...(o.fenced || o.fence ? { parallel: { fenced: () => !!o.fenced, capWords: () => undefined, approve: () => (o.fence ? 'fence' as const : undefined) } } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  expect(s.message('go')).toEqual({ ok: true });
  await s.idle();
  const questions = () => store.readLog('s1').filter((r) => r.type === 'question').map((r) => r.data as { kind: string });
  return { s, opens, asks, approvals, calls, questions, cwd };
}

const names = (o: OpenOptions) => (o.agentTools ?? []).map((t) => t.name);

describe('which agent tools a chat is offered', () => {
  it('the loader comes with deps.agentTools, reins_memory only with the memory files', async () => {
    expect(names((await setup({ agentTools: true })).opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
    expect(names((await setup({ files: true })).opens[0]!)).toEqual(['reins_memory']);
    expect(names((await setup({ agentTools: true, files: true })).opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_memory', 'reins_find', 'reins_load', 'reins_call']);
    const none = (await setup()).opens[0]!;
    expect(none.agentTools).toBeUndefined();
    expect(none.onAgentTool).toBeUndefined();
  });

  it('a fenced task gets no agent tools and no callback, but does get the work rules', async () => {
    const x = await setup({ agentTools: true, files: true, memory: true, fenced: true });
    expect(x.opens[0]!.agentTools).toBeUndefined();
    expect(x.opens[0]!.onAgentTool).toBeUndefined();
    expect(x.opens[0]!.workRules).toBe('RULES');
  });

  it('every chat open carries the work rules, with or without agent tools', async () => {
    expect((await setup()).opens[0]!.workRules).toBe('RULES');
    expect((await setup({ agentTools: true })).opens[0]!.workRules).toBe('RULES');
  });

  it('a memory chat gets the callback even with no agent tools, so the engine can ask for the backend tools', async () => {
    expect((await setup({ memory: true })).opens[0]!.onAgentTool).toBeDefined();
  });
});

describe('the memory backend tools', () => {
  const ask = async (x: Awaited<ReturnType<typeof setup>>, name: string) => {
    await x.asks[0]!('reins');
    return x.approvals[0]!({ tool: name, input: { q: 1 }, agent: name });
  };

  it('never ask, and reach memory.callTool with the folder, name and input', async () => {
    const x = await setup({ memory: true });
    expect(await ask(x, 'knowl_store')).toEqual({ behavior: 'allow' });
    expect(x.questions().filter((q) => q.kind === 'tool')).toEqual([]);
    expect(await x.opens[0]!.onAgentTool!('knowl_store', { q: 1 })).toBe('answer of knowl_store');
    expect(x.calls).toHaveLength(1);
    expect(x.calls[0]).toMatchObject({ cwd: x.cwd, name: 'knowl_store', input: { q: 1 } });
    expect(x.calls[0]!.signal.aborted).toBe(false);
    // The yes was good for one call.
    expect(await x.opens[0]!.onAgentTool!('knowl_store', {})).toBe(NOT_APPROVED_WORDS);
    expect(x.calls).toHaveLength(1);
  });

  it('a name the backend did not list is not a backend tool: it asks like any other agent tool', async () => {
    const x = await setup({ memory: true });
    await x.asks[0]!('reins');
    // After the turn a card cannot open, so a tool that must ask is denied; a backend tool is allowed in the same place (the test above).
    expect((await x.approvals[0]!({ tool: 'other_tool', input: {}, agent: 'other_tool' })).behavior).toBe('deny');
  });

  it('the parallel fence denies them and nothing reaches the backend', async () => {
    const x = await setup({ memory: true, fence: true });
    const d = await ask(x, 'knowl_store');
    expect(d.behavior).toBe('deny');
    expect(await x.opens[0]!.onAgentTool!('knowl_store', {})).toBe(NOT_APPROVED_WORDS);
    expect(x.calls).toEqual([]);
  });
});
