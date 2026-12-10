// W33 K1b: a tool's `preview` puts its image and words on the tool question; a slow or throwing one is skipped; auto-approve asks nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Media } from '@reins/core';
import type { RegisteredTool } from '../src/mods/types.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';

const tmps: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-k1b-'))); tmps.push(d); return d; };

const MEDIA: Media = { sha: 'a'.repeat(64), name: 'shot.jpg', mime: 'image/jpeg', kind: 'image', size: 10 } as Media;

function setup(preview: RegisteredTool['preview'], o: { auto?: boolean } = {}) {
  const store = openStore(':memory:');
  const state = { turning: false, release: () => {} };
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async () => ({
        sessionId: 'e1', compact: async () => ({ text: '', events: [] }), events: { async *[Symbol.asyncIterator]() {} }, close: async () => {}, interrupt: async () => { state.release(); },
        // the turn stays open until the test ends it: a tool question of a closed turn is denied
        turn: async () => { state.turning = true; await new Promise<void>((r) => { state.release = r; }); return { text: 'ok', events: [], cost: 0 }; },
      } as any),
    };
  };
  const tool: RegisteredTool = { mod: 'toy', spec: { name: 't_prev', description: 'd', schema: { type: 'object' } }, run: async () => 'done', ...(preview ? { preview } : {}) };
  const deps = {
    store, makeEngine, dir: tmp(),
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [], tools: () => [tool], loaded: () => [],
    } as unknown as SessionDeps['agentTools'],
  } as SessionDeps;
  if (o.auto) store.putSetting('autoApprove', true);
  const row = store.createSession({ id: 's1', cwd: tmp(), engine: 'claude-sub' });
  const s = openSession(deps, row, true);
  const questions = () => store.readLog('s1').filter((r) => r.type === 'question').map((r) => r.data as any);
  /** The engine asks for the tool inside an open turn. */
  const ask = async (before?: () => void) => {
    expect(s.message('go')).toEqual({ ok: true });
    await until(() => state.turning);
    before?.();
    return made[0]!.onApprove({ tool: 't_prev', input: { a: 1 }, agent: 't_prev' });
  };
  const end = async () => { state.release(); await s.idle(); };
  return { s, store, questions, ask, end, answer: (y: string) => s.answer(questions()[0].id, y) };
}

describe('ToolDef.preview', () => {
  it('puts the media and the words on the tool question', async () => {
    const x = setup(async () => ({ media: [MEDIA], text: 'Shows the page.' }));
    const d = x.ask();
    await until(() => x.questions().length > 0);
    expect(x.questions()[0].media).toEqual([MEDIA]);
    expect(x.questions()[0].plain).toContain('Shows the page.');
    x.answer('y');
    expect(await d).toEqual({ behavior: 'allow' });
    await x.end();
  });

  it('skips a preview that throws; the card still asks', async () => {
    const x = setup(async () => { throw new Error('boom'); });
    const d = x.ask();
    await until(() => x.questions().length > 0);
    expect(x.questions()[0]).not.toHaveProperty('media');
    x.answer('y');
    expect(await d).toEqual({ behavior: 'allow' });
    await x.end();
  });

  it('skips a preview that hangs after 5 s; the card still asks', async () => {
    let signal: AbortSignal | undefined;
    const x = setup(async (_i, ctx) => { signal = ctx.signal; return new Promise(() => {}); });
    const d = x.ask(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));   // after the turn is open: the helpers poll with real timers
    await until(() => signal !== undefined);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(x.questions()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await until(() => x.questions().length === 1);
    expect(x.questions()[0]).not.toHaveProperty('media');
    expect(signal!.aborted).toBe(true);
    x.answer('y');
    expect(await d).toEqual({ behavior: 'allow' });
    await x.end();
  });

  it('auto-approve asks nothing and calls no preview', async () => {
    const preview = vi.fn(async () => ({ media: [MEDIA] }));
    const x = setup(preview, { auto: true });
    expect(await x.ask()).toEqual({ behavior: 'allow' });
    expect(preview).not.toHaveBeenCalled();
    expect(x.questions()).toHaveLength(0);
    await x.end();
  });
});
