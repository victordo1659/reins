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
const K2 = 'hooks claude --json --transport mcp --mcp-only --no-context';
const HOOKS = { PreToolUse: [{ matcher: '', hooks: [{ type: 'mcp_tool', server: 'knowl', tool: 'knowl_hook', input: { host: 'claude', context: 'off' } }] }] };
/** The help of a Knowl that has K1, K2 and K4, and the K2 answer. */
const NEW = {
  help: { hooks: 'Usage: knowl hooks [options] <host>\n  --mcp-only\n  --no-context', serve: 'Usage: knowl serve [options]\n  --host <host>\n  --tools <names>' },
  out: { [K2]: JSON.stringify({ hooks: HOOKS, mcpServers: { knowl: {} }, omitted: ['SessionStart'] }) },
};
const help = (o: Record<string, string>) => ({ help: o, out: NEW.out });

describe('3 backend hostConfig', () => {
  it('with every Knowl change present: the hooks of the program and a knowl server with the one tool', async () => {
    const w = world(NEW);
    const c = await w.backend.hostConfig!('claude', { cwd: project() });
    expect(c!.hooks).toEqual(HOOKS);
    const s = (c!.mcpServers as any).knowl;
    expect(s.command).toBe(process.execPath);
    expect(s.args.slice(1)).toEqual(['serve', '--host', 'claude', '--tools', 'knowl_hook']);
    expect(s.env.KNOWL_NO_UPDATE_CHECK).toBe('1');
    expect(s.env.KNOWL_SKIP_MODEL_DOWNLOAD).toBe('1');
    expect(w.spawns.every((a) => a[0] !== 'serve' || a.includes('--help'))).toBe(true);
  });
  it('agentTools on: no --tools', async () => {
    const w = world(NEW);
    w.backend.configure({ agentTools: true }, LIMITS);
    const s = ((await w.backend.hostConfig!('claude', { cwd: project() }))!.mcpServers as any).knowl;
    expect(s.args.slice(1)).toEqual(['serve', '--host', 'claude']);
  });
  it('is undefined when the hooks setting is leave', async () => {
    const w = world(NEW);
    w.backend.configure({ hooks: 'leave' }, LIMITS);
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
    expect(w.spawns).toEqual([]);
  });
  it('is undefined for another host and for a folder without a store root', async () => {
    const w = world(NEW);
    expect(await w.backend.hostConfig!('other', { cwd: project() })).toBeUndefined();
    expect(await w.backend.hostConfig!('claude', { cwd: tmp() })).toBeUndefined();
  });
  it('is undefined when the project runs its own hooks', async () => {
    const w = world(NEW);
    expect(await w.backend.hostConfig!('claude', { cwd: project({ '.mcp.json': { mcpServers: { knowl: {} } } }) })).toBeUndefined();
  });
  it('is undefined when hooks --help lacks a flag, when serve --help lacks --tools, and with no help at all', async () => {
    const root = project();
    expect(await world(help({ hooks: '--mcp-only', serve: '--tools' })).backend.hostConfig!('claude', { cwd: root })).toBeUndefined();
    expect(await world(help({ hooks: '--no-context', serve: '--tools' })).backend.hostConfig!('claude', { cwd: root })).toBeUndefined();
    expect(await world(help({ hooks: '--mcp-only --no-context', serve: '--host' })).backend.hostConfig!('claude', { cwd: root })).toBeUndefined();
    expect(await world({}).backend.hostConfig!('claude', { cwd: root })).toBeUndefined();
    expect(await world(NEW).backend.hostConfig!('claude', { cwd: root })).toBeDefined();
  });
  it('a warning on stderr beside the JSON on stdout does not break the hooks', async () => {
    const w = world({ ...NEW, warn: 'warning: a newer Knowl is out\n' });
    const c = await w.backend.hostConfig!('claude', { cwd: project() });
    expect(c!.hooks).toEqual(HOOKS);
  });
  it('is undefined when the K2 answer is not the hooks', async () => {
    expect(await world({ ...NEW, out: { [K2]: 'not json' } }).backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
    expect(await world({ ...NEW, out: {} }).backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
  });
  it('is undefined for an entry path holding a percent sign', async () => {
    const dir = path.join(tmp(), 'a%b');
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@dat999zx/knowl', version: '5.28.1' }));
    fs.writeFileSync(path.join(dir, 'dist', 'index.js'), '');
    const w = world(NEW);
    w.backend.configure({ program: path.join(dir, 'dist', 'index.js') }, LIMITS);
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
  });
  it('the detection is cached for an entry path: a second call spawns no help', async () => {
    const w = world(NEW);
    const root = project();
    await w.backend.hostConfig!('claude', { cwd: root });
    const n = w.spawns.filter((a) => a.includes('--help')).length;
    expect(n).toBe(2);
    await w.backend.hostConfig!('claude', { cwd: root });
    expect(w.spawns.filter((a) => a.includes('--help')).length).toBe(n);
  });
  it('settingsLines says when the hooks cannot be added, and says nothing of the kind when they can', async () => {
    const said = async (b: MemoryBackend) => (await b.settingsLines({ cwd: project() })).map((l) => l.text);
    expect((await said(world({}).backend)).some((l) => /hooks/.test(l) && /older|too old|not added/i.test(l))).toBe(true);
    expect((await said(world(NEW).backend)).some((l) => /hooks/.test(l) && /older|too old|not added/i.test(l))).toBe(false);
    const off = world({});
    off.backend.configure({ hooks: 'leave' }, LIMITS);
    expect((await said(off.backend)).some((l) => /not added/i.test(l))).toBe(false);
  });
});

describe.skipIf(!bundledEntry)('4 REAL: the installed Knowl', () => {
  it('detection on this Knowl reports none, so hostConfig is undefined and the degrade line shows', async () => {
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
      expect(await b.hostConfig!('claude', { cwd: repo })).toBeUndefined();
      const lines = (await b.settingsLines({ cwd: repo })).map((l) => l.text);
      expect(lines.some((l) => /hooks/.test(l) && /not added/i.test(l))).toBe(true);
    } finally {
      wo.cleanup();
    }
  }, 60_000);
});
