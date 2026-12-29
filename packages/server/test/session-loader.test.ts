// W26 T4: the loader in a chat (reins_find, reins_load, reins_call), the counts line, the one unwrap at the approval, hook, cost and call seams, and the
// suggestions on each message. A scripted engine stands in for the loop: it asks the session's approval and then calls `onAgentTool`, as the real engine does.
// The MCP servers are the real fixture under the real pool. The playbook cases are the ones of the old find-playbook-session test.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Decision, EngineSession, OpenOptions } from '@reins/core';
import { BUSY_CHAT_WORDS, NEEDS_CHECK_WORDS, NOT_APPROVED_WORDS, type Playbook } from '../src/agent-tools.js';
import { DENY_AGENT, DENY_CHAT } from '../src/approve-fence.js';
import type { Hook } from '../src/hooks.js';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { put as putMedia } from '../src/media.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { namesHome } from '../src/loop/shell.js';
import { findSkills } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';
import { until } from './helpers.js';

usePack();

const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
const ECHO = 'mcp:mcp__fake__echo';
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ld-'))); tmps.push(d); return d; };
const pools: Array<ReturnType<typeof createMcpPool>> = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  for (const d of tmps.splice(0)) {
    for (let i = 0; i < 25; i++) {
      try { fs.rmSync(d, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
  }
});

const node = (...args: string[]) => `"${process.execPath}" ${args.map((a) => `"${a}"`).join(' ')}`;
const NOTES_BODY = 'Read the git log, then write the notes.';
const skillAt = (home: string, name: string, front: string, body = `Body of ${name}.`) => {
  const dir = path.join(home, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n${front}\n---\n${body}\n`);
  return dir;
};

interface Server { id: string; label: string; flags?: string[] }
interface Opts {
  auto?: boolean; home?: string; servers?: Server[]; skills?: number; playbooks?: Array<Playbook & { path: string }>; hooks?: Hook[]; files?: boolean; memory?: boolean; fenced?: boolean;
  /** Extra skills, as [name, front matter lines, body]. */
  extra?: Array<[string, string, string?]>;
  turn?: (text: string) => Promise<void>;
}
const ONE: Server[] = [{ id: 'fake', label: 'Fake' }];

async function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  store.putSetting('suggest.onMessage', true);   // W49 F1: the keyword hint and the playbook match are off by default; these tests are about them
  const cwd = tmp();
  const home = o.home ?? tmp();
  const servers = o.servers ?? ONE;
  skillAt(home, 'release-notes', 'description: Write release notes from the git log', NOTES_BODY);
  fs.writeFileSync(path.join(home, 'skills', 'release-notes', 'extra.md'), 'EXTRA FILE');
  skillAt(home, 'hidden-one', 'description: Only the user picks me\ndisable-model-invocation: true', 'Hidden body.');
  for (let i = 0; i < (o.skills ?? 0); i++) skillAt(home, `gen-skill-${i}`, `description: Generated skill number ${i} about topic${i}`);
  for (const [name, front, body] of o.extra ?? []) skillAt(home, name, front, body);
  const pool = createMcpPool({
    env: () => ({ ...process.env }), key: () => undefined,
    putMedia: (buf, name) => putMedia(home, Readable.from([buf]), name, (s) => s),
  });
  pools.push(pool);
  await pool.sync(servers.map((s): McpServer => ({ id: s.id, label: s.label, command: node(FAKE, ...(s.flags ?? [])) })));
  pool.open(cwd);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const sent: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => { sent.push(t); await o.turn?.(t); return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const playbooks = o.playbooks ?? [];
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }),
    mcp: pool,
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [{ id: 'template-fix', purpose: 'Make failing tests pass.', needs: 'check' }], templateText: () => ({ error: 'none' }),
      workflows: () => playbooks, writeWorkflow: () => ({ status: 200, body: {} }),
      skills: (c) => findSkills({ home, cwd: c, sources: [] }),
      mcpLabels: () => servers.map((s) => s.label),
      blocks: () => [{ id: 'fork', label: 'Fork', description: 'Run branches side by side.' }],
    },
    toolWords: (_p, tool) => ({ text: `Run ${tool}`, more: 0 }),
    ...(o.hooks ? { hooks: () => o.hooks! } : {}),
    ...(o.files ? { memoryFiles: { block: () => ({ skipped: [] }), move: async () => undefined, apply: async () => ({ answer: 'memory saved', changes: [] }) } } : {}),
    ...(o.memory ? { memory: { hostConfig: async () => ({ tools: [{ name: 'mem_find', description: 'Find a note.', schema: { type: 'object' } }] }), callTool: async () => 'a note', noteTool: () => {}, release: () => {}, beforeTurn: async (t: { text: string }) => t.text } as unknown as NonNullable<SessionDeps['memory']> } : {}),
    ...(o.fenced ? { parallel: { fenced: () => true, capWords: () => undefined, approve: () => 'fence' as const } } : {}),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.putSetting('autoApprove', true);
  const s = openSession(deps, row, true);
  const rows = () => store.readLog('s1');
  const notes = () => rows().filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
  const questions = () => rows().filter((r) => r.type === 'question').map((r) => r.data as { kind: string; prompt: string; id: string; plain?: string; detail?: string });
  return { s, pool, made, opens, sent, rows, notes, questions, cwd, home };
}
type World = Awaited<ReturnType<typeof setup>>;
const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);
const first = async (w: World, text = 'go') => { expect(w.s.message(text)).toEqual({ ok: true }); await w.s.idle(); };
const names = (o: OpenOptions) => (o.agentTools ?? []).map((t) => t.name);
const live = () => new AbortController().signal;
/** One agent tool call as the engine makes it: the approval, then the call. */
const call = async (w: World, name: string, input: unknown): Promise<{ d: Decision; text?: string }> => {
  const d = await w.made[0]!.onApprove({ tool: name, input, agent: name });
  return d.behavior === 'allow' ? { d, text: textOf(await w.opens[0]!.onAgentTool!(name, input)) } : { d };
};
const ready = (w: World, id = 'fake') => w.pool.one(w.cwd, id, live());
const hook = (event: Hook['event'], script: string, over: Partial<Hook> = {}): Hook => {
  const file = path.join(tmp(), 'hook.js');
  fs.writeFileSync(file, script);
  return { event, label: 'guard', command: node(file), ...over };
};

describe('what a chat is offered', () => {
  it('only the loader goes in the tool list, the memory tool with its files, and the counts line is the only listing', async () => {
    const w = await setup({ playbooks: [{ id: 'small', path: 'x', purpose: 'Rename the widget' }] });
    await first(w);
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
    expect(w.opens[0]!.skills).toMatch(/^Installed here: 1 skill, 2 playbooks, 1 MCP server \(Fake\), 2 Reins tools, 1 block\. None is loaded\.(\n|$)/);
    for (const n of ['release-notes', 'small', 'fork', 'reins_parallel']) expect(w.opens[0]!.skills, n).toContain(n);   // W52: the names block lists them (an MCP tool only once its server is cached); the guidance still names none
    for (const n of ['release-notes', 'small', 'fork', 'reins_parallel', 'echo']) expect(w.opens[0]!.guidance ?? '', n).not.toContain(n);
    const mem = await setup({ files: true });
    await first(mem);
    expect(names(mem.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_memory', 'reins_find', 'reins_load', 'reins_call']);
  });

  it('a fenced task gets no loader, no counts line and no callback', async () => {
    const w = await setup({ fenced: true });
    await first(w);
    expect(w.opens[0]!.agentTools).toBeUndefined();
    expect(w.opens[0]!.skills).toBeUndefined();
    expect(w.opens[0]!.onAgentTool).toBeUndefined();
  });

  it('the MCP tools are not in the host config any more: the engine gets no hostConfig without memory', async () => {
    const w = await setup();
    await first(w);
    expect(w.made[0]!.hostConfig).toBeUndefined();
  });
});

describe('find and load', () => {
  it('find, then load a skill, returns its body; a file reads one file; the (loaded) mark shows; a user-only skill is not found', async () => {
    const w = await setup({ auto: false });
    await first(w);
    const f = await call(w, 'reins_find', { query: 'release notes git log' });
    expect(f.text).toContain('skill:release-notes: Write release notes from the git log');
    expect(f.text).not.toContain('(loaded)');
    expect((await call(w, 'reins_find', { query: 'only the user picks me' })).text).not.toContain('hidden-one');
    const l = await call(w, 'reins_load', { id: 'skill:release-notes' });
    expect(l.text).toContain(`[skill release-notes begins]\n${NOTES_BODY}\n[skill release-notes ends]`);
    expect(l.text).toContain('- extra.md');
    expect((await call(w, 'reins_find', { query: 'release notes git log' })).text).toContain('skill:release-notes: Write release notes from the git log (loaded)');
    expect((await call(w, 'reins_load', { id: 'skill:release-notes', file: 'extra.md' })).text).toBe('EXTRA FILE');
    expect((await call(w, 'reins_load', { id: 'skill:release-notes', file: '../hidden-one/SKILL.md' })).text).toMatch(/^Blocked by Reins/);
    expect((await call(w, 'reins_load', { id: 'skill:nope' })).text).toMatch(/There is no item "skill:nope"/);
    expect(w.questions()).toEqual([]);   // find and load never open a card
  });

  it('a Reins tool and a block load as text; the tool says how to call it', async () => {
    const w = await setup();
    await first(w);
    const t = (await call(w, 'reins_load', { id: 'tool:reins_parallel' })).text!;
    expect(t).toContain('Input schema:');
    expect(t).toContain('reins_call { id: "tool:reins_parallel"');
    const fork = (await call(w, 'reins_load', { id: 'block:fork' })).text!;
    expect(fork).toMatch(/^Fork: Run branches side by side\.\n/);
    expect(fork).toContain('`by: judge`');   // how a saved playbook gets more than plain steps
  });

  it('reins_helpers is in the tool list of a fresh chat, so a find does not list it and it is no item', async () => {
    const w = await setup();
    await first(w);
    expect(names(w.opens[0]!)).toContain('reins_helpers');
    expect((await call(w, 'reins_find', { query: 'split work helpers' })).text).not.toContain('tool:reins_helpers');
    expect((await call(w, 'reins_load', { id: 'tool:reins_helpers' })).text).toMatch(/There is no item/);
    expect(w.opens[0]!.itemOf!('reins_helpers', { tasks: [] })).toBeUndefined();
    expect(w.opens[0]!.itemOf!('reins_call', { id: 'tool:reins_helpers' })).toBeUndefined();
  });

  it('W30 3: itemOf gives one id for a load, a reins_call and a call by real name; only MCP and Reins tool items are unloadable', async () => {
    const w = await setup({ playbooks: [{ id: 'small', path: 'x', purpose: 'Rename the widget', steps: 'do it' }] });
    await first(w);
    await ready(w);
    const of = w.opens[0]!.itemOf!;
    const mcp = { id: ECHO, load: false, unloadable: true };
    expect(of('reins_load', { id: ECHO })).toEqual({ ...mcp, load: true });
    expect(of('reins_load', { id: 'mcp__fake__echo' })).toEqual({ ...mcp, load: true });
    expect(of('reins_call', { id: 'mcp__fake__echo', input: {} })).toEqual(mcp);
    expect(of('reins_call', { id: ECHO, input: {} })).toEqual(mcp);
    expect(of('mcp__fake__echo', { text: 'hi' })).toEqual(mcp);
    expect(of('reins_load', { id: 'tool:reins_parallel' })).toEqual({ id: 'tool:reins_parallel', load: true, unloadable: true });
    expect(of('reins_load', { id: 'skill:release-notes' })).toEqual({ id: 'skill:release-notes', load: true, unloadable: false });
    expect(of('reins_load', { id: 'playbook:small' })).toEqual({ id: 'playbook:small', load: true, unloadable: false });
    expect(of('reins_load', { id: 'block:fork' })).toEqual({ id: 'block:fork', load: true, unloadable: false });
    // Not items: a fixed tool in a reins_call, a made-up id, a plain tool, bad args.
    expect(of('reins_call', { id: 'reins_find' })).toBeUndefined();
    expect(of('reins_load', { id: 'nope' })).toBeUndefined();
    expect(of('Read', { file_path: 'x' })).toBeUndefined();
    expect(of('reins_load', null)).toBeUndefined();
  });

  it('the yes of a find is good for one call, like every agent tool', async () => {
    const w = await setup();
    await first(w);
    await call(w, 'reins_find', { query: 'notes' });
    expect(await w.opens[0]!.onAgentTool!('reins_find', { query: 'notes' })).toBe(NOT_APPROVED_WORDS);
  });
});

describe('an MCP tool through the loader', () => {
  it('load it, then reins_call it: the echo answer comes back and the tool list did not change', async () => {
    const w = await setup({ auto: true });
    await first(w);
    await ready(w);
    const before = JSON.stringify(w.opens[0]!.agentTools);
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain(`${ECHO}: `);
    const l = await call(w, 'reins_load', { id: ECHO });
    expect(l.text).toContain('Input schema:');
    expect(l.text).toContain(`reins_call { id: "${ECHO}"`);
    const c = await call(w, 'reins_call', { id: ECHO, input: { text: 'hi' } });
    expect(c.text).toContain('echo {"text":"hi"}');
    expect(JSON.stringify(w.opens[0]!.agentTools)).toBe(before);
    expect(w.opens).toHaveLength(1);
    // A bare name does as well, once loaded.
    expect((await call(w, 'reins_call', { id: 'mcp__fake__echo', input: { text: 'again' } })).text).toContain('echo {"text":"again"}');
  });

  it('reins_call of a findable id that was never loaded runs (the load is implied) and marks it loaded', async () => {
    const w = await setup({ auto: true });
    await first(w);
    await ready(w);
    const c = await call(w, 'reins_call', { id: ECHO, input: { text: 'hi' } });
    expect(c.d).toEqual({ behavior: 'allow' });
    expect(c.text).toContain('echo {"text":"hi"}');
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain(`${ECHO}: `);
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain('(loaded)');
  });

  it('an unload told by the engine (onUnload) clears the "(loaded)" mark, and a load marks it again', async () => {
    const w = await setup({ auto: true });
    await first(w);
    await ready(w);
    await call(w, 'reins_call', { id: ECHO, input: { text: 'hi' } });
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain('(loaded)');
    w.opens[0]!.onUnload!([ECHO]);
    expect((await call(w, 'reins_find', { query: 'echo' })).text).not.toContain('(loaded)');
    await call(w, 'reins_load', { id: ECHO });
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain('(loaded)');
  });

  it('a call of an id nobody has is refused with find words, and opens no card', async () => {
    const w = await setup();
    await first(w);
    await ready(w);
    const c = await call(w, 'reins_call', { id: 'skill:nope', input: {} });
    expect(c.d).toEqual({ behavior: 'allow' });
    expect(c.text).toBe('There is no item "skill:nope". Find one with reins_find.');
    expect(w.questions()).toEqual([]);
  });

  describe('by its real name (known)', () => {
    const known = (w: World, n: string) => w.opens[0]!.known!(n);

    it('a bare mcp__fake__echo, never loaded, returns the echo with the echo card', async () => {
      let out: string | undefined;
      const w: World = await setup({ turn: async () => { await ready(w); expect(known(w, 'mcp__fake__echo')).toBe(true); out = (await call(w, 'mcp__fake__echo', { text: 'hi' })).text; } });
      expect(w.s.message('go')).toEqual({ ok: true });
      await until(() => w.questions().length === 1);
      const q = w.questions()[0]!;
      expect(q.kind).toBe('tool');
      expect(q.prompt).toContain('mcp__fake__echo');
      expect(q.plain).toBe('Run mcp__fake__echo');
      w.s.answer(q.id, 'y');
      await w.s.idle();
      expect(out).toContain('echo {"text":"hi"}');
    });

    it('a PreToolUse hook with matcher mcp__fake__.* blocks it', async () => {
      const w = await setup({ auto: true, hooks: [hook('PreToolUse', 'process.stderr.write("no mcp today");process.exit(2)', { matcher: 'mcp__fake__.*' })] });
      await first(w);
      await ready(w);
      expect(await w.made[0]!.preTool!('mcp__fake__echo', { text: 'x' }, 'c1', live())).toBe('no mcp today');
    });

    it('--yes denies it', async () => {
      const w = await setup({ auto: true });
      await first(w);
      await ready(w);
      expect(w.s.settings({ approve: 'fence' })).toEqual({ ok: true });
      const d = await w.made[0]!.onApprove({ tool: 'mcp__fake__echo', input: {}, agent: 'mcp__fake__echo' });
      expect(d).toEqual({ behavior: 'deny', message: DENY_CHAT.slice(2) });
    });

    it('a made-up name is not known, and a name equal to a saved playbook id is not known under auto-approve', async () => {
      const w = await setup({ auto: true, playbooks: [{ id: 'small', path: 'x', purpose: 'Rename the widget' }] });
      await first(w);
      await ready(w);
      expect(known(w, 'mcp__fake__nope')).toBe(false);
      expect(known(w, 'mcp__ghost__echo')).toBe(false);
      expect(known(w, 'small')).toBe(false);
      expect(known(w, 'playbook:small')).toBe(false);
      expect(known(w, 'release-notes')).toBe(false);   // a skill has no call
      expect(known(w, 'reins_parallel')).toBe(true);   // a loadable Reins tool has one
    });

    it('a cached-only or starting tool is known, and the call waits for its server', async () => {
      const w = await setup({ auto: true, servers: [{ id: 'fake', label: 'Fake', flags: ['--slow-init', '2'] }] });
      await first(w);
      expect(known(w, 'mcp__fake__echo')).toBe(true);   // the server is starting: its pending name counts
      const c = await call(w, 'mcp__fake__echo', { text: 'late' });
      expect(w.notes()).toContain('Waiting for MCP server fake to start.');
      expect(c.text).toContain('echo {"text":"late"}');
    });
  });

  it('the card of the call is the echo tool\'s, and never says reins_call', async () => {
    let out: string | undefined;
    const w: World = await setup({
      turn: async () => {
        await ready(w);
        await call(w, 'reins_load', { id: ECHO });
        out = (await call(w, 'reins_call', { id: ECHO, input: { text: 'hi' } })).text;
      },
    });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.questions().length === 1);
    const q = w.questions()[0]!;
    expect(q.kind).toBe('tool');
    expect(q.prompt).toContain('mcp__fake__echo');
    expect(q.plain).toBe('Run mcp__fake__echo');
    expect(JSON.stringify(q)).not.toContain('reins_call');
    w.s.answer(q.id, 'y');
    await w.s.idle();
    expect(out).toContain('echo {"text":"hi"}');
    expect(w.questions()).toHaveLength(1);   // the find and the load asked nothing
  });

  it('a direct reins_helpers call asks its own card, runs, and the card never shows reins_call', async () => {
    let out: string | undefined;
    const w: World = await setup({
      turn: async () => { out = (await call(w, 'reins_helpers', { tasks: [{ name: 'a', prompt: 'x' }] })).text; },
    });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.questions().length === 1);
    const q = w.questions()[0]!;
    expect(q.plain).toBe('Run reins_helpers');
    expect(JSON.stringify(q)).not.toContain('reins_call');
    w.s.answer(q.id, 'y');
    await w.s.idle();
    expect(out).toMatch(/^Not started: helpers take 2 to 6 tasks, this has 1/);   // it reached callHelpers
  });

  it('a PreToolUse hook with matcher mcp__fake__.* blocks reins_call of the echo tool, and a PostToolUse sees the inner name', async () => {
    const w = await setup({ auto: true, hooks: [hook('PreToolUse', 'process.stderr.write("no mcp today");process.exit(2)', { matcher: 'mcp__fake__.*' })] });
    await first(w);
    await ready(w);
    await call(w, 'reins_load', { id: ECHO });
    expect(await w.made[0]!.preTool!('reins_call', { id: ECHO, input: { text: 'x' } }, 'c1', live())).toBe('no mcp today');
    expect(await w.made[0]!.preTool!('reins_find', { query: 'x' }, 'c2', live())).toBeUndefined();
    expect(await w.made[0]!.preTool!('reins_call', { id: 'skill:nope', input: {} }, 'c3', live())).toBeUndefined();
  });

  it('--yes denies it, as it denies an MCP tool called by its own name', async () => {
    const w = await setup({ auto: true });
    await first(w);
    await ready(w);
    await call(w, 'reins_load', { id: ECHO });
    expect(w.s.settings({ approve: 'fence' })).toEqual({ ok: true });
    const d = await w.made[0]!.onApprove({ tool: 'reins_call', input: { id: ECHO, input: {} }, agent: 'reins_call' });
    expect(d).toEqual({ behavior: 'deny', message: DENY_CHAT.slice(2) });
  });

  it('a load on a server that is still starting waits for that one and says so', async () => {
    const w = await setup({ auto: true, servers: [{ id: 'fake', label: 'Fake', flags: ['--slow-init', '3'] }] });
    await first(w);
    const l = await call(w, 'reins_load', { id: ECHO });
    expect(w.notes()).toContain('Waiting for MCP server fake to start.');
    expect(l.text).toContain('Input schema:');
  });

  it('a turn with a hanging server does not wait for it', async () => {
    const w = await setup({ servers: [{ id: 'fake', label: 'Fake', flags: ['--hang-init'] }] });
    const t = Date.now();
    await first(w);
    expect(Date.now() - t).toBeLessThan(8000);
    expect(w.pool.starting(w.cwd)).toEqual(['Fake']);
    expect(w.sent).toEqual(['go']);
    expect((await call(w, 'reins_find', { query: 'echo' })).text).toContain('Not searched yet, still starting: Fake.');
  });
});

/** A chat whose one playbook has a saved file in a real `.reins/workflows/<name>.files/` folder. */
async function withSavedFiles() {
  const home = path.join(tmp(), '.reins');
  const file = path.join(home, 'workflows', 'add-endpoint.reins.md');
  const saved = path.join(home, 'workflows', 'add-endpoint.files', 'scripts', 'run.py');
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, 'print("saved")\n');
  fs.writeFileSync(file, '---\nreins: 1\nname: add-endpoint\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> Run the script.\n');
  const add: Playbook & { path: string } = { id: 'add-endpoint', path: file, purpose: 'Add a REST endpoint with a test and a changelog line', steps: '1. Run the script.', files: [saved] };
  return { w: await setup({ playbooks: [add], auto: true, home }), saved, home, add };
}

describe('a fixed tool named in reins_call', () => {
  it('a Reins tool of the tool list (reins_memory, with or without tool:) runs as that tool, with no card', async () => {
    const w = await setup({ files: true });
    await first(w);
    const ops = { ops: [{ op: 'add', target: 'user', text: 'x' }] };
    expect((await call(w, 'reins_call', { id: 'reins_memory', input: ops })).text).toBe('memory saved');
    expect((await call(w, 'reins_call', { id: 'tool:reins_memory', input: ops })).text).toBe('memory saved');
    expect(w.questions()).toEqual([]);
  });

  it('a tool of the memory backend runs as that tool', async () => {
    const w = await setup({ memory: true });
    await first(w);
    await w.made[0]!.hostConfig!('reins');
    expect((await call(w, 'reins_call', { id: 'mem_find', input: { q: 1 } })).text).toBe('a note');
    expect(w.questions()).toEqual([]);
  });

  it('a loop tool is answered with the always-loaded words, not the load-first words', async () => {
    const w = await setup();
    await first(w);
    expect((await call(w, 'reins_call', { id: 'Read', input: { file_path: 'a' } })).text).toBe('Read is always loaded; call Read directly.');
    expect((await call(w, 'reins_call', { id: 'tool:Bash', input: { command: 'ls' } })).text).toBe('Bash is always loaded; call Bash directly.');
    expect(w.questions()).toEqual([]);
  });
});

describe('playbooks through the loader', () => {
  const small: Playbook & { path: string } = { id: 'small', path: 'x', purpose: 'Rename the widget everywhere', steps: 'do it' };

  it('find shows it, load gives its purpose and steps and how to run it, and neither asks', async () => {
    const w = await setup({ playbooks: [small] });
    await first(w);
    expect((await call(w, 'reins_find', { query: 'rename widget' })).text).toContain('playbook:small: Rename the widget everywhere');
    const l = (await call(w, 'reins_load', { id: 'playbook:small' })).text!;
    expect(l).toContain('small: Rename the widget everywhere. Needs: nothing. Budget: none.');
    expect(l).toContain('Steps of small');
    expect(l).toContain('Only when the user asks for a watched run: reins_call { id: "playbook:small", input: {} }.');
    expect(w.questions()).toEqual([]);
  });

  it('a playbook that needs a test command is refused when none was found, and not marked loaded', async () => {
    const w = await setup();
    await first(w);
    expect((await call(w, 'reins_load', { id: 'playbook:template-fix' })).text).toBe(NEEDS_CHECK_WORDS);
    expect((await call(w, 'reins_find', { query: 'failing tests' })).text).not.toContain('(loaded)');
  });

  it('reins_call of a loaded playbook asks about the run (reins_run_playbook), not about reins_call', async () => {
    let out: string | undefined;
    const w: World = await setup({ playbooks: [small], turn: async () => { await call(w, 'reins_load', { id: 'playbook:small' }); out = (await call(w, 'reins_call', { id: 'playbook:small', input: {} })).text; } });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.questions().length === 1);
    expect(w.questions()[0]!.prompt).toContain('reins_run_playbook');
    expect(JSON.stringify(w.questions()[0])).not.toContain('reins_call');
    w.s.answer(w.questions()[0]!.id, 'n');
    await w.s.idle();
    expect(out).toBeUndefined();
  });

  it('under a parallel fence the loader is denied', async () => {
    const w = await setup({ fenced: true });
    await first(w);
    const d = await w.made[0]!.onApprove({ tool: 'reins_find', input: { query: 'x' }, agent: 'reins_find' });
    expect(d).toEqual({ behavior: 'deny', message: DENY_AGENT.slice(2) });
  });

  it('during a playbook run find still answers, not the busy words', async () => {
    const w = await setup({ auto: true });
    await first(w);
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> One.\n');
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => w.s.status() !== 'idle');
    const r = await call(w, 'reins_find', { query: 'notes' });
    expect(r.text).not.toBe(BUSY_CHAT_WORDS);
    expect(r.text).toContain('skill:release-notes');
  });

  it('a saved playbook that fits the message shows as one line in the note; its steps come only with reins_load (W52)', async () => {
    const add: Playbook & { path: string } = { id: 'add-endpoint', path: 'x', purpose: 'Add a REST endpoint with a test and a changelog line', steps: '1. Route in src/app.js.\n2. Test and changelog.' };
    const w = await setup({ playbooks: [add] });
    await first(w, 'Add a route listing empty columns, with a test and a changelog note.');
    expect(w.sent[0]).toContain('- playbook:add-endpoint:');
    expect(w.sent[0]).not.toContain('1. Route in src/app.js.');
    expect(w.notes().some((n) => /^Saved playbook .* fits/.test(n))).toBe(false);
    expect((await call(w, 'reins_load', { id: 'playbook:add-endpoint' })).text).toContain('1. Route in src/app.js.');
  });

  it('the saved files of a playbook reach the agent in reins_load; an old playbook has no such lines', async () => {
    const { w } = await withSavedFiles();
    await first(w, 'Add a route listing empty columns, with a test and a changelog note.');
    const shown = (text: string) => [...text.matchAll(/^- (.+run\.py)$/gm)].map((m) => m[1]!);
    expect(shown(w.sent[0]!)).toEqual([]);   // the note carries no files
    const loaded = (await call(w, 'reins_load', { id: 'playbook:add-endpoint' })).text!;
    expect(shown(loaded)).toHaveLength(1);
    expect(shown((await call(w, 'reins_load', { id: 'playbook:add-endpoint' })).text!)).toEqual(shown(loaded));   // the same copy, made once per chat
  });

  it('the shown paths of a playbook are a copy outside .reins and the project that the shell does not refuse, and the saved files stay as they were', async () => {
    const { w, saved, home } = await withSavedFiles();
    await first(w, 'Add a route listing empty columns, with a test and a changelog note.');
    const shown = /^- (.+run\.py)$/m.exec((await call(w, 'reins_load', { id: 'playbook:add-endpoint' })).text!)![1]!;
    expect(shown).not.toContain('.reins');
    expect(path.relative(w.cwd, shown).startsWith('..')).toBe(true);
    expect(fs.readFileSync(shown, 'utf8')).toBe('print("saved")\n');
    expect(namesHome(`python3 ${shown}`, { home, platform: process.platform })).toBe(false);
    expect(namesHome(`python3 ${saved}`, { home, platform: process.platform })).toBe(false);   // workflows is an open folder of the home (W67)
    fs.writeFileSync(shown, 'print("changed")\n');
    expect(fs.readFileSync(saved, 'utf8')).toBe('print("saved")\n');
    // the reins_run_playbook reply (a run, in its own copy of the project) shows the same working paths
    const r = (await call(w, 'reins_run_playbook', { name: 'add-endpoint' })).text!;
    expect(r).toContain(shown);
    expect(r).not.toContain('.reins');
    // the copy sits in a private dir of its own, not in a shared fixed folder, and is gone with the chat
    const own = path.dirname(path.dirname(path.dirname(shown)));   // <own>/<playbook id>/scripts/run.py
    expect(path.basename(own)).toMatch(/^reins-playbooks-.{6}$/);
    if (process.platform !== 'win32') expect(fs.statSync(own).mode & 0o777).toBe(0o700);
    await w.s.close();
    expect(fs.existsSync(shown)).toBe(false);   // gone with the chat
    expect(fs.existsSync(own)).toBe(false);
  });

  it('two chats copy the same playbook to two different private dirs', async () => {
    const a = await withSavedFiles();
    const b = await withSavedFiles();
    await first(a.w, 'Add a route listing empty columns, with a test and a changelog note.');
    await first(b.w, 'Add a route listing empty columns, with a test and a changelog note.');
    const at = async (w: World) => /^- (.+run\.py)$/m.exec((await call(w, 'reins_load', { id: 'playbook:add-endpoint' })).text!)![1]!;
    const [pa, pb] = [await at(a.w), await at(b.w)];
    expect(pa).not.toBe(pb);
    await a.w.s.close();
    expect(fs.existsSync(pb)).toBe(true);   // closing one chat leaves the other's copy
    await b.w.s.close();
  });

  it('an old playbook with no saved files has no such lines', async () => {
    const old: Playbook & { path: string } = { id: 'add-column', path: 'y', purpose: 'Add a database column with a migration and a test', steps: '1. Write it.' };
    const w = await setup({ playbooks: [old] });
    await first(w);
    const oldLoaded = (await call(w, 'reins_load', { id: 'playbook:add-column' })).text;
    expect(oldLoaded).toContain('1. Write it.');
    expect(oldLoaded).not.toContain('Saved files');
  });
});

describe('the size of the first request', () => {
  it('400 skills, 8 servers (one hangs) and 12 playbooks cost within 2 KB of a clean home, and the turn is sent while the hanging server still starts', async () => {
    const clean = await setup({ servers: [] });
    await first(clean);
    const servers: Server[] = [
      ...Array.from({ length: 6 }, (_, i): Server => ({ id: `many${i}`, label: `Many${i}`, flags: ['--many', '40'] })),
      { id: 'hang', label: 'Hang', flags: ['--hang-init'] }, { id: 'plain', label: 'Plain' },
    ];
    const playbooks = Array.from({ length: 12 }, (_, i): Playbook & { path: string } => ({ id: `playbook-${i}`, path: 'x', purpose: `Do job number ${i} of the twelve` }));
    let during: string[] = [];
    const big: World = await setup({ skills: 400, servers, playbooks, turn: async () => { during = big.pool.starting(big.cwd); } });
    await first(big);
    expect(big.opens[0]!.skills).toContain('playbook-11');   // W52: the names are in the prompt (no growth cap: the names of 400 skills are the cost of the list)
    expect(big.opens[0]!.skills).toMatch(/^Installed here: 401 skills, 13 playbooks, 8 MCP servers \(Many0, Many1, Many2, Many3, Many4, Many5, Hang, Plain\), 2 Reins tools, 1 block\./);
    expect(during).toContain('Hang');
    expect(big.sent).toEqual(['go']);
  }, 60_000);
});

describe('suggestions on each message', () => {
  const ZQ: [string, string, string] = ['zq-report', 'description: Compile the quarterly figures\ntriggers: [zorblax]', 'ZQ marker body.'];
  const QP: [string, string, string] = ['qp-plan', 'description: Lay out a roadmap\ntriggers: [quuxplan]', 'QP marker body.'];
  const HINT = '[Reins note, not from the user] The installed items that best fit this message, best first.';
  const suggested = (w: World) => w.notes().filter((n) => n.startsWith('Suggested:'));

  it('a message with a trigger word goes with a hint naming that id, and one Suggested row', async () => {
    const w = await setup({ extra: [ZQ] });
    await first(w, 'make the zorblax summary for this repo');
    expect(w.sent[0]).toMatch(/^\[Reins note, not from the user\] The installed items that best fit this message, best first\./);
    expect(w.sent[0]).toContain('- skill:zq-report: Compile the quarterly figures');
    expect(w.sent[0]!.endsWith('make the zorblax summary for this repo')).toBe(true);
    expect(suggested(w)).toHaveLength(1);
    expect(suggested(w)[0]).toMatch(/^Suggested: skill:zq-report[,.]/);   // the trigger ranks it first; W52 lists up to 6
    expect(w.rows().find((r) => r.type === 'message')!.data).toMatchObject({ role: 'user', text: 'make the zorblax summary for this repo' });
  });

  it('an unrelated message goes out as it is, with no Suggested row', async () => {
    const w = await setup({ extra: [ZQ] });
    await first(w, 'thanks, looks good');
    expect(w.sent).toEqual(['thanks, looks good']);
    expect(suggested(w)).toEqual([]);
  });

  it('3 turns, hints in turns 1 and 3: one engine open (tools and system as they were), and each hint is inside its own message', async () => {
    const w = await setup({ extra: [ZQ, QP] });
    await first(w, 'make the zorblax summary');
    await first(w, 'thanks, looks good');
    await first(w, 'now the quuxplan for next year');
    expect(w.opens).toHaveLength(1);
    expect(w.sent[0]!.startsWith(HINT)).toBe(true);
    expect(w.sent[0]).toContain('skill:zq-report');
    expect(w.sent[1]).toBe('thanks, looks good');
    expect(w.sent[2]!.startsWith(HINT)).toBe(true);
    expect(w.sent[2]).toContain('skill:qp-plan');
    expect(w.opens[0]!.guidance ?? '').not.toContain('zq-report');   // W52: the names block holds the name, the note does not live in the system text
  });

  it('an item that still fits is suggested again; an item loaded with reins_load is not suggested', async () => {
    const w = await setup({ extra: [ZQ, QP] });
    await first(w, 'make the zorblax summary');
    await first(w, 'the zorblax summary again');
    expect(w.sent[1]).toContain('- skill:zq-report:');
    await call(w, 'reins_load', { id: 'skill:qp-plan' });
    await first(w, 'the quuxplan please');
    expect(w.sent[2]).not.toContain('skill:qp-plan');
    expect(suggested(w).filter((n) => n.includes('skill:zq-report')).length).toBeGreaterThanOrEqual(2);   // a plain word of the third message may fit it too
    expect(suggested(w).some((n) => n.includes('skill:qp-plan'))).toBe(false);
  });

  it('a skill the user attached is not suggested', async () => {
    const w = await setup({ extra: [ZQ] });
    expect(w.s.message('make the zorblax summary', [], undefined, ['zq-report'])).toEqual({ ok: true });
    await w.s.idle();
    expect(w.sent[0]).toContain('The user attached the skill zq-report.');
    expect(w.sent[0]).not.toContain('- skill:zq-report:');
  });

  it('a message Reins wrote, a parallel task and a run step get no hint', async () => {
    const reins = await setup({ extra: [ZQ] });
    expect(reins.s.message('make the zorblax summary', [], 'reins')).toEqual({ ok: true });
    await reins.s.idle();
    expect(reins.sent).toEqual(['make the zorblax summary']);

    const task = await setup({ extra: [ZQ], fenced: true });
    await first(task, 'make the zorblax summary');
    expect(task.sent).toEqual(['make the zorblax summary']);

    const w = await setup({ extra: [ZQ], auto: true });
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> make the zorblax summary\n');
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => w.sent.length > 0 && w.s.status() === 'idle', 20_000);
    expect(w.sent.some((t) => t.includes('zorblax'))).toBe(true);
    expect(w.sent.some((t) => t.includes(HINT))).toBe(false);
  });
});
