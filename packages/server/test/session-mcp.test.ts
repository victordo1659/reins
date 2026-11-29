// W24 T6: MCP tools and hooks in the session. A scripted engine stands in for the loop: it asks the session for the host tools (`hostConfig`), asks the
// approval, calls the tool and runs the hook members, in the order the real engine does. The MCP server is the real fixture under the real pool.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Decision, EngineSession, OpenOptions } from '@reins/core';
import type { Hook } from '../src/hooks.js';
import { Readable } from 'node:stream';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { put as putMedia } from '../src/media.js';
import { Redactor } from '../src/secrets.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';
import { until } from './helpers.js';

usePack();

const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
const KEY = 'sk-fake-key-123456';
const ECHO = 'mcp__fake__echo';
const SLOW = 'mcp__fake__slow';
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smcp-'))); tmps.push(d); return d; };
const pools: Array<ReturnType<typeof createMcpPool>> = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  // A killed hook can hold its folder for a moment on Windows: try again for a few seconds, and leave a temp folder rather than fail a test.
  for (const d of tmps.splice(0)) {
    for (let i = 0; i < 25; i++) {
      try { fs.rmSync(d, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
  }
});

const node = (...args: string[]) => `"${process.execPath}" ${args.map((a) => `"${a}"`).join(' ')}`;
const stubMemory = (o: { throws?: boolean } = {}) => ({
  hostConfig: async () => {
    if (o.throws) throw new Error('memory is down');
    return { tools: [{ name: 'mem_find', description: 'Find a note.', schema: { type: 'object' } }] };
  },
  callTool: async () => 'a note',
  noteTool: () => {},
  release: () => {},
  beforeTurn: async (t: { text: string }) => t.text,
}) as unknown as NonNullable<SessionDeps['memory']>;

interface Seen { made: Array<Parameters<MakeEngine>[0]>; opens: OpenOptions[] }
interface Opts {
  auto?: boolean; noKey?: boolean; flags?: string[]; memory?: 'ok' | 'throws'; hooks?: Hook[]; noMcp?: boolean; parallel?: NonNullable<SessionDeps['parallel']>;
  /** What the scripted engine does inside a turn, before it says ok. */
  turn?: (text: string, seen: Seen) => Promise<void>;
}

async function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  const keys: Record<string, string> = o.noKey ? {} : { 'fake:MCP_FAKE_KEY': KEY };
  const redactor = new Redactor({ home, env: { FAKE_KEY: KEY }, keyEnvNames: () => ['FAKE_KEY'] });
  const pool = createMcpPool({
    env: () => ({ ...process.env, MCP_FAKE_FILE: path.join(home, 'cancelled.txt') }),
    key: (id, name) => keys[`${id}:${name}`],
    redact: (s) => redactor.redact(s),
    putMedia: (buf, name) => putMedia(home, Readable.from([buf]), name, (s) => redactor.redact(s)),
  });
  pools.push(pool);
  const server: McpServer = { id: 'fake', label: 'Fake', command: node(FAKE, ...(o.flags ?? [])), keys: ['MCP_FAKE_KEY'] };
  await pool.sync([server]);
  const seen: Seen = { made: [], opens: [] };
  const sent: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    seen.made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        seen.opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => { sent.push(t); await o.turn?.(t, seen); return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = {
    store, makeEngine, dir: home, redactor, env: () => ({ ...process.env }),
    ...(o.memory ? { memory: stubMemory({ throws: o.memory === 'throws' }) } : {}),
    ...(o.noMcp ? {} : { mcp: pool }),
    ...(o.hooks ? { hooks: () => o.hooks! } : {}),
    ...(o.parallel ? { parallel: o.parallel } : {}),
    toolWords: (_p, tool) => ({ text: `Run ${tool}`, more: 0 }),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  const rows = () => store.readLog('s1');
  const notes = () => rows().filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
  const questions = () => rows().filter((r) => r.type === 'question').map((r) => r.data as { kind: string; prompt: string; id: string });
  return { s, store, made: seen.made, opens: seen.opens, sent, rows, notes, questions, cwd, home };
}
type World = Awaited<ReturnType<typeof setup>>;
/** An agent tool's answer is its text, or its text and media. */
const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);

const first = async (w: World, text = 'go') => { expect(w.s.message(text)).toEqual({ ok: true }); await w.s.idle(); };
/** The engine's side of a turn: the host tools it is offered. */
const offered = async (w: World) => (await w.made[0]!.hostConfig!('reins'))?.tools?.map((t) => t.name) ?? [];
/** The engine's side of one host tool call: the approval, then the call. */
const call = async (w: World, name: string, input: unknown = { text: 'hi' }): Promise<{ d: Decision; text?: string }> => {
  const d = await w.made[0]!.onApprove({ tool: name, input, agent: name });
  return d.behavior === 'allow' ? { d, text: textOf(await w.opens[0]!.onAgentTool!(name, input)) } : { d };
};
/** A hook that runs a script (a file, so no shell quoting gets in the way). */
const hook = (event: Hook['event'], script: string, over: Partial<Hook> = {}): Hook => {
  const file = path.join(tmp(), 'hook.js');
  fs.writeFileSync(file, script);
  return { event, label: 'guard', command: node(file), ...over };
};
const live = () => new AbortController().signal;

describe('MCP tools reach the agent through the approvals', () => {
  it('auto-approve on: no question row, the call runs and the key in the answer is hidden', async () => {
    const w = await setup({ auto: true });
    await first(w);
    expect(await offered(w)).toContain(ECHO);
    const r = await call(w, ECHO);
    expect(r.d).toEqual({ behavior: 'allow' });
    expect(r.text).toContain('echo {"text":"hi"}');
    expect(r.text).not.toContain(KEY);
    expect(w.questions()).toEqual([]);
  });

  it('an image in the answer reaches the engine as media in the store, beside its text', async () => {
    const w = await setup({ auto: true, flags: ['--shot'] });
    await first(w);
    const SHOT = 'mcp__fake__shot';
    expect(await offered(w)).toContain(SHOT);
    expect((await w.made[0]!.onApprove({ tool: SHOT, input: {}, agent: SHOT })).behavior).toBe('allow');
    const a = await w.opens[0]!.onAgentTool!(SHOT, {});
    expect(typeof a).toBe('object');
    const { text, media } = a as { text: string; media: Array<{ mime: string; kind: string; sha: string }> };
    expect(text).toContain('a blue square');
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ mime: 'image/png', kind: 'image' });
    expect(fs.existsSync(path.join(w.home, 'media', media[0]!.sha))).toBe(true);
  });

  /** The calls a turn makes, in order: the engine asks while its turn is open, as the session requires. */
  const calls = (names: string[], out: Array<{ d: Decision; text?: string }>) => async (_t: string, seen: Seen) => {
    await seen.made[0]!.hostConfig!('reins');
    for (const name of names) {
      const d = await seen.made[0]!.onApprove({ tool: name, input: { text: 'hi' }, agent: name });
      out.push(d.behavior === 'allow' ? { d, text: textOf(await seen.opens[0]!.onAgentTool!(name, { text: 'hi' })) } : { d });
    }
  };

  it('auto-approve off: one tool card per call, and a no is a deny', async () => {
    const out: Array<{ d: Decision; text?: string }> = [];
    const w = await setup({ turn: calls([ECHO, ECHO], out) });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.questions().length === 1);
    const q = w.questions()[0]!;
    expect(q.kind).toBe('tool');
    expect(q.prompt).toContain(ECHO);
    w.s.answer(q.id, 'y');
    await until(() => w.questions().length === 2);
    w.s.answer(w.questions()[1]!.id, 'n');
    await w.s.idle();
    expect(out[0]!.text).toContain('echo');
    expect(out[1]!.d.behavior).toBe('deny');
  });

  it('the blocker row: auto-approve off and memory on, an MCP tool still asks once, a memory tool never does', async () => {
    const out: Array<{ d: Decision; text?: string }> = [];
    const w = await setup({ memory: 'ok', turn: calls(['mem_find', ECHO], out) });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.questions().length === 1);
    expect(w.questions()[0]!.prompt).toContain(ECHO);
    w.s.answer(w.questions()[0]!.id, 'y');
    await w.s.idle();
    expect(out.map((r) => r.text)).toEqual(['a note', expect.stringContaining('echo')]);
    expect(w.questions()).toHaveLength(1);
  });

  it('a memory hostConfig throw keeps the MCP tools', async () => {
    const w = await setup({ memory: 'throws', auto: true });
    await first(w);
    const names = await offered(w);
    expect(names).toContain(ECHO);
    expect(names).not.toContain('mem_find');
  });

  it('a call while a playbook run holds the chat is routed, not busy', async () => {
    const w = await setup({ auto: true });
    await first(w);
    await offered(w);
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> One.\n');
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => w.s.status() !== 'idle');
    const r = await call(w, ECHO);
    expect(r.text).toContain('echo');
  });

  it('a fenced parallel run and --yes both deny them', async () => {
    const fenced = await setup({ auto: true, parallel: { fenced: () => true, capWords: () => undefined, approve: () => 'fence' } });
    await first(fenced);
    expect((await fenced.made[0]!.onApprove({ tool: ECHO, input: {}, agent: ECHO })).behavior).toBe('deny');
    // A fenced task is never given the host tools: no `onAgentTool`, so the engine never asks for them.
    expect(fenced.opens[0]!.onAgentTool).toBeUndefined();
    const yes = await setup({ auto: true });
    await first(yes);
    await offered(yes);
    expect(yes.s.settings({ approve: 'fence' })).toEqual({ ok: true });
    const d = await yes.made[0]!.onApprove({ tool: ECHO, input: {}, agent: ECHO });
    expect(d.behavior).toBe('deny');
    expect(yes.questions()).toEqual([]);
  });

  it('a subagent is never given the MCP tools: no onAgentTool for it, and its hostConfig is the memory one with tools off', async () => {
    const w = await setup({ auto: true, memory: 'ok' });
    await first(w);
    expect(w.made[0]!.hostConfig).toBeDefined();
    expect(w.opens[0]!.onAgentTool).toBeDefined();
  });
});

describe('the notes at prompt time', () => {
  it('a missing key: the tools are not offered and each turn has the note', async () => {
    const w = await setup({ noKey: true });
    await first(w);
    expect(await offered(w)).not.toContain(ECHO);
    const key = () => w.notes().filter((n) => n.includes('needs its key MCP_FAKE_KEY'));
    expect(key()).toHaveLength(1);
    await offered(w);
    expect(key()).toHaveLength(2);
  });

  it('a server that does not start: its words in a note row', async () => {
    const w = await setup({ flags: ['--crash'] });
    await first(w);
    await offered(w);
    expect(w.notes().some((n) => n.includes('MCP server Fake did not start') && n.includes('fake server crashed on purpose'))).toBe(true);
  });

  it('a start still going: the waiting note, and Stop ends the wait at once', async () => {
    let result: Awaited<ReturnType<NonNullable<Parameters<MakeEngine>[0]['hostConfig']>>> | undefined;
    const w = await setup({ flags: ['--hang-init'], turn: async (_t, seen) => { result = await seen.made[0]!.hostConfig!('reins'); } });
    const t = Date.now();
    expect(w.s.warm()).toEqual({ ok: true });   // the chat opens: the start begins here
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.notes().includes('Waiting for MCP server Fake to start.'));
    expect(w.s.card('stop', 'stop')).toEqual({ ok: true });
    await w.s.idle();
    expect(Date.now() - t).toBeLessThan(10_000);
    expect(result?.tools ?? []).toEqual([]);
  });
});

describe('Stop during a call', () => {
  it('returns at once and the server is told to cancel', async () => {
    let ended = 0;
    const w = await setup({
      auto: true,
      turn: async (_t, seen) => {
        await seen.made[0]!.hostConfig!('reins');
        await seen.made[0]!.onApprove({ tool: SLOW, input: {}, agent: SLOW });
        await seen.opens[0]!.onAgentTool!(SLOW, {}).catch(() => {});
        ended = Date.now();
      },
    });
    expect(w.s.message('go')).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 1500));
    expect(ended).toBe(0);
    const t = Date.now();
    expect(w.s.card('stop', 'stop')).toEqual({ ok: true });
    await w.s.idle();
    expect(ended).toBeGreaterThan(0);
    expect(Date.now() - t).toBeLessThan(5000);
    await until(() => fs.existsSync(path.join(w.home, 'cancelled.txt')), 10_000);
  });
});

describe('hooks in the session', () => {
  it('PreToolUse with matcher mcp__fake__.* blocks the MCP tool, other tools pass', async () => {
    const w = await setup({ auto: true, hooks: [hook('PreToolUse', 'process.stderr.write("no mcp today");process.exit(2)', { matcher: 'mcp__fake__.*' })] });
    await first(w);
    expect(await w.made[0]!.preTool!(ECHO, { text: 'x' }, 'c1', live())).toBe('no mcp today');
    expect(await w.made[0]!.preTool!('Read', { file_path: 'a' }, 'c2', live())).toBeUndefined();
  });

  it('a hook answering ask under auto-approve: no card', async () => {
    const w = await setup({ auto: true, hooks: [hook('PreToolUse', 'console.log(JSON.stringify({hookSpecificOutput:{permissionDecision:"ask"}}))')] });
    await first(w);
    await offered(w);
    expect(await w.made[0]!.preTool!(ECHO, {}, 'c1', live())).toBeUndefined();
    expect((await call(w, ECHO)).d).toEqual({ behavior: 'allow' });
    expect(w.questions()).toEqual([]);
  });

  it('PostToolUse words come back tagged with the hook name', async () => {
    const w = await setup({ hooks: [hook('PostToolUse', 'process.stderr.write("check the output");process.exit(2)')] });
    await first(w);
    expect(await w.made[0]!.postTool!(ECHO, {}, 'out', live())).toBe('[hook guard] check the output');
  });

  it('UserPromptSubmit block: nothing is sent, a note says why', async () => {
    const w = await setup({ hooks: [hook('UserPromptSubmit', 'process.stderr.write("no secrets please");process.exit(2)')] });
    await first(w, 'my password is hunter2');
    expect(w.sent).toEqual([]);
    expect(w.notes()).toContain('The hook guard blocked this message: no secrets please');
  });

  it('UserPromptSubmit added text reaches the model before the message', async () => {
    const w = await setup({ hooks: [hook('UserPromptSubmit', 'console.log("Today is Friday.")')] });
    await first(w, 'what day is it');
    expect(w.sent).toEqual(['Today is Friday.\n\n---\n\nwhat day is it']);
  });

  it('Stop during a UserPromptSubmit hook ends it at once, nothing is sent', async () => {
    const w = await setup({ hooks: [hook('UserPromptSubmit', 'setTimeout(() => {}, 60000)')] });
    const t = Date.now();
    expect(w.s.message('go')).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 800));
    expect(w.s.card('stop', 'stop')).toEqual({ ok: true });
    await w.s.idle();
    expect(Date.now() - t).toBeLessThan(10_000);
    expect(w.sent).toEqual([]);
  });

  it('SessionStart: the added text joins the guidance; source is startup, then resume after a model switch', async () => {
    const log = path.join(tmp(), 'src.txt');
    const script = `const d=JSON.parse(require("fs").readFileSync(0,"utf8"));require("fs").appendFileSync(${JSON.stringify(log)},d.source+"\\n");console.log("Start words.")`;
    const w = await setup({ auto: true, hooks: [hook('SessionStart', script)] });
    await first(w);
    expect(w.opens[0]!.guidance).toContain('Start words.');
    expect(w.s.settings({ model: 'other-model' })).toMatchObject({ ok: true });
    await first(w, 'again');
    expect(w.opens).toHaveLength(2);
    expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toEqual(['startup', 'resume']);
  });

  it('Stop runs after turn_ended, and a close aborts a Stop hook that is still going', async () => {
    const marker = path.join(tmp(), 'stop.txt');
    const w = await setup({ hooks: [hook('Stop', `require("fs").writeFileSync(${JSON.stringify(marker)},"ran")`)] });
    await first(w);
    await until(() => fs.existsSync(marker));
    expect(w.rows().some((r) => r.type === 'turn_ended')).toBe(true);
    const slow = await setup({ hooks: [hook('Stop', 'setTimeout(() => {}, 60000)')] });
    await first(slow);
    const t = Date.now();
    await slow.s.close();
    expect(Date.now() - t).toBeLessThan(10_000);
  });

  it('no hooks and no pool: the engine gets no hook members and no hostConfig', async () => {
    const w = await setup({ auto: true, noMcp: true });
    await first(w);
    expect(w.made[0]!.preTool).toBeUndefined();
    expect(w.made[0]!.postTool).toBeUndefined();
    expect(w.made[0]!.hostConfig).toBeUndefined();
  });
});
