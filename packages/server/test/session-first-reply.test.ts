// W49 T2: a plain "yo" does not wait on memory (no recall before a message by default), a model change on a new chat writes no note and warms the engine,
// and REINS_TRACE writes one stderr line per phase.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { createMemory, memoryHost } from '../src/memory.js';
import { openStore } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { fakeMemory } from './memory-fake.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-first-'))); tmps.push(d); return d; };
afterEach(() => { vi.restoreAllMocks(); delete process.env.REINS_TRACE; for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

const NOTE = { id: 'n_9', kind: 'alpha', title: 'Earlier note', text: 'It was decided.', own: true };

function setup(script: TestTurn[] = [], o: { turnTokens?: number } = {}) {
  const store = openStore(':memory:');
  if (o.turnTokens !== undefined) store.putSetting('memory.turnTokens', o.turnTokens);
  const t = testEngine(script);
  const fake = fakeMemory({ items: [NOTE] });
  const cwd = tmp();
  const dir = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const makeEngine: MakeEngine = (e) => { made.push(e); return t.makeEngine(e); };
  const memory = createMemory({ store, found: { id: 'fake-memory', factory: fake.factory }, host: memoryHost({ home: dir, helperEnv: () => ({}) }), openCwds: () => [cwd] });
  const deps: SessionDeps = { store, makeEngine, dir, memory };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  const s = openSession(deps, row, true);
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type);
  const recalls = () => fake.calls.filter((c) => c.fn === 'recall').length;
  return { store, t, s, fake, made, rows, recalls };
}

describe('"yo" with the default memory settings', () => {
  it('calls no recall and asks no query, but a new chat still gets its standing notes', async () => {
    const x = setup([{}]);
    x.s.message('yo');
    await x.s.idle();
    expect(x.recalls()).toBe(0);
    expect(x.rows('memory').every((r) => !(r.data as { query?: string }).query)).toBe(true);   // the standing tier's row, no query
    expect(x.fake.calls.some((c) => c.fn === 'pack')).toBe(true);
    expect(x.t.turns[0]).toContain('Standing:');
    expect(x.t.turns[0]).not.toContain('Recalled:');
  });

  it('the standing tier is sent once: a second message goes with nothing in front of it', async () => {
    const x = setup([{}, {}]);
    x.s.message('yo');
    await x.s.idle();
    x.s.message('fix the login test');
    await x.s.idle();
    expect(x.t.turns[1]).toBe('fix the login test');
    expect(x.recalls()).toBe(0);
  });

  it('with memory.turnTokens above 0 the recall still runs before the message', async () => {
    const x = setup([{}], { turnTokens: 2000 });
    x.s.message('why does the login test fail');
    await x.s.idle();
    expect(x.recalls()).toBe(1);
    expect(x.t.turns[0]).toContain('Recalled:');
    expect(x.rows('memory').length).toBe(1);
  });

  it('a slow memory does not hold the message: with the default, the request is sent while recall would have hung', async () => {
    const x = setup([{}]);
    x.fake.hang.add('recall');
    x.s.message('yo');
    await x.s.idle();
    expect(x.t.turns.length).toBe(1);
  });
});

describe('a model change before the first message', () => {
  it('logs the settings row and no note, then warms the engine with no message sent', async () => {
    const x = setup([{}]);
    expect(x.s.settings({ model: 'model-b', label: 'B' })).toEqual({ ok: true });
    expect(x.rows('settings').some((r) => (r.data as { model?: string }).model === 'model-b')).toBe(true);
    expect(x.rows('note')).toEqual([]);
    await until(() => x.made.length > 0);
  });

  it('after a message the same change says its note', async () => {
    const x = setup([{}]);
    x.s.message('hello');
    await x.s.idle();
    x.s.settings({ model: 'model-b', estimate: 0.01, label: 'B' });
    x.s.answer((x.rows('question')[0]!.data as { id: string }).id, 'switch');   // the chat has talked: a switch asks first
    await until(() => x.rows('note').some((r) => /Model set to B/.test((r.data as { text: string }).text)));
  });
});

describe('REINS_TRACE', () => {
  it('writes the phases in order, with the time since the message, and nothing without it', async () => {
    const lines: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { lines.push(String(c)); return true; }) as never);
    const off = setup([{}]);
    off.s.message('yo');
    await off.s.idle();
    expect(lines.filter((l) => l.startsWith('trace '))).toEqual([]);
    process.env.REINS_TRACE = '1';
    const x = setup([{}]);
    x.s.message('yo');
    await x.s.idle();
    const phases = lines.filter((l) => l.startsWith('trace ')).map((l) => /^trace (.+) \+\d+ms$/.exec(l.trim())?.[1]);
    expect(phases.slice(0, 5)).toEqual(['message', 'skills wait', 'skills ready', 'engine open', 'memory']);
    expect(phases).toContain('prep');
    expect(phases.indexOf('prep')).toBeGreaterThan(phases.indexOf('memory'));
  });
});
