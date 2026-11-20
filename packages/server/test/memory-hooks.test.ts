// E1: the host config seam. The merge, the Claude engine writing it, and the Knowl backend's hostConfig with its by-presence detection.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { Policy } from '@reins/core';
import { claudeEngine, mergeHostConfig } from '../src/mods/claude-code-cli/engine.js';
import { knowlBackend, WARM_QUERY } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';
import { FAKE_CLAUDE, fakeSetup, until } from './helpers.js';
import { bundledEntry, knowlWorld } from './knowl-env.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-knowl.mjs', import.meta.url));
const TOOLS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url)), 'utf8')).tools as unknown[];
const LIMITS = { maxProjects: 4, idleMinutes: 30 };
const write: Policy = { mode: 'write', guards: [], allowShell: true };

const tmps: string[] = [];
const backends: MemoryBackend[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-hk-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const b of backends.splice(0)) await b.stopAll();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('1 mergeHostConfig', () => {
  it('keeps our entries first, adds events and servers, and never replaces ours', () => {
    const ours = { type: 'http', url: 'ours' };
    const k1 = { type: 'mcp_tool', tool: 'k1' };
    const k2 = { type: 'mcp_tool', tool: 'k2' };
    const r = { command: 'r' };
    const merged = mergeHostConfig(
      { hooks: { PreToolUse: [ours] }, mcpServers: { reins: r } },
      { hooks: { PreToolUse: [k1], Stop: [k2] }, mcpServers: { knowl: { command: 'k' }, reins: { command: 'x' } } },
    );
    expect(merged.hooks.PreToolUse).toEqual([ours, k1]);
    expect(merged.hooks.Stop).toEqual([k2]);
    expect(merged.mcpServers.knowl).toEqual({ command: 'k' });
    expect(merged.mcpServers.reins).toBe(r);
  });
  it('keeps only the mcp_tool hooks of theirs: a command hook (it would start the GUI) is dropped, alone or in a group', () => {
    const ours = { type: 'http', url: 'ours' };
    const tool = { type: 'mcp_tool', tool: 'knowl_hook' };
    const cmd = { type: 'command', command: 'knowl agent-hook claude Stop' };
    const merged = mergeHostConfig(
      { hooks: { PreToolUse: [ours] }, mcpServers: {} },
      { hooks: { PreToolUse: [cmd, { matcher: '', hooks: [tool, cmd] }, { matcher: 'x', hooks: [cmd] }], Stop: [cmd], Start: [tool] } },
    );
    expect(merged.hooks.PreToolUse).toEqual([ours, { matcher: '', hooks: [tool] }]);
    expect(merged.hooks.Stop).toBeUndefined();
    expect(merged.hooks.Start).toEqual([tool]);
  });
  it('is ours unchanged for nothing', () => {
    const base = { hooks: { PreToolUse: [{ a: 1 }] }, mcpServers: { reins: { command: 'r' } } };
    expect(mergeHostConfig(base, undefined)).toEqual(base);
  });
});

/** The files with the per-run port and token blanked, so two runs compare. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/127\.0\.0\.1:\d+\/[a-z]+\/[0-9a-f]{64}/g, 'URL'));

describe('2 the Claude engine writes the merged files', () => {
  const run = async (hostConfig?: (host: string) => Promise<any>) => {
    const f = fakeSetup([]);
    const e = claudeEngine({ bin: FAKE_CLAUDE, onApprove: async () => ({ behavior: 'allow' }), ...(hostConfig ? { hostConfig } : {}) });
    const s = await e.open({ cwd: f.dir, policy: () => write });
    await until(() => f.log().some((l) => l.kind === 'args'));
    const line = f.log().find((l) => l.kind === 'args');
    const args: string[] = line.args;
    const mcp = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1]!, 'utf8'));
    await s.close();
    return { settings: line.settings, mcp };
  };
  it('a host config with a server and hooks is in mcp.json and settings.json', async () => {
    const asked: string[] = [];
    const got = await run(async (h) => { asked.push(h); return { hooks: { PreToolUse: [{ type: 'mcp_tool', tool: 'x' }], Stop: [{ type: 'mcp_tool', tool: 'y' }] }, mcpServers: { extra: { command: 'e' } } }; });
    expect(asked).toEqual(['claude']);
    expect(got.mcp.mcpServers.extra).toEqual({ command: 'e' });
    expect(Object.keys(got.mcp.mcpServers)).toContain('reins');
    expect(got.settings.hooks.PreToolUse[0].hooks[0].type).toBe('http');
    expect(got.settings.hooks.PreToolUse[1]).toEqual({ type: 'mcp_tool', tool: 'x' });
    expect(got.settings.hooks.Stop).toEqual([{ type: 'mcp_tool', tool: 'y' }]);
  });
  it('a throwing, an empty and an absent host config all write the files of today', async () => {
    const today = await run();
    expect(Object.keys(today.mcp.mcpServers)).toEqual(['reins']);
    for (const cfg of [async () => { throw new Error('boom'); }, async () => undefined]) {
      const got = await run(cfg);
      expect(plain(got.mcp)).toEqual(plain(today.mcp));
      expect(plain(got.settings)).toEqual(plain(today.settings));
    }
  });
});

/** A host whose spawnNode runs fake-knowl.mjs on the scripted file and records each spawn's arguments. */
function world(cfg: Record<string, unknown> = {}) {
  const home = tmp();
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.1', tools: TOOLS, answers: {}, warm: WARM_QUERY, ...cfg }));
  const spawns: string[][] = [];
  const host: MemoryHost = {
    home,
    helperEnv: () => ({ ...process.env, FAKE_KNOWL: file }),
    killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
    spawnNode: (args, o) => { spawns.push(args.slice(1)); return spawn(process.execPath, [FAKE, ...args.slice(1)], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true }); },
  };
  const backend = knowlBackend(host);
  backends.push(backend);
  return { backend, spawns, host };
}
function project(files: Record<string, unknown> = {}) {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.knowl'));
  fs.writeFileSync(path.join(root, '.knowl', 'config.json'), '{}');
  for (const [f, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), JSON.stringify(v));
  }
  return root;
}

const EVENTS = ['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'Stop', 'StopFailure', 'SubagentStop'];

describe('3 backend hostConfig', () => {
  it('gives the hooks of the data file and a knowl server with every tool (the filter is a disallow list); no process starts', async () => {
    const w = world();
    const c = await w.backend.hostConfig!('claude', { cwd: project() });
    expect(Object.keys(c!.hooks!).sort()).toEqual(EVENTS);
    const s = (c!.mcpServers as any).knowl;
    expect(s.command).toBe(process.execPath);
    expect(s.args.slice(1)).toEqual(['serve', '--host', 'claude']);
    expect(s.env.KNOWL_NO_UPDATE_CHECK).toBe('1');
    expect(s.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBe('1');
    expect(w.spawns).toEqual([]);
  });
  it('every kept hook calls knowl_hook over MCP; the full input is there; no command hook, no SessionStart, no UserPromptSubmit', async () => {
    const c = await world().backend.hostConfig!('claude', { cwd: project() });
    for (const absent of ['SessionStart', 'UserPromptSubmit', 'SessionEnd', 'SubagentStart']) expect(c!.hooks![absent]).toBeUndefined();
    for (const [event, groups] of Object.entries(c!.hooks!)) {
      for (const g of groups as any[]) for (const h of g.hooks) {
        expect(h).toMatchObject({ type: 'mcp_tool', server: 'knowl', tool: 'knowl_hook', input: { host: 'claude', event } });
        expect(h.input.tool_input__file_path).toBe('${tool_input.file_path}');
      }
    }
    expect((c!.hooks!.PreToolUse![0] as any).matcher).toBe('^(Edit|Write|MultiEdit|NotebookEdit)$');
  });
  it('is undefined when the hooks setting is leave', async () => {
    const w = world();
    w.backend.configure({ hooks: 'leave' }, LIMITS);
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
    expect(w.spawns).toEqual([]);
  });
  it('is undefined for another host and for a folder without a store root', async () => {
    const w = world();
    expect(await w.backend.hostConfig!('other', { cwd: project() })).toBeUndefined();
    expect(await w.backend.hostConfig!('claude', { cwd: tmp() })).toBeUndefined();
  });
  it('is undefined when the project runs its own hooks', async () => {
    const w = world();
    expect(await w.backend.hostConfig!('claude', { cwd: project({ '.mcp.json': { mcpServers: { knowl: {} } } }) })).toBeUndefined();
  });
  it('does not depend on what any help text says, and asks no help at all', async () => {
    const w = world({ help: { hooks: 'nothing', serve: '--host' } });
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeDefined();
    expect(w.spawns.some((a) => a.includes('--help') || a[0] === 'hooks')).toBe(false);
  });
  it('is undefined for an entry path holding a percent sign', async () => {
    const dir = path.join(tmp(), 'a%b');
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@dat999zx/knowl', version: '5.28.1' }));
    fs.writeFileSync(path.join(dir, 'dist', 'index.js'), '');
    const w = world();
    w.backend.configure({ program: path.join(dir, 'dist', 'index.js') }, LIMITS);
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
  });
  it('settingsLines no longer talks of hooks that cannot be added', async () => {
    const w = world();
    expect((await w.backend.settingsLines({ cwd: project() })).some((l) => /not added/i.test(l.text))).toBe(false);
  });
});

describe.skipIf(!bundledEntry)('4 REAL: the installed Knowl', () => {
  it('hostConfig on the bundled Knowl (5.28.1 has no hooks command) is not undefined: the hooks come from the data file', async () => {
    const wo = knowlWorld();
    try {
      const repo = wo.repo();
      const host: MemoryHost = {
        home: path.join(wo.root, 'reins-home'),
        helperEnv: () => wo.env,
        killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
        spawnNode: (args, o) => spawn(process.execPath, args, { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true }),
      };
      const b = knowlBackend(host);
      backends.push(b);
      const c = await b.hostConfig!('claude', { cwd: repo });
      expect(c).toBeDefined();
      expect(Object.keys(c!.hooks!).sort()).toEqual(EVENTS);
    } finally {
      wo.cleanup();
    }
  }, 60_000);
});