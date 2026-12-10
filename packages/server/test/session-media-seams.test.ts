// W35 K0b1: what the session gives a tool mod for media: charge, capCheck, an ask on another provider with a native image tool and media, mediaPath,
// the `show` flag on a tool's answer, and runTool (the app's own click) with its media_spent row.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { EngineSession, Media, OpenOptions } from '@reins/core';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { put as putMedia } from '../src/media.js';
import type { LoadedMod, RegisteredTool, ToolRunCtx } from '../src/mods/types.js';
import { spentOf } from '../src/parallel.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';

const tmps: string[] = [];
const pools: Array<ReturnType<typeof createMcpPool>> = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-k0b1-'))); tmps.push(d); return d; };

type Body = (ctx: ToolRunCtx, input: Record<string, unknown>) => Promise<string | { text: string; media: Media[] }>;
const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

async function setup(o: { settings?: Record<string, unknown>; mcp?: boolean } = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const askTurns: Array<{ text: string; media?: Media[] }> = [];
  const state: { body: Body; main?: () => Promise<void> } = { body: async () => '' };
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const main = opens.length === 1;
        const s: EngineSession = {
          sessionId: main ? 'e1' : `q${opens.length}`, compact: async () => ({ text: '', events: [] }), events: { async *[Symbol.asyncIterator]() {} }, close: async () => {}, interrupt: async () => {},
          turn: async (text: string, media?: Media[]) => {
            if (main) { await state.main?.(); return { text: 'ok', events: [], cost: 0 }; }
            askTurns.push({ text, ...(media ? { media } : {}) });
            return { text: 'made', events: [], cost: 0.01, ...({ sources: [{ type: 'image_generation_call', result: 'AAAA' }] } as object) };
          },
        };
        return s;
      },
    };
  };
  const tools: RegisteredTool[] = [
    { mod: 'toy', spec: { name: 'plain', description: 'd', schema: { type: 'object' }, readOnly: true }, run: async (i, ctx) => state.body(ctx, i) },
    { mod: 'toy', spec: { name: 'shown', description: 'd', schema: { type: 'object' }, readOnly: true }, show: true, run: async (i, ctx) => state.body(ctx, i) },
  ];
  const provider = [{ id: 'claude-sub', manifest: {} } as unknown as LoadedMod];
  let mcp: SessionDeps['mcp'];
  if (o.mcp) {
    const pool = createMcpPool({ env: () => ({ ...process.env }), key: () => undefined, putMedia: (buf, name) => putMedia(home, Readable.from([buf]), name, (s) => s) });
    pools.push(pool);
    await pool.sync([{ id: 'fake', label: 'Fake', command: `"${process.execPath}" "${FAKE}"` } as McpServer]);
    pool.open(cwd);
    mcp = pool;
  }
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({}),
    ...(mcp ? { mcp } : {}),
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => (mcp ? ['Fake'] : []), blocks: () => [],
      tools: () => tools,
      loaded: (kind: string) => (kind === 'provider' ? provider : []),
    } as unknown as SessionDeps['agentTools'],
  };
  store.putSetting('autoApprove', true);
  for (const [k, v] of Object.entries(o.settings ?? {})) store.putSetting(k, v);
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub', title: 'First chat' });
  const s = openSession(deps, row, true);
  const rows = () => store.readLog('s1');
  const count = (type: string) => rows().filter((r) => r.type === type).length;
  /** One agent tool call as the engine makes it, with the whole answer. */
  const call = async (name: string, input: unknown = {}) => {
    const d = await made[0]!.onApprove({ tool: name, input, agent: name });
    if (d.behavior !== 'allow') throw new Error('denied');
    return opens[0]!.onAgentTool!(name, input);
  };
  /** Runs `main` inside the first turn of the chat. */
  const inTurn = async (main: () => Promise<void>) => {
    state.main = main;
    expect(s.message('go')).toEqual({ ok: true });
    await s.idle();
  };
  return { s, store, home, cwd, made, opens, askTurns, state, rows, count, call, inTurn };
}

describe('charge and capCheck', () => {
  it('charge(0.04) in a turn makes turn_ended 0.04 higher', async () => {
    const w = await setup();
    w.state.body = async (ctx) => { ctx.charge(0.04); return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    const ended = w.rows().filter((r) => r.type === 'turn_ended');
    expect((ended.at(-1)!.data as { cost: number }).cost).toBeCloseTo(0.04, 6);
    expect(spentOf(w.rows())).toEqual({ usd: expect.closeTo(0.04, 6), unknown: false });
  });

  it('charge(undefined) marks the turn cost unknown', async () => {
    const w = await setup();
    w.state.body = async (ctx) => { ctx.charge(undefined); return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    expect(w.rows().filter((r) => r.type === 'turn_ended').at(-1)!.data).toMatchObject({ unknown: true });
    expect(spentOf(w.rows()).unknown).toBe(true);
  });

  it('capCheck throws the cap words and opens no ask-the-user card', async () => {
    const w = await setup({ settings: { chatCapUsd: 1 } });
    let said = '';
    w.state.body = async (ctx) => { w.store.appendLog('s1', { type: 'turn_ended', data: { text: '', cost: 2 } }); try { ctx.capCheck(); said = 'passed'; } catch (e) { said = (e as Error).message; } return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    expect(said).toMatch(/spending limit has \$0 left/);
    expect(w.count('question')).toBe(0);
  });

  it('capCheck passes when there is no cap', async () => {
    const w = await setup();
    let said = 'unset';
    w.state.body = async (ctx) => { ctx.capCheck(); said = 'passed'; return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    expect(said).toBe('passed');
  });
});

describe('ask with a native image and media', () => {
  it('opens the other provider with native image, hands it the media, and gives back the sources as raw', async () => {
    const w = await setup();
    const pic: Media = { kind: 'image', mime: 'image/png', name: 'a.png', size: 16, sha: 'a'.repeat(64), tokens: 1 };
    let got: Awaited<ReturnType<ToolRunCtx['ask']>> | undefined;
    w.state.body = async (ctx) => { got = await ctx.ask({ prompt: 'make it blue', model: 'claude-sub:img-m', native: 'image', media: [pic] }); return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    expect((w.opens[1] as OpenOptions & { native?: string }).native).toBe('image');
    expect(w.made[1]!.model).toBe('img-m');
    expect(w.askTurns).toEqual([{ text: 'make it blue', media: [pic] }]);
    expect(got!.raw).toEqual([{ type: 'image_generation_call', result: 'AAAA' }]);
    expect(got!.model).toBe('img-m');
  });

  it('a native search ask still opens with native search and no media', async () => {
    const w = await setup();
    w.state.body = async (ctx) => { await ctx.ask({ prompt: 'q', native: 'search' }); return 'ok'; };
    await w.inTurn(async () => { await w.call('plain'); });
    expect((w.opens[1] as OpenOptions & { native?: string }).native).toBe('search');
    expect(w.askTurns[0]).not.toHaveProperty('media');
  });
});

describe('mediaPath', () => {
  it('is the store file of a put sha, and undefined for an unknown or a bad one', async () => {
    const w = await setup();
    let out: unknown[] = [];
    w.state.body = async (ctx) => {
      const m = await ctx.putMedia(PNG, 'a.png');
      out = [ctx.mediaPath(m.sha), ctx.mediaPath('b'.repeat(64)), ctx.mediaPath('../x'), m.sha];
      return 'ok';
    };
    await w.inTurn(async () => { await w.call('plain'); });
    expect(out[0]).toBe(path.join(w.home, 'media', out[3] as string));
    expect(fs.existsSync(out[0] as string)).toBe(true);
    expect(out[1]).toBeUndefined();
    expect(out[2]).toBeUndefined();
  });
});

describe('show on an answer', () => {
  const answer = async (name: string, mcp = false) => {
    const w = await setup({ mcp });
    w.state.body = async (ctx) => ({ text: 'x', media: [await ctx.putMedia(PNG, 'a.png')] });
    let r: unknown;
    await w.inTurn(async () => { r = await w.call(name, name === 'mcp__fake__echo' ? { text: 'hi' } : {}); });
    return r as { text: string; media: Media[]; show?: true };
  };

  it('a tool with show answers show: true', async () => {
    expect((await answer('shown')).show).toBe(true);
  });

  it('a tool without show has none', async () => {
    const r = await answer('plain');
    expect(r.text).toBe('x');
    expect(r).not.toHaveProperty('show');
  });

  it('an MCP answer has show: true', async () => {
    const w = await setup({ mcp: true });
    let r: unknown;
    await w.inTurn(async () => {
      await until(() => w.made.length > 0);
      r = await w.call('mcp__fake__echo', { text: 'hi' });
    });
    expect(r).toMatchObject({ show: true });
  });
});

describe('runTool', () => {
  it('a cost outside a turn logs one media_spent row, spentOf counts it, and the next turn does not pay it again', async () => {
    const w = await setup();
    w.state.body = async (ctx) => { ctx.charge(0.002); ctx.charge(0.001); return 'sound'; };
    expect(await w.s.runTool('plain', {}, new AbortController().signal)).toBe('sound');
    const rows = w.rows().filter((r) => r.type === 'media_spent');
    expect(rows.map((r) => r.data)).toEqual([{ what: 'plain', cost: expect.closeTo(0.003, 6) }]);
    expect(spentOf(w.rows()).usd).toBeCloseTo(0.003, 6);
    w.state.body = async () => 'ok';
    await w.inTurn(async () => {});
    expect(spentOf(w.rows()).usd).toBeCloseTo(0.003, 6);
  });

  it('an unknown price logs unknown, and a free call logs nothing', async () => {
    const w = await setup();
    w.state.body = async (ctx) => { ctx.charge(undefined); return 'ok'; };
    await w.s.runTool('plain', {}, new AbortController().signal);
    expect(w.rows().filter((r) => r.type === 'media_spent').map((r) => r.data)).toEqual([{ what: 'plain', unknown: true }]);
    expect(spentOf(w.rows()).unknown).toBe(true);
    const free = await setup();
    free.state.body = async (ctx) => { ctx.charge(0); return 'ok'; };
    await free.s.runTool('plain', {}, new AbortController().signal);
    expect(free.count('media_spent')).toBe(0);
  });

  it('refuses a tool that is not installed, and runs with no card', async () => {
    const w = await setup();
    await expect(w.s.runTool('nope', {}, new AbortController().signal)).rejects.toThrow('No nope tool is installed.');
    w.state.body = async () => 'ok';
    await w.s.runTool('plain', {}, new AbortController().signal);
    expect(w.count('question')).toBe(0);
  });

  it('an aborted signal reaches the tool', async () => {
    const w = await setup();
    const ac = new AbortController();
    w.state.body = async (ctx) => { await new Promise<void>((r) => ctx.signal.addEventListener('abort', () => r())); return 'stopped'; };
    const p = w.s.runTool('plain', {}, ac.signal);
    ac.abort();
    expect(await p).toBe('stopped');
  });
});
