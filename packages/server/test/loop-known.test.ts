// W27 T3 (spec 2.3): a call by a found tool's real name runs through the host when `known` says the host can answer it, on both wires.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Decision, ToolRequest } from '@reins/core';
import { loopTmp, rig, toolResults, WIRES, type Rig, type WireId } from './loop-harness.js';

const policy = () => ({ mode: 'write' as const, guards: [], allowShell: true });
const NAME = 'mcp__fake__echo';
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const make = async (wire: WireId, host = {}) => {
  const r = await rig(wire, { strictPairs: true, host });
  rigs.push(r);
  return r;
};
const call = (id: string, name: string, args: unknown = { text: 'hi' }) => ({ toolCalls: [{ id, name, args: JSON.stringify(args) }] });

for (const wire of WIRES) {
  describe(`a bare real name (${wire})`, () => {
    it('with known and onAgentTool the host gets the real name and input, asks with it, and the result comes back', async () => {
      const ran = vi.fn(async (_n: string, _a: unknown) => 'ECHO:hi');
      const onApprove = vi.fn(async (_q: ToolRequest): Promise<Decision> => ({ behavior: 'allow' }));
      const r = await make(wire);
      r.push(call('a', NAME), { text: 'done' });
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, onApprove, onAgentTool: ran, known: (n) => n === NAME });
      await s.turn('go');
      expect(ran).toHaveBeenCalledWith(NAME, { text: 'hi' });
      expect(onApprove.mock.calls[0]![0]).toMatchObject({ tool: NAME, agent: NAME, id: 'a' });
      expect(toolResults(r.fake.requests[1]!.body)).toEqual([{ id: 'a', content: 'ECHO:hi' }]);
    });

    it('the hooks see the real name', async () => {
      const pre = vi.fn(async (_t: string, _i: unknown, _id: string | undefined, _s: AbortSignal) => 'Not today.');
      const r = await make(wire, { preTool: pre });
      r.push(call('a', NAME), { text: 'done' });
      const ran = vi.fn(async () => 'RAN');
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, onAgentTool: ran, known: () => true });
      await s.turn('go');
      expect(pre.mock.calls[0]!.slice(0, 3)).toEqual([NAME, { text: 'hi' }, 'a']);
      expect(ran).not.toHaveBeenCalled();
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toBe('Not today.');
    });

    it('known false: no such tool', async () => {
      const ran = vi.fn(async () => 'RAN');
      const r = await make(wire);
      r.push(call('a', NAME), { text: 'done' });
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, onAgentTool: ran, known: () => false });
      await s.turn('go');
      expect(ran).not.toHaveBeenCalled();
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toMatch(/^Reins has no tool mcp__fake__echo/);
    });

    it('no known: no such tool, as today', async () => {
      const ran = vi.fn(async () => 'RAN');
      const r = await make(wire);
      r.push(call('a', NAME), { text: 'done' });
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, onAgentTool: ran });
      await s.turn('go');
      expect(ran).not.toHaveBeenCalled();
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toMatch(/^Reins has no tool mcp__fake__echo/);
    });

    it('known without onAgentTool is not honoured', async () => {
      const r = await make(wire);
      r.push(call('a', NAME), { text: 'done' });
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, known: () => true });
      await s.turn('go');
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toMatch(/^Reins has no tool mcp__fake__echo/);
    });

    it('a loop tool of the same name still wins over known', async () => {
      const ran = vi.fn(async () => 'RAN');
      const r = await make(wire);
      r.push(call('a', 'Read', { file_path: 'reins-no-such-file.txt' }), { text: 'done' });
      const s = await r.open({ cwd: loopTmp('reins-lk-'), policy, onAgentTool: ran, known: () => true });
      await s.turn('go');
      expect(ran).not.toHaveBeenCalled();
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toBe('File not found: reins-no-such-file.txt');
    });
  });
}
