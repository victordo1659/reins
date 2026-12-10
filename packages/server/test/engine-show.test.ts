// W35 K0b2: a host tool answer with `show: true` gives `show: true` on its tool_result event; a plain answer does not.
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision, Media, OpenOptions, Policy } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { loopTmp, rig, type Rig } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
const ALLOW = async (): Promise<Decision> => ({ behavior: 'allow' });
const PNG: Media = { kind: 'image', mime: 'image/png', name: 'a.png', size: 10, sha: 'a'.repeat(64), tokens: 1 };

let cwd = '';
beforeEach(() => { cwd = loopTmp('reins-show-'); });
afterEach(() => { fs.rmSync(cwd, { recursive: true, force: true }); });
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });

async function result(answer: unknown) {
  const r = await rig('anthropic-messages', { strictPairs: true });
  rigs.push(r);
  r.push({ toolCalls: [{ id: 'a', name: 'reins_find', args: '{}' }] }, { text: 'done' });
  const o = { cwd, policy: () => WRITE_MODE, onApprove: ALLOW, agentTools: AGENT_TOOL_SPECS, onAgentTool: async () => answer } as unknown as Partial<OpenOptions>;
  const s = await r.open(o as OpenOptions);
  const res = await s.turn('go');
  return res.events!.find((e) => e.type === 'tool_result') as { show?: true; media?: Media[] };
}

describe('show on a tool result', () => {
  it('a host answer with show: true and media shows on the event', async () => {
    const e = await result({ text: 'made', media: [PNG], show: true });
    expect(e.media).toEqual([PNG]);
    expect(e.show).toBe(true);
  });
  it('a host answer without show has none', async () => {
    const e = await result({ text: 'made', media: [PNG] });
    expect(e.media).toEqual([PNG]);
    expect(e).not.toHaveProperty('show');
  });
  it('a plain string answer has none', async () => {
    expect(await result('ok')).not.toHaveProperty('show');
  });
});
