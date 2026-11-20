import { describe, it, expect } from 'vitest';
import { FakeEngine, type OpenOptions, type ToolRequest } from '../src/fake-engine.js';

const FULL = 'mcp__reins__reins_parallel';
const input = { tasks: [{ name: 'a' }] };
const step = { type: 'agent_tool', tool: FULL, agent: 'reins_parallel', input } as any;

async function run(o: Partial<OpenOptions>) {
  const engine = new FakeEngine([{ events: [step], text: 'x' }]);
  const s = await engine.open({ policy: () => ({}) as any, ...o });
  return (await s.turn('go')).events!;
}

describe('fake engine agent_tool', () => {
  it('allow calls onAgentTool once with the bare name and the input', async () => {
    const calls: Array<[string, unknown]> = [];
    const events = await run({
      onApprove: async () => ({ behavior: 'allow' }),
      onAgentTool: async (n, a) => (calls.push([n, a]), 'done it'),
    });
    expect(calls).toEqual([['reins_parallel', input]]);
    expect(events.map((e) => e.type)).toEqual(['tool_call', 'tool_result']);
    expect(events[1]).toMatchObject({ type: 'tool_result', tool: FULL, output: 'done it' });
  });

  it('the approval request carries the full tool and the bare agent', async () => {
    const reqs: ToolRequest[] = [];
    await run({
      onApprove: async (r) => (reqs.push(r), { behavior: 'allow' }),
      onAgentTool: async () => 'ok',
    });
    expect(reqs).toEqual([{ tool: FULL, input, agent: 'reins_parallel' }]);
  });

  it('deny never calls onAgentTool and the result carries the message', async () => {
    let called = 0;
    const events = await run({
      onApprove: async () => ({ behavior: 'deny', message: 'not today' }),
      onAgentTool: async () => (called++, 'x'),
    });
    expect(called).toBe(0);
    expect(events).toEqual([{ type: 'tool_result', tool: FULL, output: 'not today', error: true }]);
  });

  it('no onApprove denies and never calls onAgentTool', async () => {
    let called = 0;
    const events = await run({ onAgentTool: async () => (called++, 'x') });
    expect(called).toBe(0);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'tool_result', error: true });
  });

  it('no onAgentTool gives the error result', async () => {
    const events = await run({ onApprove: async () => ({ behavior: 'allow' }) });
    expect(events).toEqual([{ type: 'tool_result', tool: FULL, output: 'no such tool', error: true }]);
  });
});