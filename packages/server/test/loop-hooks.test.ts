// W24 T5: the engine's hook members (`preTool`, `postTool`) and host tools read each turn. A fake model, no process.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Decision, ToolRequest } from '@reins/core';
import type { EngineHost, HostConfig } from '../src/mods/types.js';
import { loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

const policy = () => ({ mode: 'write' as const, guards: [], allowShell: true });
const CFG: HostConfig = { tools: [{ name: 'mem_query', description: 'Ask the notes', schema: { type: 'object', properties: {} } }] };
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const make = async (host: Partial<EngineHost>) => {
  const r = await rig('anthropic-messages', { strictPairs: true, host });
  rigs.push(r);
  return r;
};
const callOf = (id: string, name: string, args: unknown = {}) => ({ id, name, args: JSON.stringify(args) });
const resultsOf = (r: Rig, n: number) => toolResults(r.fake.requests[n]!.body);

describe('PreToolUse (engine.preTool)', () => {
  it('a block: no run, the result is the reason, refusal and hook events go out, and no card was asked', async () => {
    const onApprove = vi.fn(async (_q: ToolRequest): Promise<Decision> => ({ behavior: 'allow' }));
    const ran = vi.fn(async () => 'RAN');
    const r = await make({ hostConfig: async () => CFG, preTool: async () => 'No notes today.' });
    r.push({ toolCalls: [callOf('a', 'mem_query')] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onApprove, onAgentTool: ran });
    const res = await s.turn('go');
    expect(ran).not.toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
    expect(resultsOf(r, 1)).toEqual([{ id: 'a', content: 'No notes today.' }]);
    expect(res.events).toContainEqual({ type: 'refusal', reason: 'No notes today.' });
    expect(res.events).toContainEqual({ type: 'hook', event: 'pre-tool', tool: 'mem_query', decision: 'deny', reason: 'No notes today.' });
  });

  it('a pass: the call asks and runs as before; the hook got the tool, the raw input and the call id', async () => {
    const pre = vi.fn(async (_t: string, _i: unknown, _id: string | undefined, _s: AbortSignal) => undefined);
    const onApprove = vi.fn(async (_q: ToolRequest): Promise<Decision> => ({ behavior: 'allow' }));
    const r = await make({ hostConfig: async () => CFG, preTool: pre });
    r.push({ toolCalls: [callOf('a', 'mem_query', { q: 1 })] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onApprove, onAgentTool: async () => 'RAN' });
    await s.turn('go');
    expect(pre.mock.calls[0]!.slice(0, 3)).toEqual(['mem_query', { q: 1 }, 'a']);
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(resultsOf(r, 1)).toEqual([{ id: 'a', content: 'RAN' }]);
  });

  it('a hook that throws blocks the call (fail closed)', async () => {
    const ran = vi.fn(async () => 'RAN');
    const r = await make({ hostConfig: async () => CFG, preTool: async () => { throw new Error('boom'); } });
    r.push({ toolCalls: [callOf('a', 'mem_query')] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: ran });
    await s.turn('go');
    expect(ran).not.toHaveBeenCalled();
    expect(resultsOf(r, 1)[0]!.content).toContain('Blocked by Reins: internal error (boom)');
  });

  it('in the parallel read batch: the blocked call is not run, the results stay in the model order', async () => {
    const cwd = loopTmp('reins-lh-');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'AAA\n');
    fs.writeFileSync(path.join(cwd, 'b.txt'), 'BBB\n');
    const order: string[] = [];
    const r = await make({ preTool: async (_t, input) => { order.push((input as { file_path: string }).file_path); return String((input as { file_path: string }).file_path).endsWith('a.txt') ? 'a is shut' : undefined; } });
    r.push({ toolCalls: [callOf('1', 'Read', { file_path: 'a.txt' }), callOf('2', 'Read', { file_path: 'b.txt' })] }, { text: 'done' });
    const s = await r.open({ cwd, policy });
    const res = await s.turn('go');
    const got = resultsOf(r, 1);
    expect(got.map((x) => x.id)).toEqual(['1', '2']);
    expect(got[0]!.content).toBe('a is shut');
    expect(got[1]!.content).toContain('BBB');
    expect(order).toEqual(['a.txt', 'b.txt']);
    expect((res.events ?? []).filter((e) => e.type === 'refusal')).toHaveLength(1);
  });

  it('Stop during a hanging hook ends the turn at once', async () => {
    const r = await make({ hostConfig: async () => CFG, preTool: () => new Promise<string | undefined>(() => {}) });
    r.push({ toolCalls: [callOf('a', 'mem_query')] });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: async () => 'RAN' });
    r.host.onLive = (e) => { if (e.type === 'tool_call') setTimeout(() => void s.interrupt(), 30); };
    const at = Date.now();
    const res = await s.turn('go');
    expect(Date.now() - at).toBeLessThan(1500);
    expect(res.text).toBe('');
    expect(r.fake.requests).toHaveLength(1);
  });
});

describe('PreToolUse ask ({ ask }: a rule puts the call to a person)', () => {
  const shell = process.platform === 'win32' ? 'PowerShell' : 'Bash';
  const ask = async () => ({ ask: 'Rule: x' });

  it('a Read gets a card with the rule words and human; yes runs it', async () => {
    const cwd = loopTmp('reins-lh-');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'AAA\n');
    const onApprove = vi.fn(async (_q: ToolRequest): Promise<Decision> => ({ behavior: 'allow' }));
    const r = await make({ preTool: ask });
    r.push({ toolCalls: [callOf('1', 'Read', { file_path: 'a.txt' })] }, { text: 'done' });
    await (await r.open({ cwd, policy, onApprove })).turn('go');
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove.mock.calls[0]![0]).toMatchObject({ tool: 'Read', input: { file_path: 'a.txt' }, reason: 'Rule: x', human: true });
    expect(resultsOf(r, 1)[0]!.content).toContain('AAA');
  });

  it('a shell call: the card says Rule: x and human; no settles the user\'s no, with no refusal event', async () => {
    const onApprove = vi.fn(async (_q: ToolRequest): Promise<Decision> => ({ behavior: 'deny', message: 'The user said no.' }));
    const r = await make({ preTool: ask });
    r.push({ toolCalls: [callOf('1', shell, { command: 'echo hi' })] }, { text: 'done' });
    const res = await (await r.open({ cwd: loopTmp('reins-lh-'), policy, onApprove })).turn('go');
    expect(onApprove.mock.calls[0]![0]).toMatchObject({ tool: shell, reason: 'Rule: x', human: true });
    expect(resultsOf(r, 1)).toEqual([{ id: '1', content: 'The user said no.' }]);
    expect((res.events ?? []).filter((e) => e.type === 'refusal')).toHaveLength(0);
  });

  it('in the parallel read batch: the ask call is asked in model order before the batch runs; the others still run', async () => {
    const cwd = loopTmp('reins-lh-');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'AAA\n');
    fs.writeFileSync(path.join(cwd, 'b.txt'), 'BBB\n');
    const order: string[] = [];
    const onApprove = vi.fn(async (q: ToolRequest): Promise<Decision> => { order.push(`ask:${q.input.file_path}`); return { behavior: 'deny', message: 'The user said no.' }; });
    const r = await make({ preTool: async (_t, input) => { order.push(`pre:${(input as { file_path: string }).file_path}`); return (input as { file_path: string }).file_path === 'a.txt' ? { ask: 'Rule: x' } : undefined; } });
    r.push({ toolCalls: [callOf('1', 'Read', { file_path: 'a.txt' }), callOf('2', 'Read', { file_path: 'b.txt' })] }, { text: 'done' });
    const res = await (await r.open({ cwd, policy, onApprove })).turn('go');
    const got = resultsOf(r, 1);
    expect(got.map((x) => x.id)).toEqual(['1', '2']);
    expect(got[0]!.content).toBe('The user said no.');
    expect(got[1]!.content).toContain('BBB');
    expect(order).toEqual(['pre:a.txt', 'ask:a.txt', 'pre:b.txt']);
    expect((res.events ?? []).filter((e) => e.type === 'refusal')).toHaveLength(0);
  });
});

describe('PostToolUse (engine.postTool)', () => {
  it('its words are added to the result, with a hook event; the hook got the output', async () => {
    const post = vi.fn(async (_t: string, _i: unknown, _o: string, _s: AbortSignal) => '[hook x] check this');
    const r = await make({ hostConfig: async () => CFG, postTool: post });
    r.push({ toolCalls: [callOf('a', 'mem_query', { q: 1 })] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: async () => 'OUT' });
    const res = await s.turn('go');
    expect(post.mock.calls[0]!.slice(0, 3)).toEqual(['mem_query', { q: 1 }, 'OUT']);
    expect(resultsOf(r, 1)).toEqual([{ id: 'a', content: 'OUT\n\n[hook x] check this' }]);
    expect(res.events).toContainEqual({ type: 'hook', event: 'post-tool', tool: 'mem_query', decision: 'block', reason: '[hook x] check this' });
  });

  it('nothing to add: the result is as it was', async () => {
    const r = await make({ hostConfig: async () => CFG, postTool: async () => undefined });
    r.push({ toolCalls: [callOf('a', 'mem_query')] }, { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: async () => 'OUT' });
    await s.turn('go');
    expect(resultsOf(r, 1)).toEqual([{ id: 'a', content: 'OUT' }]);
  });

  it('in the parallel read batch too', async () => {
    const cwd = loopTmp('reins-lh-');
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'AAA\n');
    const r = await make({ postTool: async () => 'MORE' });
    r.push({ toolCalls: [callOf('1', 'Read', { file_path: 'a.txt' })] }, { text: 'done' });
    await (await r.open({ cwd, policy })).turn('go');
    expect(resultsOf(r, 1)[0]!.content).toMatch(/AAA[\s\S]*\n\nMORE$/);
  });

  it('Stop during a hanging hook ends the turn at once', async () => {
    const r = await make({ hostConfig: async () => CFG, postTool: () => new Promise<string | undefined>(() => {}) });
    r.push({ toolCalls: [callOf('a', 'mem_query')] });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: async () => 'OUT' });
    r.host.onLive = (e) => { if (e.type === 'tool_call') setTimeout(() => void s.interrupt(), 30); };
    const at = Date.now();
    await s.turn('go');
    expect(Date.now() - at).toBeLessThan(1500);
    expect(r.fake.requests).toHaveLength(1);
  });
});

describe('host tools are read each turn', () => {
  it('a tool added between turns is offered on the next; one removed is gone', async () => {
    let cfg: HostConfig = CFG;
    const asked = vi.fn(async (_h: string) => cfg);
    const r = await make({ hostConfig: asked });
    r.push({ text: 'one' }, { text: 'two' }, { text: 'three' });
    const s = await r.open({ cwd: loopTmp('reins-lh-'), policy, onAgentTool: async () => 'x' });
    const names = (n: number) => (r.fake.requests[n]!.body.tools as Array<{ name: string }>).map((t) => t.name);
    await s.turn('a');
    cfg = { tools: [...(CFG.tools ?? []), { name: 'mem_more', description: 'More', schema: { type: 'object', properties: {} } }] };
    await s.turn('b');
    cfg = { tools: [] };
    await s.turn('c');
    expect(asked).toHaveBeenCalledTimes(3);
    expect(names(0)).toContain('mem_query');
    expect(names(0)).not.toContain('mem_more');
    expect(names(1)).toContain('mem_more');
    expect(names(2)).not.toContain('mem_query');
  });
});
