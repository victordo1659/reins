// W34 K0a: a turn that fails after one finished tool call is followed by a plain text turn on the same history (the fallback's "carry on").
// Each wire's request must keep the wire's own shape rules: the tool result, then the text, merged or sent as the wire needs.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { loopEngine } from '../src/loop/engine.js';
import type { Protocol } from '../src/mods/types.js';
import { loopTmp, rig, type Rig, type WireId } from './loop-harness.js';

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const CARRY = '[Reins, not from the user] The model changed because the last one hit a limit. Carry on from where you stopped.';
const READ = { toolCalls: [{ id: 'c1', name: 'Read', args: JSON.stringify({ file_path: 'reins-no-such-file.txt' }) }] };
const BAD = { status: 400, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'nope' } }) };

/** The engine to test on `wire`; the Responses wire runs on the chat rig's fake server, which answers `/responses`. */
async function open(wire: WireId | 'openai-responses') {
  const r = await rig(wire === 'openai-responses' ? 'openai-chat' : wire, { strictPairs: true });
  rigs.push(r);
  const cwd = loopTmp('reins-partial-');
  dirs.push(cwd);
  if (wire !== 'openai-responses') return { r, s: await r.open({ cwd }) };
  const impl = r.mods.registry.get<Protocol>('protocol-impl', 'openai-responses') as Protocol;
  const engine = loopEngine({ ...r.p, protocol: 'openai-responses' }, impl.wire, r.host, { sleep: async () => {}, random: () => 0 });
  return { r, s: await engine.open({ cwd, policy: () => ({}) as never }) };
}

describe.each(['anthropic-messages', 'openai-chat', 'openai-responses'] as const)('after a partial turn, a text turn goes through (%s)', (wire) => {
  it('the second request keeps the tool pair and ends with the text, in the wire\'s shape', async () => {
    const { r, s } = await open(wire);
    r.push(READ, BAD);
    await expect(s.turn('start')).rejects.toThrow();
    const n = r.fake.requests.length;
    r.push({ text: 'carried on' });
    expect((await s.turn(CARRY)).text).toBe('carried on');
    expect(r.fake.requests).toHaveLength(n + 1); // accepted at once: strict pairing on the chat and messages wires
    const body = r.fake.requests.at(-1)!.body;
    if (wire === 'openai-responses') {
      const items = (body.input as Array<{ type?: string; role?: string }>).map((i) => i.type ?? i.role);
      expect(items.slice(-3)).toEqual(['function_call', 'function_call_output', 'message']);
      expect(JSON.stringify(body.input.at(-1))).toContain(CARRY);
    } else {
      const msgs = (body.messages as Array<{ role: string }>).filter((m) => m.role !== 'system');
      expect(JSON.stringify(msgs)).toContain(CARRY);
      if (wire === 'anthropic-messages') {
        // two user-role messages in a row (the result, then the text) are merged into one
        expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
      } else {
        expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user']);
      }
    }
  });
});
