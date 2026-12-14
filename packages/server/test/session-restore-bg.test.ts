// W27 T5b (spec 3.1, 3.2): on a plain chat message the restore point is taken in the background and gates the first tool batch (and a matching
// UserPromptSubmit hook), not the first model call; every other job still waits for it. A read-only job takes no after-point. A late recall asks for the standing tier again.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import type { PointFile, RestoreService, Snap } from '../src/safety-types.js';
import type { SessionMemory } from '../src/memory.js';
import type { Hook } from '../src/hooks.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-bg-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await wait(5);
  expect(f(), 'the condition was not met in time').toBe(true);
}

const FILE: PointFile = { path: 'a.txt', add: 1, del: 0, was: 'added' };
type Take = Snap | { why: string };

/** A restore service whose `take` waits for `release()` (the latch) and can answer a failure; `changed` reports one file. */
function rig(o: { tools?: string[]; latch?: boolean; take?: Take; memory?: SessionMemory; hook?: true } = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const dir = tmp();
  const st = {
    takes: [] as string[],
    order: [] as string[],
    turns: [] as string[],
    latched: o.latch ?? true,
    release: () => {},
  };
  const latch = new Promise<void>((r) => { st.release = () => { st.latched = false; r(); }; });
  if (!st.latched) st.release();
  const restore = {
    take: async (_c: string, name: string): Promise<Take> => {
      st.takes.push(name);
      await latch;
      return o.take ?? { commit: `c-${name}`, tree: `t-${name}`, files: 1, at: 1000 };
    },
    changed: async () => ({ files: [FILE] }),
    begin: () => () => ({ overlap: false }),
  } as unknown as RestoreService;
  const makeEngine: MakeEngine = ({ onLive }) => ({
    id: 'fake',
    probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
    open: async (opts: OpenOptions) => {
      let stopped: (() => void) | undefined;
      const s: EngineSession = {
        sessionId: 'e1', compact: async () => ({ text: '', events: [] }), events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
        interrupt: async () => { stopped?.(); },
        // Like the loop engine: the tool batch waits for the host's gate (raced with a Stop) before any tool runs.
        turn: async (t) => {
          st.turns.push(t);
          st.order.push(`turn:${t}`);
          const aborted = new Promise<'stop'>((r) => { stopped = () => r('stop'); });
          for (const tool of (st.turns.length === 1 ? o.tools : undefined) ?? []) {
            onLive({ type: 'tool_call', tool, input: {} });
            st.order.push(`gate:${tool}`);
            if (opts.beforeTools && (await Promise.race([Promise.resolve(opts.beforeTools()).then(() => 'go' as const), aborted])) === 'stop') return { text: '', events: [], cost: 0 };
            st.order.push(`ran:${tool}`);
          }
          return { text: 'ok', events: [], cost: 0 };
        },
      };
      return s;
    },
  });
  const hookFile = path.join(dir, 'hook-ran');
  const hookJs = path.join(dir, 'hook.js');
  fs.writeFileSync(hookJs, `require('fs').writeFileSync(${JSON.stringify(hookFile)}, 'x');`);
  const hook: Hook = { event: 'UserPromptSubmit', label: 'h', command: `"${process.execPath}" "${hookJs}"` };
  const deps: SessionDeps = {
    store, makeEngine, dir,
    ...(o.hook ? { hooks: () => [hook] } : {}),
    ...(o.memory ? { memory: o.memory } : {}),
    safety: { restore, check: () => undefined, pinsMoved: () => undefined, repin: () => {}, runCheck: async () => ({ command: '', exitCode: 0, passed: true, ms: 0, tail: '' }), afterJob: () => false, on: () => true },
  };
  store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  const s = openSession(deps, store.getSession('s1')!, true);
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type);
  return { s, st, rows, hookFile, store };
}

describe('the restore point of a plain message is taken in the background (3.1)', () => {
  it('the first model request goes out while the take is pending', async () => {
    const x = rig();
    expect(x.s.message('hi')).toEqual({ ok: true });
    await until(() => x.st.turns.length === 1);
    expect(x.st.latched).toBe(true);
    x.st.release();
    await x.s.idle();
  });

  it('a Write does not run before the take is done', async () => {
    const x = rig({ tools: ['Write'] });
    x.s.message('hi');
    await until(() => x.st.order.includes('gate:Write'));
    await wait(60);
    expect(x.st.order).toEqual(['turn:hi', 'gate:Write']);
    x.st.release();
    await x.s.idle();
    expect(x.st.order).toEqual(['turn:hi', 'gate:Write', 'ran:Write']);
  });

  it('a matching UserPromptSubmit hook runs only after the take', async () => {
    const x = rig({ hook: true });
    x.s.message('hi');
    await until(() => x.st.takes.length === 1);
    await wait(1500);   // longer than the engine open plus a hook process, so a hook that did not wait would have run
    expect(fs.existsSync(x.hookFile)).toBe(false);
    expect(x.st.turns).toEqual([]);
    x.st.release();
    await x.s.idle();
    expect(fs.existsSync(x.hookFile)).toBe(true);
    expect(x.st.turns).toHaveLength(1);
  });

  it('a Stop during the gate ends the turn without waiting for the take', async () => {
    const x = rig({ tools: ['Write'] });
    x.s.message('hi');
    await until(() => x.st.order.includes('gate:Write'));
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    await wait(60);
    expect(x.st.order).toEqual(['turn:hi', 'gate:Write']);
    x.st.release();
    await x.s.idle();
    expect(x.st.order).not.toContain('ran:Write');
  });

  it('a tagged run still waits for the take before its first step', async () => {
    const x = rig();
    x.s.message('go', [{ tag: 'read-only' }]);
    await until(() => x.st.takes.length === 1);
    await wait(100);
    expect(x.st.turns).toEqual([]);
    x.st.release();
    await x.s.idle();
    expect(x.st.turns.length).toBeGreaterThan(0);
  });
});

describe('the after-point (3.1 design 6)', () => {
  it('a question with no tool takes no point, a read-only one takes one, a Write job two', async () => {
    const x = rig({ latch: false });
    x.s.message('what is this');
    await x.s.idle();
    expect(x.st.takes).toHaveLength(0); // a reply that only talks: nothing to restore, so no git runs
    const y = rig({ latch: false, tools: ['Write'] });
    y.s.message('make a file');
    await y.s.idle();
    expect(y.st.takes).toHaveLength(2);
    const z = rig({ latch: false, tools: ['Read', 'Grep'] });
    z.s.message('look around');
    await z.s.idle();
    expect(z.st.takes).toHaveLength(1);
  });

  it('a failed take keeps its why row', async () => {
    const x = rig({ latch: false, tools: ['Write'], take: { why: 'git is missing' } });
    x.s.message('make a file');
    await x.s.idle();
    expect(x.rows('point').map((r) => r.data)).toMatchObject([{ why: 'git is missing' }]);
  });

  it('the point row ms is the take time', async () => {
    const x = rig({ tools: ['Write'] });
    x.s.message('make a file');
    await until(() => x.st.order.includes('gate:Write'));
    await wait(150);
    x.st.release();
    await x.s.idle();
    expect((x.rows('point')[0]!.data as { ms: number }).ms).toBeGreaterThanOrEqual(140);
  });
});

describe('a late recall asks for the standing tier again (3.2)', () => {
  it('the next turn is fresh after a turn whose recall was late', async () => {
    const fresh: boolean[] = [];
    const memory = {
      beforeTurn: async (o: { fresh: boolean; text: string; late?: () => void }) => { fresh.push(o.fresh); if (fresh.length === 1) o.late?.(); return o.text; },
      storeRun: () => {}, noteTool: () => {}, hostConfig: async () => undefined, callTool: async () => '', release: () => {},
    } as unknown as SessionMemory;
    const x = rig({ latch: false, memory });
    x.s.message('one');
    await x.s.idle();
    x.s.message('two');
    await x.s.idle();
    x.s.message('three');
    await x.s.idle();
    expect(fresh).toEqual([true, true, false]);
  });
});
