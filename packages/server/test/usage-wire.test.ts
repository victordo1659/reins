// W55 T7: the engine's calls reach the table, the stream and GET /api/usage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { EngineSession, OpenOptions } from '@reins/core';
import { createBackground } from '../src/background.js';
import { main } from '../src/cli.js';
import { shellToolName } from '../src/loop/tools.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { createLiveCalls, unknownModel } from '../src/usage-live.js';
import type { ChatCall, LiveCall, UsageReport } from '../src/usage-types.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { FAKE_PROVIDER, repliesOf, until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';
import { usePack } from './pack-helper.js';

usePack();
afterEach(async () => { await cleanup(); await cleanupAll(); });

/** Long waits: these tests run a real server, on a machine that may be busy. */
const WAIT = 45_000;
vi.setConfig({ testTimeout: 120_000 });

/** Every block of the stream, named ones with their data (the shared `openStream` keeps only their names). */
function watch(srv: { port: number; token: string }, only?: string) {
  const blocks: Array<{ event: string; data: any }> = [];
  let buf = '';
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: `/api/stream?token=${srv.token}${only ? `&only=${only}` : ''}`, agent: false }, (res) => {
    res.setEncoding('utf8');
    res.on('error', () => {});
    res.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const lines = buf.slice(0, i).split('\n');
        buf = buf.slice(i + 2);
        const event = lines[0]!.startsWith('event: ') ? lines.shift()!.slice(7) : 'row';
        if (lines[0]?.startsWith('data: ')) blocks.push({ event, data: JSON.parse(lines[0].slice(6)) });
      }
    });
  });
  req.on('error', () => {});
  req.end();
  cleanups.push(() => req.destroy());
  const calls = () => blocks.filter((b) => b.event === 'call').map((b) => b.data as LiveCall);
  const replayed = () => until(() => blocks.some((b) => b.event === 'replay_done'), WAIT);
  const ended = (n = 1) => until(() => blocks.filter((b) => b.event === 'row' && b.data.type === 'turn_ended').length >= n, WAIT);
  return { blocks, calls, replayed, ended };
}
const cleanups: Array<() => void> = [];
afterEach(() => { for (const f of cleanups.splice(0)) f(); });

const read = (w: { cwd: string }) => { fs.writeFileSync(path.join(w.cwd, 'f.txt'), 'x'); return { name: 'Read', input: { file_path: 'f.txt' } }; };
const READ = { name: 'Read', input: { file_path: 'f.txt' } };
const CALL = 20e-6;   // the fake's 10 input at $1 and 5 output at $2 per million
const costs = (w: LoopWorld, id: string) => w.rows(id, 'turn_ended').reduce((n, r) => n + ((r.data as { cost?: number }).cost ?? 0), 0);
const usage = async (w: LoopWorld, days = 30) => (await w.api('GET', `/api/usage?days=${days}`)).json as UsageReport;
const total = (r: UsageReport, k: 'cost' | 'calls') => r.who.reduce((n, x) => n + x[k], 0);

describe('live figures', () => {
  it('a 3-call turn sends three call events before turn_ended, with rising costs', async () => {
    const w = await bootLoop([{ tools: [READ, READ], text: 'DONE' }]);
    read(w);
    const id = await w.session();
    const s = watch(w.srv);
    await s.replayed();
    await w.say(id, 'go');
    await s.ended();
    const end = s.blocks.findIndex((b) => b.data.type === 'turn_ended');
    const before = s.blocks.slice(0, end).filter((b) => b.event === 'call').map((b) => b.data as LiveCall);
    expect(before.map((c) => c.cost.toFixed(6))).toEqual([1, 2, 3].map((n) => (n * CALL).toFixed(6)));
    expect(before[2]).toMatchObject({ chat: id, model: 'fake-model', used: 15, window: 200_000 });
    // Guard: no new kind of saved row.
    expect([...new Set(w.rows(id).map((r) => r.type))].filter((t) => !['session_created', 'settings', 'message', 'status', 'engine', 'turn_ended', 'note', 'watch', 'title'].includes(t))).toEqual([]);
  });

  it('a stream opened after call 2 gets call 2 after replay_done; the next message starts from 0', async () => {
    const w = await bootLoop([{ tools: [READ, { name: shellToolName(process.platform), input: { command: 'node -e "require(\'fs\').writeFileSync(\'a.txt\',\'A\')"' } }], text: 'one' }, { text: 'two' }]);
    read(w);
    const id = await w.session();
    await w.say(id, 'go');
    const q = await askedQuestion(w.store, id, 'tool', WAIT);
    const s = watch(w.srv);
    await until(() => s.calls().length === 1, WAIT);
    expect(s.blocks.findIndex((b) => b.event === 'call')).toBeGreaterThan(s.blocks.findIndex((b) => b.event === 'replay_done'));
    expect(s.calls()[0]!.cost).toBeCloseTo(2 * CALL, 9);
    await w.answer(id, q.id, 'y');
    await w.settled(id, 1, WAIT);

    const again = watch(w.srv);
    await again.replayed();
    await new Promise((r) => setTimeout(r, 50));
    expect(again.calls()).toEqual([]);
    await w.say(id, 'more');
    await w.settled(id, 2, WAIT);
    await until(() => again.calls().length >= 1, WAIT);
    expect(again.calls()).toHaveLength(1);
    expect(again.calls()[0]!.cost).toBeCloseTo(CALL, 9);
  });

  it('a stream with `only` gets no other chat figure', async () => {
    const w = await bootLoop([{ text: 'one' }]);
    const a = await w.session();
    const b = await w.session();
    const other = watch(w.srv, b);
    const mine = watch(w.srv, a);
    await other.replayed();
    await mine.replayed();
    await w.say(a, 'go');
    await mine.ended();
    expect(mine.calls()).toHaveLength(1);
    expect(other.calls()).toEqual([]);
  });
});

describe('GET /api/usage', () => {
  it('equals the turn_ended costs of a chat with a helper and a compress, holds no text, and the helper adds its cost live and not its size', async () => {
    const w = await bootLoop();
    // The helpers' replies come between the chat's two, so the queue is filled by hand.
    w.fake.push(
      { text: 'SECRET-ANSWER-ZERO '.repeat(4000) },
      { text: 'SECRET-ANSWER-ONE '.repeat(4000), usage: { input_tokens: 190_000 } },
      { text: 'SECRET-SUMMARY' },
      { toolCalls: [{ id: 'toolu_h', name: 'reins_helpers', args: JSON.stringify({ tasks: [{ name: 'look', prompt: 'Look around.' }, { name: 'more', prompt: 'Look again.' }] }) }] },
      { text: 'HELPER-WORDS', usage: { input_tokens: 1000 } },
      { text: 'HELPER-WORDS', usage: { input_tokens: 1000 } },
      { text: 'SECRET-ANSWER-TWO' },
    );
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    for (const [n, text] of ['SECRET-QUESTION zero', 'SECRET-QUESTION one'].entries()) {
      await w.say(id, text);
      await w.settled(id, n + 1, WAIT);
    }
    const s = watch(w.srv);
    await s.replayed();
    await w.say(id, 'SECRET-QUESTION two');
    await w.settled(id, 3, WAIT);
    await until(() => s.calls().length >= 5, WAIT);
    const r = await usage(w);
    expect(total(r, 'cost')).toBeCloseTo(costs(w, id), 9);
    expect(r.who.find((x) => x.who === 'helper')!.calls).toBe(2);
    expect(r.who.find((x) => x.who === 'chat')!.calls).toBe(5);   // the two first turns, the summary, and two calls of the last one
    const [summary, first, helper, , last] = s.calls();
    expect(summary!.used).toBeUndefined();   // a compress call has no size
    expect(helper!.cost).toBeGreaterThan(first!.cost);
    expect(helper!.used).toBe(first!.used);
    expect(last!.used).toBe(15);
    const text = JSON.stringify(r);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('HELPER-WORDS');
    expect(r.chats[0]).toMatchObject({ chat: id });
    expect(r.days[0]).toMatchObject({ model: 'fake-model', label: 'fake-model' });
    expect(r.filling).toBeUndefined();
    expect(r.unread).toBe(0);
  });

  it('refuses another range with plain words, and a failed read is 500 and never zeros', async () => {
    const store = openStore(':memory:');
    const w = await bootLoop([], { store });
    const bad = await w.api('GET', '/api/usage?days=8');
    expect([bad.status, bad.json]).toEqual([400, { error: 'Usage can be shown for 7, 30 or 90 days.' }]);
    store.usageSums = () => { throw new Error('disk gone'); };
    const r = await w.api('GET', '/api/usage?days=30');
    expect([r.status, r.json]).toEqual([500, { error: 'Reins could not read your usage.' }]);
  });

  it('a restart does not change the totals, and old files are read at start', async () => {
    const dir = tmpDir();
    const store = openStore(path.join(dir, 'reins.db'));
    const w = await bootLoop([{ tools: [READ], text: 'DONE' }], { dir, store });
    read(w);
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1, WAIT);
    const before = await usage(w);
    expect(total(before, 'calls')).toBe(2);
    await w.srv.close();

    fs.writeFileSync(path.join(dir, 'conversations', 'old-file-one.jsonl'), `${JSON.stringify({ t: 'usage', model: 'fake-model', input: 7, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.5 })}\n`);
    const again = await bootLoop([], { dir, store, provider: w.fake });
    await until(() => store.usageFile('old-file-one') !== undefined, WAIT);
    const after = await usage(again);
    expect(total(after, 'calls')).toBe(3);
    expect(total(after, 'cost')).toBeCloseTo(total(before, 'cost') + 0.5, 9);
  });
});

/** A catalog with one model that no mod lists, at $1000 per million tokens in and out. `asked`: the ages `refresh` was called with. */
const CAT_MODEL = { id: 'cat-model', label: 'Cat', context: 200_000, output: 8_000, price: { input: 1000, output: 1000 } };
function stubCatalog() {
  const asked: Array<number | undefined> = [];
  return { asked, catalog: { models: () => [CAT_MODEL], refresh: async (age?: number) => { asked.push(age); }, writtenAt: () => undefined, close: () => {} } };
}

describe('a model only the catalog knows', () => {
  it('has the chat limit held between the calls of a turn', async () => {
    const w = await bootLoop([{ tools: [READ], text: 'DONE' }], { catalog: stubCatalog().catalog, catalogKey: 'fakecat' });
    read(w);
    w.store.putSetting('chatCapUsd', 0.001);
    const id = await w.session({ model: 'cat-model' });
    await w.say(id, 'go');
    await w.settled(id, 1, WAIT);
    expect(w.fake.requests).toHaveLength(1);
    expect(w.rows(id, 'engine').filter((r) => (r.data as { event?: string }).event === 'usd-stop')).toHaveLength(1);
  });

  it('a model nobody lists asks for a new price list, at most hourly, and only for a provider with a catalog key', async () => {
    for (const [catalogKey, want] of [['fakecat', [3_600_000]], [undefined, []]] as const) {
      const stub = stubCatalog();
      const w = await bootLoop([{ text: 'one' }], { catalog: stub.catalog, ...(catalogKey ? { catalogKey } : {}) });
      const id = await w.session({ model: 'nobody-lists-this' });
      await w.say(id, 'go');
      await w.settled(id, 1, WAIT);
      expect(stub.asked.filter((a) => a !== undefined), String(catalogKey)).toEqual(want);
    }
  });
});

describe('reins run', () => {
  it('prices a model only the catalog knows', async () => {
    const f = await fakeHome();
    f.fake.push(...repliesOf({ text: 'Done.' }));
    const mod = path.join(f.dir, 'mods', FAKE_PROVIDER, 'mod.json');
    fs.writeFileSync(mod, JSON.stringify({ ...JSON.parse(fs.readFileSync(mod, 'utf8')), catalog: 'fakecat', cacheWritePerInput: 1.25 }));
    fs.writeFileSync(path.join(f.dir, 'models-dev-cache.json'), JSON.stringify({ fakecat: { models: { 'cat-model': { limit: { context: 200_000, output: 8_000 }, cost: { input: 1, output: 2 } } } } }));
    const wf = path.join(f.cwd, 'wf.reins.md');
    fs.writeFileSync(wf, ['---', 'reins: 1', 'name: counted', 'budget: { turns: 30, minutes: 30 }', 'always: []', '---', '', '## phase go', '> Say done.', ''].join('\n'));
    const out = new PassThrough();
    out.resume();
    await main(['run', wf, '--yes', '--model', 'cat-model'], { stdout: out, stderr: out, stdin: new PassThrough(), env: f.env, cwd: f.cwd });
    const store = openStore(path.join(f.dir, 'reins.db'));
    try {
      const { sums } = store.usageSums('2000-01-01', '2999-01-01');
      expect(sums.map((s) => [s.model, s.noCost])).toEqual([['cat-model', 0]]);
    } finally { store.close(); }
  });

  it('its calls are in the table with no chat', async () => {
    const f = await fakeHome();
    f.fake.push(...repliesOf({ text: 'Done.' }));
    const wf = path.join(f.cwd, 'wf.reins.md');
    fs.writeFileSync(wf, ['---', 'reins: 1', 'name: counted', 'budget: { turns: 30, minutes: 30 }', 'always: []', '---', '', '## phase go', '> Say done.', ''].join('\n'));
    const out = new PassThrough();
    out.resume();
    await main(['run', wf, '--yes'], { stdout: out, stderr: out, stdin: new PassThrough(), env: f.env, cwd: f.cwd });
    const store = openStore(path.join(f.dir, 'reins.db'));
    try {
      const { sums } = store.usageSums('2000-01-01', '2999-01-01');
      expect(sums.length).toBeGreaterThan(0);
      expect(sums.every((s) => s.who === 'step' && s.chat === null)).toBe(true);
    } finally { store.close(); }
  });
});

describe('which calls of a chat are which', () => {
  function setup(o: { title?: string; priced?: () => boolean } = {}) {
    const store = openStore(':memory:');
    const cwd = tmpDir();
    const got: ChatCall[] = [];
    const made: Array<Parameters<MakeEngine>[0]> = [];
    const opens: OpenOptions[] = [];
    const inTurn: Array<() => Promise<void>> = [];
    let n = 0;
    const makeEngine: MakeEngine = (e) => {
      const k = made.push(e) - 1;
      return {
        id: 'fake',
        probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
        open: async (opts) => {
          opens.push(opts);
          const s: EngineSession = {
            sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
            turn: async (text) => {
              if (k === 0) await inTurn.shift()?.();
              e.onCall?.({ id: `e${k}:${++n}`, at: n, provider: 'p', model: 'm', cost: 0.01, used: 5, window: 100 });
              return { text: String(text).startsWith('CLASSIFY') ? '{"flag":[]}' : 'ok', events: [], cost: 0.01 };
            },
          };
          return s;
        },
      };
    };
    const background = createBackground({ log: (sid, type, data) => { store.appendLog(sid, { type, data }); }, onEnd: () => {} });
    const deps: SessionDeps = {
      store, makeEngine, dir: tmpDir(), env: () => ({ ...process.env }), priced: o.priced ?? (() => true), background, onCall: (c) => got.push(c),
      agentTools: {
        repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
        stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
        templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
        skills: () => [], mcpLabels: () => [], blocks: () => [],
        loaded: (kind: string) => (kind === 'provider' ? [{ id: 'claude-sub', manifest: { small: 'haiku' } }] : []) as never,
        tools: () => [{ mod: 'x', spec: { name: 'asker', description: 'asks', parameters: { type: 'object', properties: {} } }, run: async (_i: unknown, ctx: { ask(o: { prompt: string }): Promise<{ text: string }> }) => (await ctx.ask({ prompt: 'q' })).text }] as never,
      },
    };
    store.putSetting('autoApprove', true);
    const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub', ...(o.title ? { title: o.title } : {}) }), true);
    const say = async (text: string, f: () => Promise<void> = async () => {}) => { inTurn.push(f); expect(s.message(text)).toEqual({ ok: true }); await s.idle(); await s.reviewDone(); };
    const helpers = async (input: unknown) => {
      await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' });
      await opens[0]!.onAgentTool!('reins_helpers', input);
    };
    const shape = (c: ChatCall) => ({ who: c.who, joins: c.joins, sized: c.used !== undefined || c.window !== undefined, chat: c.chat });
    return { s, store, got, say, helpers, shape, background, made };
  }

  it('a price that arrives after the engine opened opens it again', async () => {
    let priced = false;
    const w = setup({ priced: () => priced });
    await w.say('one');
    await w.say('two');
    expect(w.made).toHaveLength(1);
    priced = true;
    await w.say('three');
    expect(w.made).toHaveLength(2);
    await w.s.close();
  });

  it('chat, a side question, a helper in front and in the background, a review and a learning pass', async () => {
    const w = setup();
    const of = (who: ChatCall['who'], joins: boolean, sized = false) => ({ who, joins, sized, chat: 's1' });
    await w.say('set up');
    expect(w.got.map(w.shape)).toEqual([of('chat', true, true)]);

    w.got.length = 0;
    await w.s.runTool('asker', {}, new AbortController().signal);
    expect(w.got.map(w.shape)).toEqual([of('chat', true)]);

    w.got.length = 0;
    const two = [{ name: 'a', prompt: 'Look.' }, { name: 'b', prompt: 'Look again.' }];
    await w.say('go', () => w.helpers({ tasks: two }));
    expect(w.got.map(w.shape)).toEqual([of('helper', true), of('helper', true), of('chat', true, true)]);

    w.got.length = 0;
    await w.say('go', () => w.helpers({ tasks: two, background: true }));
    await vi.waitFor(() => expect(w.got.map(w.shape).filter((c) => c.who === 'helper')).toEqual([of('helper', false), of('helper', false)]));

    w.got.length = 0;
    w.store.putSetting('reviewEvery', 10);   // the calls written below make a review due
    await w.say('from now on use pnpm', async () => { for (let i = 0; i < 10; i++) w.store.appendLog('s1', { type: 'engine', data: { type: 'tool_call', tool: 'Read', input: {} } }); });
    await vi.waitFor(() => expect(w.got.map(w.shape)).toContainEqual(of('learn', false)));
    expect(w.got.map(w.shape)).toContainEqual(of('review', false));
    await w.s.close();
  });

  it('a chat made by a schedule is `scheduled`', async () => {
    const w = setup({ title: 'Scheduled: nightly' });
    await w.say('go');
    expect(w.got[0]).toMatchObject({ who: 'scheduled', joins: true, used: 5, window: 100 });
    await w.s.close();
  });
});

describe('the live figure', () => {
  const call = (more: Partial<ChatCall> = {}): ChatCall => ({ id: 'x', at: 1, provider: 'p', model: 'm', cost: 0.1, chat: 'c', who: 'chat', joins: true, ...more });
  const row = (seq: number, type: string, data: unknown) => ({ sessionId: 'c', seq, type, data, ts: 1 }) as never;
  const make = () => { const sent: LiveCall[] = []; const l = createLiveCalls((t) => t); l.subscribe((c) => sent.push(c)); return { l, sent }; };

  it('a side question adds its cost and leaves the size and the model alone', () => {
    const { l, sent } = make();
    l.call(call({ used: 50, window: 100 }));
    l.call(call({ model: 'small' }));
    expect(sent.at(-1)).toMatchObject({ model: 'm', cost: 0.2, used: 50, window: 100 });
  });
  it('a call with no price says so, and one that does not join adds nothing', () => {
    const { l, sent } = make();
    l.call(call({ joins: false, who: 'review' }));
    expect(sent).toEqual([]);
    l.call(call({ cost: undefined }));
    expect(sent.at(-1)).toMatchObject({ cost: 0, noCost: true });
  });
  it('turn_ended takes its cost off; with nothing left the figure is dropped and nothing is sent', () => {
    const { l, sent } = make();
    l.row(row(1, 'status', { status: 'running' }));
    l.call(call());
    l.row(row(2, 'turn_ended', { cost: 0.1 }));
    expect([sent.length, l.all()]).toEqual([1, []]);
  });
  it('another line of work keeps its share, never below 0; a review row changes nothing', () => {
    const { l, sent } = make();
    l.call(call());
    l.call(call());
    l.row(row(3, 'turn_ended', { by: 'review', cost: 5 }));
    expect(sent).toHaveLength(2);
    l.row(row(4, 'turn_ended', { cost: 0.05 }));
    expect(sent.at(-1)).toMatchObject({ seq: 4, cost: expect.closeTo(0.15, 9) });
    l.row(row(5, 'turn_ended', { cost: 9 }));
    expect(l.all()).toEqual([]);
  });
  it('turn_failed and idle remove it; a compaction row removes the size', () => {
    const { l } = make();
    l.call(call({ used: 50 }));
    l.row(row(2, 'engine', { type: 'compacted' }));
    expect(l.all()[0]!.used).toBeUndefined();
    l.row(row(3, 'turn_failed', {}));
    expect(l.all()).toEqual([]);
    l.call(call());
    l.row(row(4, 'status', { status: 'idle' }));
    expect(l.all()).toEqual([]);
  });
  it('knows a model that neither the mod nor the catalog lists', () => {
    const man = { models: [{ id: 'a' }] };
    expect([unknownModel(man, 'a', []), unknownModel(man, 'b', [{ id: 'b' }]), unknownModel(man, 'c', [])]).toEqual([false, false, true]);
  });
});
