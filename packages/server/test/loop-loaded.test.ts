// W26 T3: the loader never changes the request head. A 3-turn chat with one reins_load and a reins_call after it:
// `tools` and `system` are byte-identical in every request, and each request's history extends the one before.
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentToolSpec, Decision, Policy } from '@reins/core';
import { WIRES, loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
const ALLOW = async (): Promise<Decision> => ({ behavior: 'allow' });
const obj = { type: 'object', properties: {}, additionalProperties: true };
// Local specs, so this test does not depend on the session's real loader specs.
const SPECS: AgentToolSpec[] = [
  { name: 'reins_find', description: 'find', schema: obj, readOnly: true },
  { name: 'reins_load', description: 'load', schema: obj, readOnly: true },
  { name: 'reins_call', description: 'call', schema: obj },
];

let cwd = '';
beforeEach(() => { cwd = loopTmp('reins-loaded-'); });
afterEach(() => { fs.rmSync(cwd, { recursive: true, force: true }); });
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });

const head = (body: any) => JSON.stringify({ tools: body.tools, system: body.system ?? body.messages?.[0] });
const history = (body: any): unknown[] => (body.system === undefined ? body.messages.slice(1) : body.messages);

describe('a load never changes the tools or the system', () => {
  for (const wire of WIRES) {
    it(`${wire}: 3 turns, a load in turn 2 and a call after it`, async () => {
      const r = await rig(wire, { strictPairs: true });
      rigs.push(r);
      r.push(
        { text: 'one' },
        { toolCalls: [{ id: 'l', name: 'reins_load', args: JSON.stringify({ id: 'mcp:mcp__fake__echo' }) }] },
        { toolCalls: [{ id: 'c', name: 'reins_call', args: JSON.stringify({ id: 'mcp:mcp__fake__echo', input: { text: 'hi' } }) }] },
        { text: 'two' },
        { text: 'three' },
      );
      const ran: string[] = [];
      const s = await r.open({
        cwd, policy: () => WRITE_MODE, agentTools: SPECS, onApprove: ALLOW,
        onAgentTool: async (name) => { ran.push(name); return name === 'reins_load' ? 'schema {"type":"object"}' : 'echo hi'; },
      });
      await s.turn('first');
      await s.turn('load and call');
      await s.turn('third');

      const reqs = r.fake.requests.map((q) => q.body);
      expect(reqs).toHaveLength(5);
      expect(ran).toEqual(['reins_load', 'reins_call']);
      expect(toolResults(reqs[3]!).map((t) => t.content)).toEqual(['schema {"type":"object"}', 'echo hi']);
      for (const b of reqs) expect(head(b)).toBe(head(reqs[0]));
      for (let i = 1; i < reqs.length; i++) {
        const before = history(reqs[i - 1]!).map((m) => JSON.stringify(m));
        expect(history(reqs[i]!).slice(0, before.length).map((m) => JSON.stringify(m))).toEqual(before);
      }
    });
  }
});
