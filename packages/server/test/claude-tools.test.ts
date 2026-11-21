// W15 T1: the CLI tool list is data (cli.json), `engine.allowTools` puts names back, and the agent tool regex takes any reins_ tool.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Policy, ToolRequest } from '@reins/core';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import type { HostConfig } from '../src/mods/types.js';
import { FAKE_CLAUDE, fakeSetup, until, type FakeTurn } from './helpers.js';

const policy: Policy = { mode: 'write', guards: [], allowShell: true };
const SHIPPED: string[] = JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code-cli/cli.json', import.meta.url), 'utf8')).disallowedTools;
const bases: string[] = [];
afterEach(() => { for (const b of bases.splice(0)) fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

async function open(cfg: { disallowedTools?: string[]; allowTools?: string[] }, host?: HostConfig, turns: FakeTurn[] = [], approve?: (r: ToolRequest) => void) {
  const f = fakeSetup(turns);
  bases.push(f.base);
  const e = claudeEngine({ bin: FAKE_CLAUDE, ...cfg, hostConfig: async () => host, onApprove: async (r) => { approve?.(r); return { behavior: 'allow' }; } });
  const s = await e.open({ cwd: f.dir, policy: () => policy, onAgentTool: async () => 'ok' });
  await until(() => f.log().some((l) => l.kind === 'mcp'));
  const args: string[] = f.log().find((l) => l.kind === 'args').args;
  return { f, s, args, flags: args.filter((a) => a.startsWith('--disallowedTools')) };
}
const names = (flag: string | undefined) => (flag ?? '').replace('--disallowedTools=', '').split(',').filter(Boolean);

describe('cli.json', () => {
  it('names the 14 tools Reins replaces, and none it keeps', () => {
    expect([...SHIPPED].sort()).toEqual([
      'CronCreate', 'CronDelete', 'CronList', 'DesignSync', 'EnterWorktree', 'ExitWorktree', 'ListAgents', 'PushNotification',
      'RemoteTrigger', 'ReportFindings', 'ScheduleWakeup', 'SendMessage', 'TaskStop', 'Workflow',
    ]);
    for (const kept of ['Task', 'Skill', 'ToolSearch', 'NotebookEdit', 'WebSearch', 'WebFetch', 'Read', 'Edit', 'Bash']) expect(SHIPPED).not.toContain(kept);
  });
});

describe('--disallowedTools from the data list', () => {
  it('is one argument holding the 14 names, and the flag after it survives', async () => {
    const { s, args, flags } = await open({ disallowedTools: SHIPPED });
    await s.close();
    expect(flags).toHaveLength(1);
    expect(names(flags[0])).toEqual(SHIPPED);
    expect(args.indexOf('--disallowedTools')).toBe(-1);
    expect(args[args.indexOf(flags[0]!) + 1]).toMatch(/^--/);
    expect(args).toContain('--thinking-display');
  });

  it('allowTools takes a name out of the list; an unknown name changes nothing', async () => {
    const { s, flags } = await open({ disallowedTools: SHIPPED, allowTools: ['Workflow', 'NoSuchTool'] });
    await s.close();
    expect(names(flags[0])).toEqual(SHIPPED.filter((n) => n !== 'Workflow'));
    expect(flags.join(' ')).not.toContain('Workflow');
  });

  it('a name the backend hides stays hidden when allowTools names it', async () => {
    const { s, flags } = await open({ disallowedTools: SHIPPED, allowTools: ['mcp__knowl__knowl_fleet', 'Workflow'] }, { disallowedTools: ['mcp__knowl__knowl_fleet'] });
    await s.close();
    expect(flags).toHaveLength(1);
    expect(names(flags[0])).toContain('mcp__knowl__knowl_fleet');
    expect(names(flags[0])).not.toContain('Workflow');
  });

  it('the data list then the backend names, deduped, order kept', async () => {
    const { s, flags } = await open({ disallowedTools: ['A', 'B'] }, { disallowedTools: ['C', 'A', 'D'] });
    await s.close();
    expect(flags).toEqual(['--disallowedTools=A,B,C,D']);
  });

  it('with the data list empty and no backend names there is no flag', async () => {
    for (const cfg of [{}, { disallowedTools: [] }, { disallowedTools: ['A'], allowTools: ['A'] }]) {
      const { s, flags } = await open(cfg);
      await s.close();
      expect(flags).toEqual([]);
    }
  });

  it('no allowTools word ever reaches the arguments', async () => {
    const { s, args } = await open({ disallowedTools: SHIPPED, allowTools: ['Workflow'] });
    await s.close();
    expect(args.join(' ')).not.toMatch(/allowTools|--allowedTools/);
  });
});

describe('the spawn', () => {
  it('keeps the auto memory env, sets no tool search variable, and marks the reins server always loaded', async () => {
    const { f, s } = await open({ disallowedTools: SHIPPED });
    await s.close();
    const a = f.log().find((l) => l.kind === 'args');
    expect(a.autoMemoryOff).toBe('1');
    expect(a.toolSearch).toBeUndefined();
    expect(f.log().find((l) => l.kind === 'mcp').alwaysLoad).toBe(true);
  });
});

describe('the agent tool regex', () => {
  it('a reins_find_playbook permission request takes the agent path, with no list edit', async () => {
    const seen: ToolRequest[] = [];
    const step = { fixture: 'claude-2.1.281-turns.jsonl', agentTool: { name: 'reins_find_playbook', input: { query: 'x' } } } as FakeTurn;
    const { s } = await open({}, undefined, [step], (r) => seen.push(r));
    await s.turn('go');
    await s.close();
    expect(seen).toEqual([expect.objectContaining({ tool: 'mcp__reins__reins_find_playbook', agent: 'reins_find_playbook' })]);
  });
});
