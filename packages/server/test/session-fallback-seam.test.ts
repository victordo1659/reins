// W34 K0b1: the session's fallback seam (spec D2). The fallback is injected: it picks a fixed model and says `due` on demand.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions, TurnResult } from '@reins/core';
import type { Fallback } from '../src/fallback.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fb-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const limit = (extra: object = {}) => Object.assign(new Error('Plan usage limit is reached.'), { cls: 'limit', why: 'limit', ...extra });
const CONTINUE = '[Reins, not from the user] The model changed because the last one hit a limit. Carry on from where you stopped.';
type Step = (text: string) => TurnResult | Error;

function setup(steps: Step[], o: { models?: string[]; due?: () => boolean; cooling?: boolean; effort?: string; store?: ReturnType<typeof openStore> } = {}) {
  const store = o.store ?? openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  if (!o.store) store.putSetting('fallback.models', o.models ?? ['fb']);
  const calls: Array<{ text: string; model: string | null; oneTry: boolean; media: number }> = [];
  const picks: string[] = [];
  const opens: Array<OpenOptions & { oneTry?: () => boolean }> = [];
  const makeEngine: MakeEngine = (mk) => ({
    id: 'fake',
    probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
    open: async (opts) => {
      opens.push(opts);
      const mine = opens.length - 1;
      const s: EngineSession = {
        sessionId: `e${mine}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        turn: async (t, media) => {
          const text = String(t);
          if (text === 'live') mk.onLive?.({ type: 'text', text: 'hi' });   // the first thing the model said
          calls.push({ text, model: store.getSession('s1')!.model ?? null, oneTry: opens[mine]!.oneTry?.() ?? false, media: media?.length ?? 0 });
          const r = (steps.shift() ?? (() => ({ text: 'ok', events: [] })))(text);
          if (r instanceof Error) throw r;
          return r;
        },
      };
      return s;
    },
  });
  const fallback: Fallback = {
    pick: (cur, why, _reset, fromPrimary) => { picks.push(`${cur.model}|${why}|${fromPrimary}`); return { provider: 'claude-sub', model: 'fb', words: 'FALLBACK WORDS' }; },
    due: o.due ?? (() => false),
    cooling: () => o.cooling ?? false,
    backWords: () => 'BACK WORDS',
  };
  const deps: SessionDeps = { store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true, fallback };
  const row = store.getSession('s1') ?? store.createSession({ id: 's1', cwd, engine: 'claude-sub', model: 'main' });
  if (o.effort) store.updateSession('s1', { effort: o.effort });
  const s = openSession(deps, row, true);
  const send = async (text = 'go') => { expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as Record<string, unknown>);
  return { s, store, calls, picks, opens, send, rows, deps, cwd };
}

describe('the fallback seam in the session', () => {
  it('a limit moves the chat once, with the words, and no undo of the switch', async () => {
    const w = setup([() => limit()]);
    await w.send();
    expect(w.calls.map((c) => [c.text, c.model])).toEqual([['go', 'main'], ['go', 'fb']]);
    expect(w.store.getSession('s1')!.model).toBe('fb');
    expect(w.rows('note').some((n) => n.text === 'FALLBACK WORDS')).toBe(true);
    expect(w.rows('settings').some((r) => (r.fellFrom as { model?: string } | undefined)?.model === 'main')).toBe(true);
    expect(w.rows('note').some((n) => String(n.text).includes('did not answer'))).toBe(false);
    expect(w.rows('turn_failed')).toHaveLength(0);
    expect(w.picks).toEqual(['main|limit|true']);
  });

  it('a call that had finished work goes on with the continue text, not the user text', async () => {
    const w = setup([() => limit({ partial: true })]);
    await w.send('build it');
    expect(w.calls.map((c) => c.text)).toEqual(['build it', CONTINUE]);
  });

  it('the spend of the failed call is logged once', async () => {
    const w = setup([() => limit({ paid: { cost: 0.5 } }), () => ({ text: 'ok', events: [], cost: 0.01 })]);
    await w.send();
    expect(w.rows('turn_ended').map((r) => r.cost)).toEqual([0.5, 0.01]);
  });

  it('an empty fallback list keeps today: the turn fails with the error words', async () => {
    const w = setup([() => limit()], { models: [] });
    await w.send();
    expect(w.calls).toHaveLength(1);
    expect(w.picks).toEqual([]);
    expect(w.rows('turn_failed')[0]!.error).toContain('usage limit');
  });

  it('when every entry fails the first error is thrown with what was tried', async () => {
    const w = setup([() => limit(), () => limit()]);
    w.deps.fallback!.pick = (cur) => (cur.model === 'main' ? { provider: 'claude-sub', model: 'fb', words: 'W' } : undefined);
    await w.send();
    const why = String(w.rows('turn_failed')[0]!.error);
    expect(why).toContain('usage limit');
    expect(why).toContain('Fallbacks tried: main (claude-sub) (limit), fb (claude-sub) (limit).');
  });

  it('switches back before the next turn when due, restores the level, and gives the reply one try', async () => {
    let due = false;
    const w = setup([() => limit()], { due: () => due, effort: 'high' });
    await w.send();
    w.store.updateSession('s1', { effort: null });   // the level the switch to a provider without it would lose
    due = true;
    await w.send('again');
    expect(w.store.getSession('s1')!.model).toBe('main');
    expect(w.store.getSession('s1')!.effort).toBe('high');
    expect(w.rows('note').some((n) => n.text === 'BACK WORDS')).toBe(true);
    const last = w.calls.at(-1)!;
    expect([last.text, last.model, last.oneTry]).toEqual(['again', 'main', true]);
    due = false;
    await w.send('third');
    expect(w.calls.at(-1)!.oneTry).toBe(false);
  });

  it('the one try ends with the first thing the model says', async () => {
    let due = false;
    const w = setup([() => limit()], { due: () => due });
    await w.send();
    due = true;
    await w.send('live');
    expect(w.calls.at(-1)).toMatchObject({ text: 'live', model: 'main', oneTry: false });
  });

  it('the one try does not go with the chat to the fallback model', async () => {
    let due = false;
    const w = setup([() => limit(), () => ({ text: 'ok', events: [] }), () => limit()], { due: () => due });
    await w.send();
    due = true;
    await w.send('again');   // back on main, which fails again
    expect(w.calls.slice(-2).map((c) => [c.model, c.oneTry])).toEqual([['main', true], ['fb', false]]);
  });

  it('a fallback after a call that finished nothing sends the images again', async () => {
    const w = setup([() => limit()]);
    const img = { kind: 'image' as const, mime: 'image/png', name: 'a.png', size: 1, sha: 'a'.repeat(64), tokens: 1 };
    expect(w.s.message('look', [], undefined, [], [img])).toEqual({ ok: true });
    await w.s.idle();
    expect(w.calls.map((c) => [c.text, c.model, c.media])).toEqual([['look', 'main', 1], ['look', 'fb', 1]]);
  });

  it('a new session object on the same store reads fellFrom and switches back', async () => {
    const first = setup([() => limit()]);
    await first.send();
    expect(first.store.getSession('s1')!.model).toBe('fb');
    const again = setup([], { store: first.store, due: () => true });
    await again.send('after restart');
    expect(again.store.getSession('s1')!.model).toBe('main');
    expect(again.calls[0]).toMatchObject({ text: 'after restart', model: 'main', oneTry: true });
  });

  it('a chat on a cooling model switches before it sends', async () => {
    const w = setup([], { cooling: true });
    await w.send();
    expect(w.calls.map((c) => c.model)).toEqual(['fb']);
    expect(w.picks).toEqual(['main|limit|true']);
  });
});
