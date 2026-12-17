// W33 K1a: what a tool mod's ctx gets from the session (outDir, ask, stopChat, lastUserSeq, onClose, hold), the idle hook, and the background view of the main engine.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineEvent, EngineSession, OpenOptions } from '@reins/core';
import { createHolds } from '../src/holds.js';
import type { BgChat, LoadedMod, RegisteredTool, ToolRunCtx } from '../src/mods/types.js';
import { spentOf } from '../src/parallel.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { readSetting, SETTINGS } from '../src/settings.js';
import { openStore } from '../src/store.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';

const tmps: string[] = [];
afterEach(async () => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); await cleanup(); });
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-k1a-'))); tmps.push(d); return d; };

type Body = (ctx: ToolRunCtx) => Promise<string>;
interface Opts {
  id?: string;
  manifest?: object;
  askCost?: number;
  /** Runs inside the main engine's turn number `n` (1 first). */
  main?: (n: number) => Promise<void>;
  /** The main turn waits here until the engine is interrupted. */
  holdForStop?: boolean;
  deps?: Partial<SessionDeps>;
  settings?: Record<string, unknown>;
}
function setup(o: Opts = {}) {
  const id = o.id ?? 's1';
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const state = { body: (async () => '') as Body, turns: 0, interrupted: 0, release: () => {} };
  const makeEngine: MakeEngine = (e) => {
    const mine = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const main = opens.length === 1;
        const s: EngineSession = {
          sessionId: main ? 'e1' : `q${mine}`, compact: async () => ({ text: '', events: [] }), events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          interrupt: async () => { state.interrupted++; state.release(); },
          turn: async () => {
            if (!main) {
              e.onLive({ type: 'text', text: 'noise' } as EngineEvent);
              if (opts.readOnly && !opts.agentTools) return { text: 'the answer', events: [], cost: o.askCost ?? 0, ...({ sources: [{ url: 'https://x.test' }] } as object) };
              return { text: 'helper done', events: [], cost: 0 };
            }
            state.turns++;
            await o.main?.(state.turns);
            if (o.holdForStop && state.interrupted === 0) await new Promise<void>((r) => { state.release = r; });
            return { text: 'ok', events: [], cost: 0 };
          },
        };
        return s;
      },
    };
  };
  const tool: RegisteredTool = {
    mod: 'toy', spec: { name: 't_ctx', description: 'd', schema: { type: 'object' }, readOnly: true },
    run: async (_input, ctx) => state.body(ctx),
  };
  const provider: LoadedMod[] = o.manifest === undefined ? [] : [{ id: 'claude-sub', manifest: o.manifest } as unknown as LoadedMod];
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ MARK: '1' }),
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      tools: () => [tool],
      loaded: (kind: string) => (kind === 'provider' ? provider : []),
    } as unknown as SessionDeps['agentTools'],
    ...o.deps,
  };
  store.putSetting('autoApprove', true);
  for (const [k, v] of Object.entries(o.settings ?? {})) store.putSetting(k, v);
  const row = store.createSession({ id, cwd, engine: 'claude-sub', title: id === 's1' ? 'First chat' : 'Second chat' });
  const s = openSession(deps, row, true);
  const rows = () => store.readLog(id);
  const count = (type: string) => rows().filter((r) => r.type === type).length;
  /** One agent tool call as the engine makes it. */
  const call = async (name: string, input: unknown = {}) => {
    const d = await made[0]!.onApprove({ tool: name, input, agent: name });
    if (d.behavior !== 'allow') return 'DENIED';
    const r = await opens[0]!.onAgentTool!(name, input);
    return typeof r === 'string' ? r : r.text;
  };
  return { s, store, deps, cwd, home, made, opens, state, rows, count, call, id };
}
type World = ReturnType<typeof setup>;
/** The world of the test in progress, for a tool body that needs the store. */
let cur: World;
/** Runs `body` inside the first turn of the chat, as a tool call; answers what the body returned. */
async function inTool(o: Opts, body: Body, text = 'go') {
  let out: string | undefined;
  const w: World = setup({ ...o, main: async (n) => { if (n === 1) out = await w.call('t_ctx'); await o.main?.(n); } });
  cur = w;
  w.state.body = body;
  expect(w.s.message(text)).toEqual({ ok: true });
  await w.s.idle();
  return { w, out };
}

describe('the ctx of a tool mod', () => {
  it('outDir is the engine\'s spill folder of this chat', async () => {
    const { w, out } = await inTool({}, async (ctx) => ctx.outDir);
    expect(out).toBe(path.join(w.home, 'conversations', 'e1.out'));
  });

  it('provider is the chat\'s engine, so native search rows can be ready', async () => {
    const { out } = await inTool({}, async (ctx) => ctx.provider);
    expect(out).toBe('claude-sub');
  });

  it('env is the session\'s key-free env', async () => {
    const { out } = await inTool({}, async (ctx) => JSON.stringify(ctx.env()));
    expect(JSON.parse(out!)).toEqual({ MARK: '1' });
  });

  describe('ask', () => {
    const manifest = { small: 'small-m', nativeSearch: { tool: { type: 'web_search' }, model: 'search-m' } };
    const modelsOf = (w: World) => w.made.slice(1).map((m) => m.model);

    it('uses the manifest\'s small model, and the nativeSearch model for a native search', async () => {
      const { w, out } = await inTool({ manifest }, async (ctx) => {
        const a = await ctx.ask({ prompt: 'q' });
        const b = await ctx.ask({ prompt: 'q', native: 'search' });
        return JSON.stringify([a.text, a.model, b.model]);
      });
      expect(JSON.parse(out!)).toEqual(['the answer', 'small-m', 'search-m']);
      expect(modelsOf(w)).toEqual(['small-m', 'search-m']);
      expect(w.opens[1]!).not.toHaveProperty('native');
      expect((w.opens[2] as OpenOptions & { native?: string }).native).toBe('search');   // native reaches the engine's open options
      expect(w.opens[1]!.readOnly).toBe(true);
      expect(w.opens[1]!.onAgentTool).toBeUndefined();   // no tools of its own
    });

    it('fetch.askModel wins over small, but not for a native search; a named model wins over both', async () => {
      const { w } = await inTool({ manifest, settings: { 'fetch.askModel': 'ask-m' } }, async (ctx) => {
        await ctx.ask({ prompt: 'q' });
        await ctx.ask({ prompt: 'q', native: 'search' });
        await ctx.ask({ prompt: 'q', model: 'own-m' });
        return '';
      });
      expect(modelsOf(w)).toEqual(['ask-m', 'search-m', 'own-m']);
    });

    it('with no small model it asks on the chat\'s own', async () => {
      const { w } = await inTool({}, async (ctx) => { await ctx.ask({ prompt: 'q' }); return ''; });
      expect(w.made[1]!.provider).toBe('claude-sub');
      expect(w.made[1]!.model).toBeUndefined();
    });

    it('hands the result blocks back as raw, and the cost shows in the chat\'s spend', async () => {
      const { w, out } = await inTool({ manifest, askCost: 0.25 }, async (ctx) => {
        const a = await ctx.ask({ prompt: 'q' });
        return JSON.stringify({ raw: a.raw, cost: a.costUsd });
      });
      expect(JSON.parse(out!)).toEqual({ raw: [{ url: 'https://x.test' }], cost: 0.25 });
      expect(spentOf(w.rows()).usd).toBeCloseTo(0.25, 6);
    });

    it('logs no agent row, no engine row and no note, and asks no question', async () => {
      const kinds = () => ['agent_started', 'engine', 'note', 'question'].map((t) => cur.count(t));
      let before: number[] = [];
      let after: number[] = [];
      const { w } = await inTool({ manifest }, async (ctx) => {
        before = kinds();
        await ctx.ask({ prompt: 'q' });
        after = kinds();
        return '';
      });
      expect(after).toEqual(before);
      expect(w.made).toHaveLength(2);   // the ask engine was made, and its text event reached no row
    });

    it('a spent chat cap throws its words, opens no engine and no question', async () => {
      const { w, out } = await inTool({ manifest, settings: { chatCapUsd: 1 } }, async (ctx) => {
        cur.store.appendLog('s1', { type: 'turn_ended', data: { text: '', cost: 2 } });
        try { await ctx.ask({ prompt: 'q' }); return 'asked'; } catch (e) { return (e as Error).message; }
      });
      expect(out).not.toBe('asked');
      expect(out).toMatch(/spending limit has \$0 left/);
      expect(w.made).toHaveLength(1);
      expect(w.count('question')).toBe(0);
    });
  });

  it('stopChat stops the running turn', async () => {
    const { w } = await inTool({ holdForStop: true }, async (ctx) => { ctx.stopChat(); return ''; });
    expect(w.state.interrupted).toBeGreaterThan(0);
    expect(w.rows().find((r) => r.type === 'card_queued')!.data).toMatchObject({ kind: 'stop', by: 'tool' });
  });

  it('lastUserSeq is the newest user message, and skips one Reins wrote', async () => {
    const seen: number[] = [];
    const { w } = await inTool({}, async (ctx) => { seen.push(ctx.lastUserSeq()); return ''; }, 'first');
    const seqOf = (text: string) => w.rows().find((r) => r.type === 'message' && (r.data as { text?: string }).text === text)!.seq;
    expect(seen).toEqual([seqOf('first')]);
    // A wake turn is written by Reins: the newest user message is still the first one.
    expect(w.s.message('wake', [], 'reins')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.rows().some((r) => r.type === 'message' && (r.data as { by?: string }).by === 'reins')).toBe(true);
    await w.call('t_ctx');
    expect(seen[1]).toBe(seqOf('first'));
    expect(w.s.message('second')).toEqual({ ok: true });
    await w.s.idle();
    await w.call('t_ctx');
    expect(seen[2]).toBe(seqOf('second'));
  });

  it('onClose runs when the chat closes, once', async () => {
    let n = 0;
    const { w } = await inTool({}, async (ctx) => { ctx.onClose(() => { n++; }); return ''; });
    expect(n).toBe(0);
    await w.s.close();
    expect(n).toBe(1);
    await w.s.shutdown();
    expect(n).toBe(1);
  });

  it('onClose runs on a server stop too', async () => {
    let n = 0;
    const { w } = await inTool({}, async (ctx) => { ctx.onClose(() => { n++; }); return ''; });
    await w.s.shutdown();
    expect(n).toBe(1);
  });

  it('a second chat holding the same name is refused with the first chat\'s title; holds.stop calls the mod\'s stop', async () => {
    const holds = createHolds();
    let stopped = 0;
    const first = await inTool({ deps: { holds } }, async (ctx) => { ctx.hold('computer', 'Using the computer', () => { stopped++; }); return ''; });
    expect(holds.list().map((h) => [h.name, h.sessionId, h.words])).toEqual([['computer', 's1', 'Using the computer']]);
    const second = await inTool({ id: 's2', deps: { holds } }, async (ctx) => { try { ctx.hold('computer', 'x', () => {}); return 'held'; } catch (e) { return (e as Error).message; } });
    expect(second.out).toBe('Another chat (First chat) is using the computer now.');
    expect(holds.stop('computer')).toBe(true);
    expect(stopped).toBe(1);
    expect(holds.list()).toEqual([]);
    expect(holds.stop('computer')).toBe(false);
    void first;
  });

  it('closing the chat releases its hold', async () => {
    const holds = createHolds();
    const { w } = await inTool({ deps: { holds } }, async (ctx) => { ctx.hold('computer', 'w', () => {}); return ''; });
    expect(holds.list()).toHaveLength(1);
    await w.s.close();
    expect(holds.list()).toEqual([]);
  });
});

describe('the session hooks', () => {
  it('onIdle fires once when a turn ends', async () => {
    const calls: string[] = [];
    const w = setup({ deps: { onIdle: (id) => { calls.push(id); } } });
    expect(w.s.message('go')).toEqual({ ok: true });
    await w.s.idle();
    await until(() => calls.length > 0);
    expect(calls).toEqual(['s1']);
  });

  it('a throwing onIdle never breaks the chat', async () => {
    const w = setup({ deps: { onIdle: () => { throw new Error('boom'); } } });
    expect(w.s.message('go')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.s.status()).toBe('idle');
  });

  it('the main engine gets the chat\'s background view; a helper\'s engine and the ask engine do not', async () => {
    const bg = { start: () => ({ id: 'b1', log: 'x' }), list: () => [], stop: () => true, note: () => {} } as BgChat;
    const asked: string[] = [];
    const w = setup({ deps: { background: { forChat: (id) => { asked.push(id); return bg; } } }, main: async (n) => { if (n === 1) { out = await w.call('reins_helpers', { tasks: [{ name: 'a', prompt: 'x' }, { name: 'b', prompt: 'y' }] }); await w.call('t_ctx'); } } });
    let out = '';
    cur = w;
    w.state.body = async (ctx) => { await ctx.ask({ prompt: 'q' }); return ''; };
    expect(w.s.message('go')).toEqual({ ok: true });
    await w.s.idle();
    expect(out).toContain('helper done');
    expect(w.made.length).toBeGreaterThanOrEqual(4);   // main, two helpers, one ask
    expect(w.made[0]!.background).toBe(bg);
    expect(w.made.slice(1).map((m) => m.background)).toEqual(w.made.slice(1).map(() => undefined));
    expect(new Set(asked)).toEqual(new Set(['s1']));
  });
});

describe('the W33 settings', () => {
  const S = SETTINGS as Record<string, { default: unknown; valid(v: unknown): boolean }>;
  it('every key of the spec has its default', () => {
    const want: Record<string, unknown> = {
      'fetch.searchOrder': [], 'fetch.askModel': '', 'fetch.digest': true, 'bg.wake': true, 'bg.maxMinutes': 0, 'browser.cdpUrl': '', 'browser.show': false,
      'browser.downloads': '', 'browser.idleMinutes': 10, 'computer.maxWidth': 1366, 'computer.cursor': true, 'vibe.pack': '',
    };
    for (const [k, v] of Object.entries(want)) expect(S[k]?.default, k).toEqual(v);
  });

  it.each([
    ['fetch.searchOrder', 'search-brave'], ['fetch.searchOrder', [1]], ['fetch.askModel', 3], ['fetch.digest', 'yes'], ['bg.wake', 1], ['bg.maxMinutes', -1], ['bg.maxMinutes', 1.5],
    ['browser.cdpUrl', 5], ['browser.show', 'true'], ['browser.downloads', {}], ['browser.idleMinutes', 0], ['browser.idleMinutes', 2.5], ['computer.maxWidth', 10], ['computer.cursor', 'on'], ['vibe.pack', 7],
  ])('%s refuses %j', (key, value) => {
    expect(S[key]!.valid(value)).toBe(false);
  });

  it.each([
    ['fetch.searchOrder', ['search-exa-free', 'search-ddg']], ['fetch.askModel', 'claude-sub:small-m'], ['fetch.digest', false], ['bg.wake', false], ['bg.maxMinutes', 30],
    ['browser.cdpUrl', 'http://127.0.0.1:9222'], ['browser.show', true], ['browser.downloads', 'C:\\Users\\x\\Downloads'], ['browser.idleMinutes', 1], ['computer.maxWidth', 1920], ['computer.cursor', false], ['vibe.pack', 'vibe-default'],
  ])('%s takes %j', (key, value) => {
    expect(S[key]!.valid(value)).toBe(true);
  });

  it('the four Safety keys are read and set on /api/restore/settings; the others are not', async () => {
    const w = await bootLoop();
    const got = (await w.api('GET', '/api/restore/settings')).json;
    expect([got['bg.wake'], got['browser.show'], got['browser.cdpUrl'], got['computer.cursor']]).toEqual([true, false, '', true]);
    for (const [key, value] of [['bg.wake', false], ['browser.show', true], ['browser.cdpUrl', 'http://127.0.0.1:9222'], ['computer.cursor', false]] as const) {
      expect((await w.api('PUT', '/api/restore/settings', { body: { key, value } })).status, key).toBe(200);
      expect(readSetting(w.store, key)).toBe(value);
    }
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'bg.wake', value: 'no' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'browser.idleMinutes', value: 5 } })).status).toBe(400);   // not a Safety setting
  });
});
