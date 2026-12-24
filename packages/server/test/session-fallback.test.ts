// W34 F1: the session with the real fallback.ts (fake engines, fake clock): claude-sub falls to chatgpt-sub and goes back.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, TurnResult } from '@reins/core';
import { createFallback } from '../src/fallback.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fb2-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const limit = () => Object.assign(new Error('Plan usage limit is reached.'), { cls: 'limit', why: 'limit' });
type Step = () => TurnResult | Error;

function world() {
  const store = openStore(':memory:');
  store.putSetting('fallback.models', ['chatgpt-sub:gpt-x']);
  const clock = { t: 5_000_000, now: () => clock.t };
  const fallback = createFallback({ now: clock.now });
  const calls: string[] = [];   // `provider|text`
  const steps: Record<string, Step[]> = { 'claude-sub': [], 'chatgpt-sub': [] };
  const compacts: Step[] = [];
  const makeEngine: MakeEngine = (o) => ({
    id: o.provider,
    probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
    open: async () => {
      const s: EngineSession = {
        sessionId: `e-${o.provider}`, compact: async () => { const r = compacts.shift()?.(); if (r instanceof Error) throw r; return r ?? { text: '', events: [] }; }, interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        turn: async (t) => {
          calls.push(`${o.provider}|${String(t)}`);
          const r = (steps[o.provider]!.shift() ?? (() => ({ text: 'ok', events: [] })))();
          if (r instanceof Error) throw r;
          return r;
        },
      };
      return s;
    },
  });
  const deps: SessionDeps = { store, makeEngine, dir: tmp(), env: () => ({ ...process.env }), priced: () => true, fallback, providers: { installed: () => true, facts: () => undefined } };
  const chat = (sid: string) => {
    const row = store.createSession({ id: sid, cwd: tmp(), engine: 'claude-sub', model: 'opus' });
    const s = openSession(deps, row, true);
    return {
      send: async (text = 'go') => { expect(s.message(text)).toEqual({ ok: true }); await s.idle(); },
      rows: (type: string) => store.readLog(sid).filter((r) => r.type === type).map((r) => r.data as Record<string, unknown>),
      row: () => store.getSession(sid)!,
    };
  };
  return { chat, calls, steps, compacts, clock, store };
}

describe('fallback in the session', () => {
  it('claude-sub hits a limit and the chat goes on with chatgpt-sub, with one note', async () => {
    const w = world();
    w.steps['claude-sub']!.push(limit);
    const c = w.chat('s1');
    await c.send('hello');
    expect(w.calls).toEqual(['claude-sub|hello', 'chatgpt-sub|hello']);
    expect(c.row().engine).toBe('chatgpt-sub');
    const notes = c.rows('note').filter((n) => String(n.text).includes('This chat goes on'));
    expect(notes.map((n) => n.text)).toEqual(['opus (claude-sub) hit its usage limit. This chat goes on with gpt-x on chatgpt-sub.']);
    expect(c.rows('turn_failed')).toHaveLength(0);
  });

  it('a failed call that spent: its cost is logged once, no "session ended" note, no empty unknown row (P2)', async () => {
    const w = world();
    w.steps['claude-sub']!.push(() => Object.assign(limit(), { partial: true, paid: { cost: 0.01, unknownCost: true } }));
    w.steps['chatgpt-sub']!.push(() => ({ text: 'done', cost: 0.02, events: [] }));
    const c = w.chat('s1');
    await c.send('hello');
    expect(w.calls).toEqual(['claude-sub|hello', 'chatgpt-sub|[Reins, not from the user] The model changed because the last one hit a limit. Carry on from where you stopped.']);
    expect(c.rows('turn_ended').map((r) => [r.text, r.cost])).toEqual([['', 0.01], ['done', 0.02]]);
    expect(c.rows('note').filter((n) => /session ended/.test(String(n.text)))).toHaveLength(0);
    w.steps['claude-sub']!.push(() => Object.assign(limit(), { paid: { unknownCost: true } }));
    w.clock.t += 600_000;
    await c.send('again');
    expect(c.rows('turn_ended').filter((r) => r.text === '' && r.cost === undefined)).toHaveLength(0);
  });

  it('a limit met while compressing before the reply: the message still goes to the fallback, and its cost is kept', async () => {
    const w = world();
    const c = w.chat('s1');
    await c.send('one');
    w.store.appendLog('s1', { type: 'engine', data: { type: 'usage', used: 95_000, window: 100_000, model: 'opus' } });
    w.compacts.push(() => Object.assign(limit(), { paid: { cost: 0.03 } }));
    await c.send('two');
    expect(w.compacts).toHaveLength(0);
    expect(w.calls).toEqual(['claude-sub|one', 'chatgpt-sub|two']);
    expect(c.rows('turn_failed')).toHaveLength(0);
    expect(c.rows('turn_ended').filter((r) => r.cost === 0.03)).toHaveLength(1);
  });

  it('the primary fails again after going back: the cooldown is longer and the chat falls again', async () => {
    const w = world();
    w.steps['claude-sub']!.push(limit, limit);
    const c = w.chat('s1');
    await c.send('one');
    w.clock.t += 60_000;   // level 1 is 60 s
    await c.send('two');   // back on the primary, which fails again: level 2
    expect(w.calls).toEqual(['claude-sub|one', 'chatgpt-sub|one', 'claude-sub|two', 'chatgpt-sub|two']);
    expect(c.row().engine).toBe('chatgpt-sub');
    w.clock.t += 60_000;   // 60 s is not enough now
    await c.send('three');
    expect(w.calls.at(-1)).toBe('chatgpt-sub|three');
    w.clock.t += 60_000;   // 120 s in all
    await c.send('four');
    expect(w.calls.at(-1)).toBe('claude-sub|four');
  });

  it('every entry failing is one turn_failed that names the fallbacks tried', async () => {
    const w = world();
    w.steps['claude-sub']!.push(limit);
    w.steps['chatgpt-sub']!.push(limit);
    const c = w.chat('s1');
    await c.send();
    const failed = c.rows('turn_failed');
    expect(failed).toHaveLength(1);
    expect(String(failed[0]!.error)).toContain('Fallbacks tried');
  });

  it('a second chat on the cooling model switches before it sends', async () => {
    const w = world();
    w.steps['claude-sub']!.push(limit);
    await w.chat('s1').send('first');
    const before = w.calls.filter((x) => x.startsWith('claude-sub')).length;
    const b = w.chat('s2');
    await b.send('second');
    expect(w.calls.filter((x) => x.startsWith('claude-sub')).length).toBe(before);
    expect(w.calls.at(-1)).toBe('chatgpt-sub|second');
    expect(b.row().engine).toBe('chatgpt-sub');
  });
});
