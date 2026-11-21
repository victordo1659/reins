// W15 T4: the early start (spec 5): warm opens the engine with no turn and no question, never for a fenced task or a closed chat; a close or a shutdown
// waits for an open in flight; one warm process is kept, and an unused one is dropped when another chat warms.
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { MakeEngine, SessionDeps } from '../src/session.js';
import { openSession } from '../src/session.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { cleanup, idleMachine, PROBE, request, rowsOf, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });

const FOLDER = { hash: 'h1', key: 'k1', detail: 'the folder holds settings the provider runs', prompt: 'Trust this folder? [y / n]', refused: 'The folder is not trusted.', stopped: 'Stopped.' };
const CONSENT = { prompt: 'Send to the provider? [y / n]', detail: 'the address', refused: 'No consent.', stopped: 'Stopped before consent.', grant: () => true };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await cleanup();
});

/** One session on the test engine; `gate` holds the engine's open, `throws` makes it fail. */
function setup(o: { consent?: boolean; folder?: boolean; fenced?: boolean; move?: string } = {}) {
  const store = openStore(':memory:');
  closers.push(() => { try { store.close(); } catch { /* closed */ } });
  const t = testEngine([{}, {}]);
  const hold = { gate: undefined as Promise<void> | undefined, throws: undefined as string | undefined, opens: 0 };
  const moves = { n: 0 };
  const makeEngine: MakeEngine = (e) => {
    const inner = t.makeEngine(e);
    return { ...inner, open: async (opts) => { hold.opens++; await hold.gate; if (hold.throws) throw new Error(hold.throws); return inner.open(opts); } };
  };
  const deps: SessionDeps = {
    store, dir: tmpDir(), makeEngine,
    ...(o.folder ? { folderTrust: () => FOLDER } : {}),
    ...(o.consent ? { consent: () => CONSENT } : {}),
    ...(o.fenced ? { parallel: { fenced: () => true, capWords: () => undefined, approve: () => undefined } } : {}),
    memoryFiles: { block: () => ({ skipped: [] }), move: async () => { moves.n++; return o.move; }, apply: async () => ({ answer: '', changes: [] }) },
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd: tmpDir(), engine: 'claude-code' }), true);
  const rows = (type?: string) => store.readLog('s1').filter((r) => !type || r.type === type);
  const alive = () => t.opens.length - t.closes;
  return { s, t, hold, moves, rows, alive };
}

describe('warm on a session', () => {
  it('opens the engine with no turn; the move note comes at warm and the first message adds none and opens nothing new', async () => {
    const x = setup({ move: 'Moved 1 preference of this project into .reins/MEMORY.md.' });
    expect(x.s.warm()).toEqual({ ok: true });
    await until(() => x.t.opens.length === 1);
    expect(x.t.turns).toEqual([]);
    expect(x.rows().map((r) => r.type).filter((ty) => ty !== 'note' && ty !== 'session_created')).toEqual([]);   // no turn row, no cost row, no question
    expect(x.rows('note')).toHaveLength(1);
    x.s.message('hi');
    await x.s.idle();
    expect(x.t.opens).toHaveLength(1);
    expect(x.t.turns).toEqual(['hi']);
    expect(x.rows('note')).toHaveLength(1);
    expect(x.moves.n).toBe(1);
  });

  it('a second warm opens nothing new', async () => {
    const x = setup();
    x.s.warm();
    await until(() => x.t.opens.length === 1);
    x.s.warm();
    await wait(30);
    expect(x.hold.opens).toBe(1);
  });

  it('a chat with no consent yet gets no engine and no question', async () => {
    const x = setup({ consent: true });
    expect(x.s.warm()).toEqual({ ok: true });
    await wait(50);
    expect(x.hold.opens).toBe(0);
    expect(x.rows('question')).toEqual([]);
  });

  it('an untrusted folder gets no engine and no question', async () => {
    const x = setup({ folder: true });
    expect(x.s.warm()).toEqual({ ok: true });
    await wait(50);
    expect(x.hold.opens).toBe(0);
    expect(x.rows('question')).toEqual([]);
  });

  it('a fenced task opens nothing', async () => {
    const x = setup({ fenced: true });
    x.s.warm();
    await wait(50);
    expect(x.hold.opens).toBe(0);
  });

  it('a closed chat opens nothing', async () => {
    const x = setup();
    await x.s.close();
    x.s.warm();
    await wait(50);
    expect(x.hold.opens).toBe(0);
  });

  it('an open that throws on warm logs no row and leaves no engine; the message opens again and shows the error', async () => {
    const x = setup();
    x.hold.throws = 'boom';
    expect(x.s.warm()).toEqual({ ok: true });
    await until(() => x.hold.opens === 1);
    await wait(30);
    expect(JSON.stringify(x.rows())).not.toContain('boom');
    expect(x.t.opens).toHaveLength(0);
    x.s.message('hi');
    await x.s.idle();
    expect(x.hold.opens).toBe(2);
    expect(JSON.stringify(x.rows())).toContain('boom');
  });

  it('a close while the warm open is in flight leaves no open process', async () => {
    const x = setup();
    let release = () => {};
    x.hold.gate = new Promise<void>((r) => { release = r; });
    x.s.warm();
    await until(() => x.hold.opens === 1);
    const closing = x.s.close();
    await wait(30);
    release();
    await closing;
    await wait(30);
    expect(x.t.opens).toHaveLength(1);
    expect(x.alive()).toBe(0);
  });

  it('a close while the warm open is in flight and then fails returns, and leaves no process', async () => {
    const x = setup();
    let release = () => {};
    x.hold.gate = new Promise<void>((r) => { release = r; });
    x.hold.throws = 'boom';
    x.s.warm();
    await until(() => x.hold.opens === 1);
    const closing = x.s.close();
    await wait(30);
    release();
    await expect(closing).resolves.toBeUndefined();
    expect(x.alive()).toBe(0);
  });

  it('a server shutdown while the warm open is in flight leaves no open process', async () => {
    const x = setup();
    let release = () => {};
    x.hold.gate = new Promise<void>((r) => { release = r; });
    x.s.warm();
    await until(() => x.hold.opens === 1);
    const stopping = x.s.shutdown();
    await wait(30);
    release();
    await stopping;
    await wait(30);
    expect(x.t.opens).toHaveLength(1);
    expect(x.alive()).toBe(0);
  });

  it('a close while a message-driven open waits on consent returns and leaves no process', async () => {
    const x = setup({ consent: true });
    x.s.message('hi');
    await until(() => x.rows('question').length === 1);
    await x.s.close();
    await wait(30);
    expect(x.alive()).toBe(0);
    expect(x.hold.opens).toBe(0);
  });
});

describe('the one warm process', () => {
  async function world() {
    const dir = tmpDir();
    const store = openStore(':memory:');
    closers.push(() => { try { store.close(); } catch { /* closed */ } });
    const t = testEngine([{}, {}, {}]);
    const srv = await startServer({ store, dir, probe: async () => PROBE, machine: idleMachine, makeEngine: t.makeEngine });
    closers.push(() => srv.close());
    const api = (url: string, body: unknown = {}) => request(srv, 'POST', url, { body });
    const chat = async () => (await api('/api/sessions', { cwd: tmpDir(), engine: 'claude-code' })).json.id as string;
    const warm = async (id: string) => expect((await api(`/api/sessions/${id}/warm`)).status).toBe(200);
    const say = async (id: string, text: string) => {
      const n = rowsOf(store, id, 'turn_ended').length;
      await api(`/api/sessions/${id}/message`, { text });
      await until(() => rowsOf(store, id, 'turn_ended').length > n && rowsOf(store, id).at(-1)?.type === 'status', 15_000);
    };
    return { t, chat, warm, say };
  }

  it('POST /warm opens the engine, sends no turn, and the first message uses it', async () => {
    const w = await world();
    const a = await w.chat();
    await w.warm(a);
    await until(() => w.t.opens.length === 1);
    expect(w.t.turns).toEqual([]);
    await w.say(a, 'hi');
    expect(w.t.opens).toHaveLength(1);
  });

  it('warm chat A, then warm chat B: A\'s engine is closed', async () => {
    const w = await world();
    const a = await w.chat();
    const b = await w.chat();
    await w.warm(a);
    await until(() => w.t.opens.length === 1);
    await w.warm(b);
    await until(() => w.t.opens.length === 2 && w.t.closes === 1);
    expect(w.t.closedIds).toEqual(['test-1']);
  });

  it('send in A, then warm B: A\'s engine is kept', async () => {
    const w = await world();
    const a = await w.chat();
    const b = await w.chat();
    await w.warm(a);
    await w.say(a, 'hi');
    await w.warm(b);
    await until(() => w.t.opens.length === 2);
    await wait(30);
    expect(w.t.closes).toBe(0);
  });
});
