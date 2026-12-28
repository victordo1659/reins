// W14 T2: which backend tools the agent gets (core, all, off), read from the live tools/list of the pooled client, and the guidance that goes with them.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { forAgent, knowlBackend, WARM_QUERY } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-knowl.mjs', import.meta.url));
const TOOLS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url)), 'utf8')).tools as Array<{ name: string }>;
const DIR = fileURLToPath(new URL('../src/mods/memory-knowl/', import.meta.url));
const NAMES: string[] = JSON.parse(fs.readFileSync(path.join(DIR, 'tools.json'), 'utf8'));
const LIMITS = { maxProjects: 4, idleMinutes: 30 };
type Schema = { properties: Record<string, { description?: string }> };
const liveOf = (name: string) => TOOLS.find((t) => t.name === name) as unknown as { description: string; inputSchema: Schema };
const wordsFile = path.join(DIR, 'agent-words.json');
const WORDS: Record<string, { text: string; fields: Record<string, string> }> = JSON.parse(fs.readFileSync(wordsFile, 'utf8'));
const bare = (s: Schema) => ({ ...s, properties: Object.fromEntries(Object.entries(s.properties).map(([k, { description: _, ...p }]) => [k, p])) });

const tmps: string[] = [];
const backends: MemoryBackend[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-kt-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const b of backends.splice(0)) await b.stopAll();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function world(tools: unknown[] = TOOLS, extra: Record<string, unknown> = {}) {
  const home = tmp();
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.4', tools, answers: {}, warm: WARM_QUERY, ...extra }));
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
  return { backend, spawns, entry, host };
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
  it('is a choice of all, off with all the default; core and agentTools are gone, and the words lack costs tokens', () => {
    const s = world().backend.settings.find((x) => x.key === 'tools')!;
    expect([s.type, s.default, s.choices!.map((c) => c.value)]).toEqual(['choice', 'all', ['all', 'off']]);
    expect(s.words).not.toContain('costs tokens');
    expect(world().backend.settings.some((x) => x.key === 'agentTools')).toBe(false);
  });
  it('an old stored core reads as all; only off gives no config', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    for (const stored of [{ tools: 'core' }, { agentTools: true }, {}]) {
      w.backend.configure({ program: w.entry, ...stored }, LIMITS);
      expect((await w.backend.hostConfig!('reins', { cwd }))!.tools).toHaveLength(3);
    }
  });
  it('there is no hooks setting, and the off choice says Off', () => {
    const b = world().backend;
    expect(b.settings.some((x) => x.key === 'hooks')).toBe(false);
    expect(b.settings.find((x) => x.key === 'tools')!.choices!.map((c) => c.label)).toEqual(['All tools', 'Off']);
  });
});

describe('what the agent gets', () => {
  it('tools.json holds the 34 names of 5.28.1', () => {
    expect(NAMES).toEqual(TOOLS.map((t) => t.name));
  });
  it('the host claude gets nothing, starts nothing and reads nothing of the project, hooks or not', async () => {
    const own = project();
    fs.writeFileSync(path.join(own, '.mcp.json'), JSON.stringify({ mcpServers: { knowl: {} } }));
    const w = world();
    expect(await w.backend.hostConfig!('claude', { cwd: own })).toBeUndefined();
    expect(await w.backend.hostConfig!('claude', { cwd: project() }, { tools: 'all' })).toBeUndefined();
    expect(w.spawns).toEqual([]);
  });
});

describe('the tools of an engine with no MCP client (host reins)', () => {
  const AGENT = ['knowl_query', 'knowl_store', 'knowl_update'];
  const sig = () => new AbortController().signal;
  const logged = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { name: string; arguments: any }).filter((c) => c.arguments?.query !== WARM_QUERY);
  const spied = (answers: Record<string, unknown> = {}) => {
    const log = path.join(tmp(), 'calls.jsonl');
    fs.writeFileSync(log, '');
    return { log, w: world(TOOLS, { log, answers }) };
  };

  it('lists the agent list only, each with our words on the live schema, and the guidance; no hooks, no servers', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    const c = (await w.backend.hostConfig!('reins', { cwd }))!;
    expect(c.tools!.map((t) => t.name)).toEqual(AGENT);
    for (const t of c.tools!) {
      const words = WORDS[t.name]!;
      const schema = t.schema as Schema;
      const live = liveOf(t.name).inputSchema;
      expect(t.description).toBe(words.text);
      expect(Object.keys(schema.properties)).toEqual(Object.keys(live.properties));
      for (const [f, p] of Object.entries(schema.properties)) expect(p.description).toBe(words.fields[f]);
      // Type, choices, limits and required are the live ones.
      expect(bare(schema)).toEqual(bare(live));
    }
    expect(c.guidance).toBe(fs.readFileSync(path.join(DIR, 'guidance.md'), 'utf8').trim());
  });
  it('the title words say that a title can retire an older item', () => {
    expect(WORDS.knowl_store!.fields.title).toContain('retire');
  });
  it('every field of the recorded list has words, and every word entry has a field', () => {
    expect(Object.keys(WORDS)).toEqual(AGENT);
    for (const n of AGENT) expect(Object.keys(WORDS[n]!.fields).sort()).toEqual(Object.keys(liveOf(n).inputSchema.properties).sort());
  });
  it('a field with no words keeps Knowl\'s own, words for a missing field are skipped, a tool with no entry is cut at 400, and the live tool is never changed', () => {
    const live = { name: 'knowl_x', description: 'L'.repeat(500), inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'theirs' }, extra: { type: 'number', description: 'new in Knowl' } }, required: ['id'] } };
    const before = structuredClone(live);
    const ours = forAgent(live, { text: 'Ours.', fields: { id: 'The id.', gone: 'No such field.' } });
    expect(ours).toEqual({ name: 'knowl_x', description: 'Ours.', schema: { type: 'object', properties: { id: { type: 'string', description: 'The id.' }, extra: { type: 'number', description: 'new in Knowl' } }, required: ['id'] } });
    expect(forAgent(live, undefined)).toEqual({ name: 'knowl_x', description: 'L'.repeat(400), schema: before.inputSchema });
    expect(live).toEqual(before);
  });
  it('the agent list is data in mod.json, and each name is a tool of 5.28.1', () => {
    const agent = JSON.parse(fs.readFileSync(path.join(DIR, 'mod.json'), 'utf8')).knowl.agent;
    expect(agent).toEqual(AGENT);
    for (const n of agent) expect(NAMES).toContain(n);
  });
  it('a cold first turn waits up to 1.5 s for Knowl: one that is ready in 0.5 s gives the tools on that turn (W49 F2)', async () => {
    const cwd = project();
    const w = world(TOOLS, { warmDelayMs: 500 });
    const t0 = Date.now();
    const c = await w.backend.hostConfig!('reins', { cwd });
    expect(c!.tools).toHaveLength(3);
    expect(c!.pending).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1500);
  }, 20_000);
  it('one that takes 10 s: the turn goes on within 1.7 s with the "still starting" note and no tools, the start goes on, and a turn with a last list never waits (W49 F2)', async () => {
    const cwd = project();
    const w = world(TOOLS, { warmDelayMs: 10_000 });
    const t0 = Date.now();
    const c = await w.backend.hostConfig!('reins', { cwd });
    expect(Date.now() - t0).toBeLessThan(1700);
    expect(c).toEqual({ pending: 'Memory is still starting. Its tools come with your next message.' });
    expect(serves(w.spawns)).toBe(1);
  }, 20_000);
  it('a turn after a ready one still gets the last list at once while the slot restarts (W49)', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    expect((await w.backend.hostConfig!('reins', { cwd }))!.tools).toHaveLength(3);
    w.backend.configure({ program: w.entry, embeddings: true }, LIMITS);
    const t0 = Date.now();
    expect((await w.backend.hostConfig!('reins', { cwd }))!.tools).toHaveLength(3);
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it('the first turn after Reins restarts has the tools at once from the saved list, but not of another Knowl version (W67)', async () => {
    const cwd = project();
    const w = world(TOOLS, { warmDelayMs: 4000 });
    const root = tmp();
    const entry = path.join(root, 'dist', 'index.js');
    const version = (v: string) => fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: '@dat999zx/knowl', version: v }));
    fs.mkdirSync(path.dirname(entry));
    fs.writeFileSync(entry, '');
    version('5.28.4');
    const fresh = () => { const b = knowlBackend(w.host); b.configure({ program: entry }, LIMITS); backends.push(b); return b; };
    const first = fresh();
    expect((await first.start({ cwd }, sig())).state).toBe('ready');
    const list = await first.hostConfig!('reins', { cwd });
    await first.stopAll();
    const t0 = Date.now();
    expect(await fresh().hostConfig!('reins', { cwd })).toEqual(list);
    expect(Date.now() - t0).toBeLessThan(1000);
    version('5.28.5');
    expect((await fresh().hostConfig!('reins', { cwd }))!.pending).toMatch(/still starting/);
  }, 30_000);
  it('starts the one pooled client when needed: no second process', async () => {
    const cwd = project();
    const w = world();
    await w.backend.hostConfig!('reins', { cwd });
    await started(w, cwd);
    await w.backend.hostConfig!('reins', { cwd });
    expect(serves(w.spawns)).toBe(1);
    expect(w.spawns.find((a) => a[0] === 'serve')).toEqual(['serve', '--host', 'reins']);
  });
  it('off, by the setting or the override, gives no config', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    expect(await w.backend.hostConfig!('reins', { cwd }, { tools: 'off' })).toBeUndefined();
    w.backend.configure({ program: w.entry, tools: 'off' }, LIMITS);
    expect(await w.backend.hostConfig!('reins', { cwd })).toBeUndefined();
  });
  it('callTool sends an agent tool to the store and answers its text', async () => {
    const cwd = project();
    const { w, log } = spied({ knowl_query: [[{ type: 'text', text: '[]' }]] });
    expect(await w.backend.callTool!({ cwd }, 'knowl_query', { query: 'x' }, sig())).toBe('[]');
    expect(logged(log)).toEqual([{ name: 'knowl_query', arguments: { query: 'x', __projectRoot: cwd } }]);
  });
  it('callTool refuses a name outside the list and sends nothing', async () => {
    const cwd = project();
    const { w, log } = spied();
    await started(w, cwd);
    for (const name of ['knowl_context', 'knowl_hook', 'knowl_ingest', 'nope']) expect(await w.backend.callTool!({ cwd }, name, {}, sig())).toMatch(/not a tool/i);
    expect(logged(log)).toEqual([]);
  });
  it('callTool refuses when the tools setting is off, and an input that is not an object', async () => {
    const cwd = project();
    const { w, log } = spied();
    await started(w, cwd);
    expect(await w.backend.callTool!({ cwd }, 'knowl_query', [1], sig())).toMatch(/object/);
    w.backend.configure({ program: w.entry, tools: 'off' }, LIMITS);
    expect(await w.backend.callTool!({ cwd }, 'knowl_query', { query: 'x' }, sig())).toMatch(/off/i);
    expect(logged(log)).toEqual([]);
  });
  it('an error answer, a refused field and a store that is not ready are text, never a throw', async () => {
    const cwd = project();
    const { w } = spied({ knowl_update: [{ content: [{ type: 'text', text: 'No knowledge item zzz.\nmore' }], isError: true }] });
    await started(w, cwd);
    expect(await w.backend.callTool!({ cwd }, 'knowl_update', { id: 'zzz' }, sig())).toBe('No knowledge item zzz.\nmore');
    expect(await w.backend.callTool!({ cwd }, 'knowl_update', { id: 'a', bogus: 1 }, sig())).toContain('bogus');
    expect(await w.backend.callTool!({ cwd: tmp() }, 'knowl_query', {}, sig())).toBe('Memory needs a git repository here.');
  });
  it('an agent write is not Reins\' own: the reins tag and the reins source are taken off', async () => {
    const cwd = project();
    const ok = [[{ type: 'text', text: 'Successfully stored fact n1' }]];
    const { w, log } = spied({ knowl_store: ok, knowl_update: [[{ type: 'text', text: 'Successfully updated item n1' }]] });
    await started(w, cwd);
    await w.backend.callTool!({ cwd }, 'knowl_store', { category: 'fact', title: 't', content: 'c', tags: ['reins', 'mine'], source: 'reins' }, sig());
    await w.backend.callTool!({ cwd }, 'knowl_update', { id: 'n1', source: 'reins' }, sig());
    const [s, u] = logged(log);
    expect(s!.arguments.tags).toEqual(['mine']);
    expect(s!.arguments.source).not.toBe('reins');
    expect(u!.arguments.source).not.toBe('reins');
  });
});

describe('the settings line', () => {
  it('has no per-request token line, even with the live list known (deferral makes it false)', async () => {
    const cwd = project();
    const w = world();
    await started(w, cwd);
    const lines = (await w.backend.settingsLines({ cwd })).map((l) => l.text);
    expect(lines.some((t) => t.startsWith('Knowl tools for the agent'))).toBe(false);
    expect(lines.join('\n')).not.toContain('costs tokens');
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
    expect(t).toBe("This chat also has the project's long memory: knowl_store, knowl_query, knowl_update. Save each thing in ONE place. Facts about the project (where it deploys, versions, servers, names), decisions and their reasons (\"we decided X because Y\"), findings and history go to knowl_store, also when the user says \"note\" or \"remember\" and also when it is said in passing; do NOT write them with reins_memory. When the task touches past work, people, preferences or decisions, call knowl_query to see what memory already holds (each note has an id); skip it for small talk. While you work, and before your final answer, store what you verified yourself too: findings, goals, and diagnoses that will come back (an environment quirk, a config trap, a command that needs a flag). The test: could a fresh session get this back from memory alone? If yes, store it. Never store transcripts, secrets or noise. If memory already has an item on the subject you are saving, or the user changes something it holds, change that item with knowl_update (id, and the new title and content) instead of storing a new one; the old one must not stay active. When the user says to forget something, also set it archived with knowl_update. Never ask before you store.");
    expect(t).not.toContain('—');
  });
});
