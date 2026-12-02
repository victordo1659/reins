// W17 T2: the Reins agent tools in the API agent loop: the request lists them with their schemas, a call asks the host and runs onAgentTool.
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision, OpenOptions, Policy, ToolRequest } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { RESULT_CAP } from '../src/loop/tools.js';
import type { ModelRequest, WireEvent } from '../src/loop/types.js';
import type { Wire } from '../src/mods/types.js';
import { KEY, WIRES, loopTmp, rig, toolResults, type Rig, type WireId } from './loop-harness.js';

const FIND = AGENT_TOOL_SPECS.find((t) => t.name === 'reins_find_playbook')!;
const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
const ALLOW = async (_q?: ToolRequest): Promise<Decision> => ({ behavior: 'allow' });
const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
const calls = (...c: Array<ReturnType<typeof call>>) => ({ toolCalls: c });

let cwd = '';
beforeEach(() => { cwd = loopTmp('reins-agent-tools-'); });
afterEach(() => { fs.rmSync(cwd, { recursive: true, force: true }); });

const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const make = async (wire: WireId = 'anthropic-messages', o: Parameters<typeof rig>[1] = {}) => {
  const r = await rig(wire, { strictPairs: true, ...o });
  rigs.push(r);
  return r;
};
const start = (r: Rig, o: Partial<OpenOptions> = {}) => r.open({ cwd, policy: () => WRITE_MODE, ...o });
/** The tools of a request body as `{ name, schema }`, on either wire. */
const listed = (body: any): Array<{ name: string; schema: unknown }> =>
  (body.tools ?? []).map((t: any) => (t.function ? { name: t.function.name, schema: t.function.parameters } : { name: t.name, schema: t.input_schema }));
const run = async (name: string, args: unknown, o: Partial<OpenOptions>, wire: WireId = 'anthropic-messages') => {
  const r = await make(wire);
  r.push(calls(call('a', name, args)), { text: 'done' });
  const s = await start(r, o);
  const res = await s.turn('go');
  return { r, res, answer: toolResults(r.fake.requests[1]!.body)[0]?.content };
};

describe('the request lists the agent tools', () => {
  for (const wire of WIRES) {
    it(`${wire}: every agentTools entry with its schema, after the loop's own tools`, async () => {
      const r = await make(wire);
      r.push({ text: 'hi' });
      const s = await start(r, { onAgentTool: async () => 'x', agentTools: AGENT_TOOL_SPECS });
      await s.turn('go');
      const tools = listed(r.fake.requests[0]!.body);
      for (const t of AGENT_TOOL_SPECS) expect(tools).toContainEqual({ name: t.name, schema: t.schema });
      expect(tools.map((t) => t.name).slice(0, 3)).toContain('Read');
      expect(tools.findIndex((t) => t.name === 'Read')).toBeLessThan(tools.findIndex((t) => t.name === FIND.name));
    });
  }

  it('a model with tools off gets none of them', async () => {
    const r = await make('anthropic-messages', { manifest: { models: [{ id: 'm', context: 1000, maxOutput: 100, tools: false, price: { input: 1, output: 2 } }] } });
    r.push({ text: 'hi' });
    const s = await start(r, { onAgentTool: async () => 'x', agentTools: AGENT_TOOL_SPECS });
    await s.turn('go');
    expect(r.fake.requests[0]!.body.tools).toBeUndefined();
  });

  it('with no onAgentTool the agent tools are not listed and a call is no such tool', async () => {
    const { r, answer } = await run('reins_find_playbook', { query: 'x' }, { agentTools: AGENT_TOOL_SPECS });
    expect(listed(r.fake.requests[0]!.body).map((t) => t.name)).not.toContain('reins_find_playbook');
    expect(answer).toMatch(/^Reins has no tool reins_find_playbook/);
  });

  it('a call to a name nobody offers lists the host tools too, so a found tool called by its own name sees the way in', async () => {
    const { answer } = await run('mcp__fake__echo', { text: 'x' }, { onAgentTool: async () => 'x', agentTools: AGENT_TOOL_SPECS });
    expect(answer).toMatch(/^Reins has no tool mcp__fake__echo; use one of: Read, /);
    for (const s of AGENT_TOOL_SPECS) expect(answer).toContain(s.name);
  });

  it('a loop tool name wins over a host tool of the same name', async () => {
    const r = await make();
    r.push({ text: 'hi' });
    const s = await start(r, { onAgentTool: async () => 'x', agentTools: [{ name: 'Read', description: 'HOST READ', schema: { type: 'object' } }] });
    await s.turn('go');
    const reads = (r.fake.requests[0]!.body.tools as any[]).filter((t) => t.name === 'Read');
    expect(reads).toHaveLength(1);
    expect(reads[0].description).not.toContain('HOST READ');
  });
});

describe('a call to an agent tool', () => {
  it('asks onApprove with the id and the bare name, runs onAgentTool on allow, and the result goes to the model', async () => {
    const asked: ToolRequest[] = [];
    const ran: Array<[string, unknown]> = [];
    const { answer } = await run('reins_find_playbook', { query: 'add route' }, {
      agentTools: AGENT_TOOL_SPECS,
      onApprove: async (q) => { asked.push(q); return { behavior: 'allow' }; },
      onAgentTool: async (n, a) => { ran.push([n, a]); return 'Found: add-route'; },
    });
    expect(asked).toEqual([{ tool: 'reins_find_playbook', input: { query: 'add route' }, id: 'a', agent: 'reins_find_playbook' }]);
    expect(ran).toEqual([['reins_find_playbook', { query: 'add route' }]]);
    expect(answer).toBe('Found: add-route');
  });

  it('a deny says the user\'s words and runs nothing', async () => {
    let ran = 0;
    const { answer } = await run('reins_save_playbook', { name: 'x', text: 't' }, {
      agentTools: AGENT_TOOL_SPECS,
      onApprove: async () => ({ behavior: 'deny', message: 'The user said no.' }),
      onAgentTool: async () => { ran++; return 'saved'; },
    });
    expect(answer).toBe('The user said no.');
    expect(ran).toBe(0);
  });

  it('the answer is redacted and cut like any tool result', async () => {
    const { answer } = await run('reins_find_playbook', { query: 'x' }, {
      agentTools: AGENT_TOOL_SPECS, onApprove: ALLOW,
      onAgentTool: async () => `key ${KEY} ${'z'.repeat(RESULT_CAP + 500)}`,
    });
    expect(answer).not.toContain(KEY);
    expect(answer!.length).toBeLessThanOrEqual(RESULT_CAP);
  });

  it('a throw from onAgentTool is a plain error result', async () => {
    const { answer } = await run('reins_find_playbook', { query: 'x' }, {
      agentTools: AGENT_TOOL_SPECS, onApprove: ALLOW, onAgentTool: async () => { throw new Error('boom'); },
    });
    expect(answer).toBe('reins_find_playbook failed: boom');
  });

  it('an input that is not an object is a plain error and runs nothing', async () => {
    let ran = 0;
    const r = await make();
    r.push({ toolCalls: [{ id: 'a', name: 'reins_find_playbook', args: '[1]' }] }, { text: 'done' });
    const s = await start(r, { agentTools: AGENT_TOOL_SPECS, onApprove: ALLOW, onAgentTool: async () => { ran++; return 'x'; } });
    await s.turn('go');
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toMatch(/must be a JSON object/);
    expect(ran).toBe(0);
  });

  it('an abort drops the result: the call is stubbed and the turn ends at once', async () => {
    const r = await make();
    r.push(calls(call('a', 'reins_find_playbook', { query: 'x' })));
    let started!: () => void;
    const began = new Promise<void>((ok) => { started = ok; });
    const s = await start(r, { agentTools: AGENT_TOOL_SPECS, onApprove: ALLOW, onAgentTool: () => { started(); return new Promise<string>(() => {}); } });
    const turn = s.turn('go');
    await began;
    await s.interrupt();
    const res = await turn;
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'tool_result', tool: 'reins_find_playbook', output: 'Interrupted; the tool did not finish.' }));
  });
});

describe('the done check: a wire that may call only the tools it was offered', () => {
  it('calls reins_find_playbook, which the request lists, and gets the host\'s answer', async () => {
    const seen: ModelRequest[] = [];
    const wire: Wire = {
      async *call(req): AsyncIterable<WireEvent> {
        seen.push(req);
        const offered = new Set((req.tools ?? []).map((t) => t.name));
        const last = req.messages.at(-1)!;
        if (last.role === 'user' && last.blocks.some((b) => b.type === 'tool_result')) yield { type: 'text', text: 'ok' };
        else if (offered.has('reins_find_playbook')) yield { type: 'tool_call', id: 'a', name: 'reins_find_playbook', args: '{"query":"route"}' };
        else yield { type: 'text', text: 'no such tool offered' };
        yield { type: 'usage', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 } };
        yield { type: 'done' };
      },
    };
    const r = await make('anthropic-messages', { wire });
    const s = await start(r, { agentTools: AGENT_TOOL_SPECS, onApprove: ALLOW, onAgentTool: async () => 'HOST ANSWER' });
    const res = await s.turn('go');
    expect(res.text).toBe('ok');
    const results = seen[1]!.messages.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool_result' ? [b.content] : [])));
    expect(results).toEqual(['HOST ANSWER']);
  });
});

describe('reins_skill in the loop', () => {
  const SKILL = AGENT_TOOL_SPECS.find((t) => t.name === 'reins_skill')!;
  it('the request lists it with an optional name and file, and a call reaches onAgentTool with them', async () => {
    const ran: unknown[] = [];
    const { r, answer } = await run('reins_skill', { name: 'release-notes', file: 'extra.md' }, {
      agentTools: [SKILL], onApprove: ALLOW, onAgentTool: async (n, a) => { ran.push([n, a]); return 'SKILL TEXT'; },
    });
    expect(listed(r.fake.requests[0]!.body)).toContainEqual({ name: 'reins_skill', schema: SKILL.schema });
    expect(ran).toEqual([['reins_skill', { name: 'release-notes', file: 'extra.md' }]]);
    expect(answer).toBe('SKILL TEXT');
    expect((SKILL.schema as { required: string[] }).required).toEqual([]);
  });
});