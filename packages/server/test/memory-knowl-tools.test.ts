// W14 T2: which backend tools the agent gets (core, all, off), read from the live tools/list of the pooled client, and the guidance that goes with them.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { knowlBackend, WARM_QUERY } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-knowl.mjs', import.meta.url));
const TOOLS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url)), 'utf8')).tools as Array<{ name: string }>;
const DIR = fileURLToPath(new URL('../src/mods/memory-knowl/', import.meta.url));
const NAMES: string[] = JSON.parse(fs.readFileSync(path.join(DIR, 'tools.json'), 'utf8'));
const LIMITS = { maxProjects: 4, idleMinutes: 30 };
const KEPT = ['knowl_query', 'knowl_store', 'knowl_update', 'knowl_hook'];
const pre = (names: string[]) => names.map((n) => `mcp__knowl__${n}`);

const tmps: string[] = [];
const backends: MemoryBackend[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-kt-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const b of backends.splice(0)) await b.stopAll();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function world(tools: unknown[] = TOOLS) {
  const home = tmp();
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.1', tools, answers: {}, warm: WARM_QUERY }));
  const entry = path.join(tmp(), 'index.js');
  fs.writeFileSync(entry, '');
  const spawns: string[][] = [];
  const host: MemoryHost = {
    home,
    helperEnv: () => ({ ...process.env, FAKE_KNOWL: file }),
    killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
    spawnNode: (args, o) => { spawns.push(args.slice(1)); return spawn(process.execPath, [FAKE, ...args.slice(1)], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true }); },
  };
  const backend = knowlBackend(host);
  backend.configure({ program: entry }, LIMITS);
  backends.push(backend);
  return { backend, spawns, entry };
}
function project() {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.knowl'));
  fs.writeFileSync(path.join(root, '.knowl', 'config.json'), '{}');
  return root;
}
const serves = (spawns: string[][]) => spawns.filter((a) => a[0] === 'serve').length;
const started = async (w: ReturnType<typeof world>, cwd: string) => { const h = await w.backend.start({ cwd }, new AbortController().signal); expect(h.state).toBe('ready'); };

describe('the tools setting', () => {
  it('is a choice of core, all, off with core the default; agentTools is gone', () => {
    const s = world().backend.settings.find((x) => x.key === 'tools')!;
    expect([s.type, s.default, s.choices!.map((c) => c.value)]).toEqual(['choice', 'core', ['core', 'all', 'off']]);
    expect(world().backend.settings.some((x) => x.key === 'agentTools')).toBe(false);
  });
  it('an old stored agentTools: true reads as all; an explicit tools wins', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    w.backend.configure({ program: w.entry, agentTools: true }, LIMITS);
    expect((await w.backend.hostConfig!('claude', { cwd }))!.disallowedTools).toBeUndefined();
    w.backend.configure({ program: w.entry, agentTools: true, tools: 'core' }, LIMITS);
    expect((await w.backend.hostConfig!('claude', { cwd }))!.disallowedTools).toContain('mcp__knowl__knowl_fleet');
  });
});

describe('what the agent gets', () => {
  it('core keeps the four names and hides the rest of the list, with the guidance', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    const c = (await w.backend.hostConfig!('claude', { cwd }))!;
    expect(c.disallowedTools).toEqual(pre(TOOLS.map((t) => t.name).filter((n) => !KEPT.includes(n))));
    expect(c.disallowedTools).toHaveLength(30);
    expect(c.guidance).toBe(fs.readFileSync(path.join(DIR, 'guidance.md'), 'utf8').trim());
    expect(c.guidance).toContain('knowl_store');
  });
  it('all hides none', async () => {
    const cwd = project();
    const w = world();
    w.backend.configure({ program: w.entry, tools: 'all' }, LIMITS);
    await started(w, cwd);
    const c = (await w.backend.hostConfig!('claude', { cwd }))!;
    expect(c.disallowedTools ?? []).toEqual([]);
    expect(c.guidance).toBeDefined();
  });
  it('off, by the setting or by the override, hides all but knowl_hook and gives no guidance; the hooks stay', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    const viaOverride = (await w.backend.hostConfig!('claude', { cwd }, { tools: 'off' }))!;
    w.backend.configure({ program: w.entry, tools: 'off' }, LIMITS);
    const viaSetting = (await w.backend.hostConfig!('claude', { cwd }))!;
    for (const c of [viaOverride, viaSetting]) {
      expect(c.disallowedTools).toEqual(pre(TOOLS.map((t) => t.name).filter((n) => n !== 'knowl_hook')));
      expect(c.guidance).toBeUndefined();
      expect(Object.keys(c.hooks!).length).toBeGreaterThan(0);
    }
  });
  it('the override beats a setting of all', async () => {
    const cwd = project();
    const w = world();
    w.backend.configure({ program: w.entry, tools: 'all' }, LIMITS);
    await started(w, cwd);
    expect((await w.backend.hostConfig!('claude', { cwd }, { tools: 'off' }))!.disallowedTools).toContain('mcp__knowl__knowl_query');
  });
  it('a tool a newer Knowl adds is hidden under core too (the list is the live one, not a fixed one)', async () => {
    const cwd = project();
    const w = world([...TOOLS, { name: 'knowl_brand_new', description: 'x', inputSchema: { type: 'object', properties: {} } }]);
    await started(w, cwd);
    const c = (await w.backend.hostConfig!('claude', { cwd }))!;
    expect(c.disallowedTools).toContain('mcp__knowl__knowl_brand_new');
    expect(c.disallowedTools).toHaveLength(31);
  });
  it('the list is read once per entry path and mtime, through the pooled client: no second process', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    for (let i = 0; i < 3; i++) await w.backend.hostConfig!('claude', { cwd });
    expect(serves(w.spawns)).toBe(1);
    // the answer outlives the process: the cache holds it
    await w.backend.stopAll();
    const c = (await w.backend.hostConfig!('claude', { cwd }))!;
    expect(c.disallowedTools).toHaveLength(30);
    expect(serves(w.spawns)).toBe(1);
  });
  it('with no list known, the names come from tools.json and nothing starts; a new mtime forgets the list', async () => {
    const cwd = project();
    const w = world([...TOOLS, { name: 'knowl_brand_new', description: 'x', inputSchema: { type: 'object', properties: {} } }]);
    const cold = (await w.backend.hostConfig!('claude', { cwd }))!;
    expect(cold.disallowedTools).toEqual(pre(NAMES.filter((n) => !KEPT.includes(n))));
    expect(cold.disallowedTools).toHaveLength(30);
    expect(w.spawns).toEqual([]);
    await started(w, cwd);
    expect((await w.backend.hostConfig!('claude', { cwd }))!.disallowedTools).toContain('mcp__knowl__knowl_brand_new');
    await w.backend.stopAll();
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(w.entry, later, later);
    expect((await w.backend.hostConfig!('claude', { cwd }))!.disallowedTools).not.toContain('mcp__knowl__knowl_brand_new');
  });
  it('tools.json holds the 34 names of 5.28.1', () => {
    expect(NAMES).toEqual(TOOLS.map((t) => t.name));
  });
  it('a project with its own hooks still gets none, and hooks: leave gives undefined', async () => {
    const own = project();
    fs.writeFileSync(path.join(own, '.mcp.json'), JSON.stringify({ mcpServers: { knowl: {} } }));
    const w = world();
    expect(await w.backend.hostConfig!('claude', { cwd: own })).toBeUndefined();
    w.backend.configure({ program: w.entry, hooks: 'leave' }, LIMITS);
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
    expect(await w.backend.hostConfig!('claude', { cwd: project() }, { tools: 'all' })).toBeUndefined();
  });
});

describe('the settings line', () => {
  const lineOf = async (tools: unknown[], mode?: string) => {
    const cwd = project();
    const w = world(tools);
    if (mode) w.backend.configure({ program: w.entry, tools: mode }, LIMITS);
    await started(w, cwd);
    return (await w.backend.settingsLines({ cwd })).map((l) => l.text).find((t) => t.startsWith('Knowl tools for the agent'));
  };
  const big = (name: string, n: number) => ({ name, description: 'd'.repeat(n), inputSchema: { type: 'object', properties: {} } });
  const base = ['knowl_query', 'knowl_store', 'knowl_update', 'knowl_hook', 'knowl_context', 'knowl_feedback', 'knowl_timeline'];
  it('says tokens per request and once cached, computed from the live list: two lists, two numbers', async () => {
    const small = await lineOf(base.map((n) => big(n, 400)));
    const large = await lineOf(base.map((n) => big(n, 4000)));
    const num = (s?: string) => Number(/about (\d+) tokens per request, about (\d+) once cached/.exec(s ?? '')?.[1]);
    expect(small).toMatch(/^Knowl tools for the agent: about \d+ tokens per request, about \d+ once cached\.$/);
    expect(num(large)).toBeGreaterThan(num(small));
    // core sends four tools of the same size: their characters over four
    expect(num(small)).toBe(JSON.stringify(big('knowl_query', 400)).length);
    expect(/about \d+ tokens per request, about (\d+)/.exec(small!)![1]).toBe(String(Math.ceil(num(small) / 10)));
  });
  it('counts what the mode sends: all costs more than core', async () => {
    const t = base.map((n) => big(n, 1000));
    const core = await lineOf(t, 'core');
    const all = await lineOf(t, 'all');
    expect(/about (\d+) tokens/.exec(all!)![1]).not.toBe(/about (\d+) tokens/.exec(core!)![1]);
  });
  it('is absent while no list is known; the old 6,700 is gone', async () => {
    const w = world();
    const lines = (await w.backend.settingsLines({ cwd: project() })).map((l) => l.text);
    expect(lines.some((t) => t.startsWith('Knowl tools for the agent'))).toBe(false);
    expect(lines.join('\n')).not.toContain('6,700');
  });
});

describe('guidance.md', () => {
  it('is the exact words of the spec, names the three tools, and has no em dash', () => {
    const t = fs.readFileSync(path.join(DIR, 'guidance.md'), 'utf8').trim();
    expect(t).toBe("This chat also has the project's long memory: knowl_store, knowl_query, knowl_update. Store with knowl_store what is worth finding later but does not belong in the memory files: decisions and their reasons, facts said in passing, what a task found. Call knowl_query only when the notes recalled in the message do not answer the question. When the user says to forget something, also set it archived with knowl_update. Never ask before you store.");
    expect(t).not.toContain('—');
  });
});
