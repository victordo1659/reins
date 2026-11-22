// W14 T4: the CLI wire for memory: the note file order, the lean open, --disallowedTools, mergeHostConfig, the auto-memory env, and the reins_memory tool through /tool/.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import type { Policy } from '@reins/core';
import { claudeEngine, mergeHostConfig } from '../src/mods/claude-code-cli/engine.js';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { serveMcp } from '../src/mods/claude-code-cli/mcp.js';
import type { HostConfig, LeanArg } from '../src/mods/types.js';
import { FAKE_CLAUDE, fakeSetup, until, type FakeTurn } from './helpers.js';

const policy: Policy = { mode: 'write', guards: [], allowShell: true };
const LEAN: LeanArg[] = [{ flag: '--strict-mcp-config', need: true }, { flag: '--setting-sources', value: 'project', need: true }];
const bases: string[] = [];
afterEach(() => { for (const b of bases.splice(0)) fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

async function open(turns: FakeTurn[], opts: { guidance?: string; memory?: string; onAgentTool?: (n: string, a: unknown) => Promise<string>; lean?: boolean }, host?: HostConfig) {
  const f = fakeSetup(turns);
  bases.push(f.base);
  const e = claudeEngine({ bin: FAKE_CLAUDE, lean: LEAN, hostConfig: async () => host, onApprove: async () => ({ behavior: 'allow' }) });
  const { lean, ...rest } = opts;
  const s = await e.open({ cwd: f.dir, policy: () => policy, ...rest, ...(rest.onAgentTool && !('agentTools' in rest) ? { agentTools: AGENT_TOOL_SPECS } : {}), ...(lean ? { lean: true as const } : {}) });
  await until(() => f.log().some((l) => l.kind === 'mcp'));
  return { f, s, entry: (kind: string) => f.log().find((l) => l.kind === kind) };
}

describe('the note file', () => {
  it('is guidance, the backend guidance, the memory block, then the trust note (its code changes every chat), with blank lines between', async () => {
    const { s, entry } = await open([], { guidance: 'GUIDE', memory: '## Memory\nMEM' }, { guidance: 'BACKEND GUIDE' });
    const note: string = entry('args').note;
    await s.close();
    const at = ['GUIDE\n\nBACKEND GUIDE', '## Memory\nMEM', '[REINS CARD'].map((x) => note.indexOf(x));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(note.startsWith('GUIDE\n\nBACKEND GUIDE\n\n## Memory\nMEM\n\n## Reins cards')).toBe(true);
  });

  it('a lean open gets no memory block', async () => {
    const { s, entry } = await open([], { memory: '## Memory\nMEM', lean: true });
    const note: string = entry('args').note;
    await s.close();
    expect(note).not.toContain('MEM');
  });
});

describe('--disallowedTools', () => {
  it('is one --disallowedTools=<a,b,c> argument, and the flag after it survives', async () => {
    const { s, entry } = await open([], {}, { disallowedTools: ['mcp__knowl__a', 'mcp__knowl__b', 'mcp__knowl__c'] });
    const args: string[] = entry('args').args;
    await s.close();
    const i = args.indexOf('--disallowedTools=mcp__knowl__a,mcp__knowl__b,mcp__knowl__c');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args.indexOf('--disallowedTools')).toBe(-1);
    expect(args[i + 1]).toMatch(/^--/);
    expect(args).toContain('--thinking-display');
  });

  it('is absent when the host config names none', async () => {
    for (const host of [undefined, { disallowedTools: [] }]) {
      const { s, entry } = await open([], {}, host);
      const args: string[] = entry('args').args;
      await s.close();
      expect(args.some((a) => a.startsWith('--disallowedTools'))).toBe(false);
    }
  });
});

describe('mergeHostConfig', () => {
  it('carries disallowedTools and guidance through untouched', () => {
    const ours = { hooks: {}, mcpServers: {} };
    const m = mergeHostConfig(ours, { disallowedTools: ['x', 'y'], guidance: 'G' });
    expect(m.disallowedTools).toEqual(['x', 'y']);
    expect(m.guidance).toBe('G');
    const none = mergeHostConfig(ours, undefined);
    expect(none.disallowedTools).toBeUndefined();
    expect(none.guidance).toBeUndefined();
  });
});

describe('the CLI own auto memory', () => {
  it('is turned off in the child env', async () => {
    const { s, entry } = await open([], {});
    const a = entry('args');
    await s.close();
    expect(a.autoMemoryOff).toBe('1');
  });
});

describe('reins_memory', () => {
  const ops = { ops: [{ op: 'add', target: 'user', text: 'Uses tabs.' }] };
  const step: FakeTurn = { fixture: 'claude-2.1.281-turns.jsonl', agentTool: { name: 'reins_memory', input: ops } } as FakeTurn;

  it('is listed only with the agent tools flag', async () => {
    const on = await open([], { onAgentTool: async () => 'ok' });
    const off = await open([], {});
    const a = on.entry('mcp').tools, b = off.entry('mcp').tools;
    await on.s.close();
    await off.s.close();
    expect(a).toContain('reins_memory');
    expect(b).toEqual(['approve']);
  });

  it('a call round-trips through /tool/, marked with its bare name', async () => {
    const calls: Array<[string, unknown]> = [];
    const { f, s } = await open([step], { onAgentTool: async (n, a) => { calls.push([n, a]); return 'Saved 1 changes.'; } });
    await s.turn('go');
    await s.close();
    expect(calls).toEqual([['reins_memory', ops]]);
    expect(f.log().find((l) => l.kind === 'agent-tool').content).toBe('Saved 1 changes.');
  });

  it('the list entry holds the exact description and a closed schema', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    serveMcp(input, output, 'http://127.0.0.1:1/approve/00', AGENT_TOOL_SPECS);
    const got = new Promise<any>((resolve) => output.once('data', (d) => resolve(JSON.parse(String(d)))));
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
    const t = (await got).result.tools.find((x: any) => x.name === 'reins_memory');
    expect(t.description).toBe('Save to your memory files, which are in your instructions in every later chat. user: about the user, every project. project: this project. add needs text; replace needs old_text (a unique part of one entry) and text; remove needs old_text. All changes apply together or none do. Put all of a turn\'s changes in one call.');
    expect(t.inputSchema.additionalProperties).toBe(false);
    expect(t.inputSchema.properties.ops.items.additionalProperties).toBe(false);
    expect(t.inputSchema.properties.ops.items.properties.target.enum).toEqual(['user', 'project']);
  });
});
