// W13 T5: the guidance in the system-prompt file, the agent tools flag in the MCP env, and the `agent` mark on an approval, through the claude engine over fake-claude.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Policy, ToolRequest } from '@reins/core';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import type { LeanArg } from '../src/mods/types.js';
import { FAKE_CLAUDE, fakeSetup, until, type FakeTurn } from './helpers.js';

const policy: Policy = { mode: 'write', guards: [], allowShell: true };
const LEAN: LeanArg[] = [{ flag: '--strict-mcp-config', need: true }, { flag: '--setting-sources', value: 'project', need: true }];
const bases: string[] = [];
afterEach(() => { for (const b of bases.splice(0)) fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

async function open(turns: FakeTurn[], opts: { guidance?: string; onAgentTool?: (n: string, a: unknown) => Promise<string>; agentTools?: typeof AGENT_TOOL_SPECS; lean?: boolean }, approve?: (r: ToolRequest) => void) {
  const f = fakeSetup(turns);
  bases.push(f.base);
  const e = claudeEngine({
    bin: FAKE_CLAUDE, lean: LEAN,
    onApprove: async (r) => { approve?.(r); return { behavior: 'allow' }; },
  });
  const { lean, ...rest } = opts;
  const s = await e.open({ cwd: f.dir, policy: () => policy, ...rest, ...(rest.onAgentTool && !('agentTools' in rest) ? { agentTools: AGENT_TOOL_SPECS } : {}), ...(lean ? { lean: true as const } : {}) });
  await until(() => f.log().some((l) => l.kind === 'mcp'));
  return { f, s, entry: (kind: string) => f.log().find((l) => l.kind === kind) };
}

describe('the guidance file', () => {
  it('holds the guidance before the card note (the note\'s code changes every chat; the cache keeps what comes before it), with a blank line between', async () => {
    const { s, entry } = await open([], { guidance: 'GUIDE LINE ONE\n\nGUIDE LINE TWO' });
    const note: string = entry('args').note;
    await s.close();
    expect(note.startsWith('GUIDE LINE ONE\n\nGUIDE LINE TWO\n\n')).toBe(true);
    expect(note.indexOf('[REINS CARD')).toBeGreaterThanOrEqual(0);
    expect(note.indexOf('[REINS CARD')).toBeGreaterThan(note.indexOf('GUIDE LINE TWO'));
  });

  it('with no guidance the file is the card note alone', async () => {
    const { s, entry } = await open([], {});
    const note: string = entry('args').note;
    await s.close();
    expect(note).not.toContain('GUIDE');
    expect(note.endsWith('\n\n')).toBe(false);
  });
});

describe('the agent tools flag', () => {
  const tool = async () => 'ok';
  it('is the JSON of the given list, and the tools listed, only with onAgentTool and a list on a non-lean open', async () => {
    const on = await open([], { onAgentTool: tool, agentTools: AGENT_TOOL_SPECS });
    const m = on.entry('mcp');
    await on.s.close();
    expect(JSON.parse(m.env.REINS_AGENT_TOOLS)).toEqual(AGENT_TOOL_SPECS);
    expect(m.tools).toEqual(['approve', 'reins_parallel', 'reins_run_playbook', 'reins_save_playbook', 'reins_memory', 'reins_find_playbook']);
    const off = await open([], {});
    const n = off.entry('mcp');
    await off.s.close();
    expect(n.env.REINS_AGENT_TOOLS).toBeUndefined();
    expect(n.tools).toEqual(['approve']);
  });

  it('is not set on a lean open, even with onAgentTool', async () => {
    const { s, entry } = await open([], { onAgentTool: tool, agentTools: AGENT_TOOL_SPECS, lean: true });
    const m = entry('mcp');
    await s.close();
    expect(m.env.REINS_AGENT_TOOLS).toBeUndefined();
    expect(m.tools).toEqual(['approve']);
  });
});

describe('an approval for a Reins tool', () => {
  const step = (name: string, input: unknown): FakeTurn => ({ fixture: 'claude-2.1.281-turns.jsonl', agentTool: { name, input } } as FakeTurn);

  it('carries the bare name as agent, and an allow runs onAgentTool and prints its answer', async () => {
    const seen: ToolRequest[] = [];
    const calls: Array<[string, unknown]> = [];
    const input = { tasks: [{ name: 'a', prompt: 'p', files: ['a/**'] }] };
    const { f, s } = await open([step('reins_parallel', input)], { onAgentTool: async (n, a) => { calls.push([n, a]); return 'Started 1 task'; } }, (r) => seen.push(r));
    await s.turn('go');
    await s.close();
    expect(seen).toEqual([expect.objectContaining({ tool: 'mcp__reins__reins_parallel', agent: 'reins_parallel', input })]);
    expect(calls).toEqual([['reins_parallel', input]]);
    expect(f.log().find((l) => l.kind === 'agent-tool').content).toBe('Started 1 task');
  });

  it('the other two names are marked too; any other tool is not', async () => {
    const seen: ToolRequest[] = [];
    const { s } = await open([step('reins_run_playbook', { name: 'x' }), step('reins_save_playbook', { name: 'x', text: 't' })], { onAgentTool: async () => 'ok' }, (r) => seen.push(r));
    await s.turn('one');
    await s.turn('two');
    await s.close();
    expect(seen.map((r) => r.agent)).toEqual(['reins_run_playbook', 'reins_save_playbook']);
    const other = await open([step('something_else', {})], { onAgentTool: async () => 'ok' }, (r) => seen.push(r));
    await other.s.turn('three');
    await other.s.close();
    expect(seen.at(-1)).toMatchObject({ tool: 'mcp__reins__something_else' });
    expect(seen.at(-1)!.agent).toBeUndefined();
  });
});
