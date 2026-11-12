// W6 C1: a session tells the automatic lanes when a job ends (spec 9.7); nothing awaits the answer.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import type { AutoIdle } from '../src/growth-types.js';
import { testEngine } from './test-engine.js';

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-auto-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

function rig(o: { fenced?: boolean; idle?: (a: AutoIdle) => void } = {}) {
  const store = openStore(':memory:');
  const t = testEngine([{}, {}]);
  const calls: AutoIdle[] = [];
  const deps: SessionDeps = {
    store, makeEngine: t.makeEngine, folderTrust: t.folderTrust, dir: tmp(),
    parallel: { fenced: () => o.fenced ?? false, capWords: () => undefined },
    auto: { idle: (a) => { calls.push(a); o.idle?.(a); } },
  };
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  const s = openSession(deps, row, true);
  return { store, t, s, calls, cwd };
}

describe('SessionDeps.auto (9.7)', () => {
  it('idle is called once per job end with the provider and fenced', async () => {
    const x = rig();
    x.s.message('one');
    await x.s.idle();
    expect(x.calls).toHaveLength(1);
    expect(x.calls[0]).toMatchObject({ sessionId: 's1', cwd: x.cwd, provider: 'claude-code', fenced: false });
    expect(typeof x.calls[0]!.log).toBe('function');
    x.s.message('two');
    await x.s.idle();
    expect(x.calls).toHaveLength(2);
  });

  it('a fenced session passes fenced true', async () => {
    const x = rig({ fenced: true });
    x.s.message('go');
    await x.s.idle();
    expect(x.calls).toHaveLength(1);
    expect(x.calls[0]!.fenced).toBe(true);
  });

  it('a throwing idle does not break the session', async () => {
    const x = rig({ idle: () => { throw new Error('boom'); } });
    x.s.message('one');
    await x.s.idle();
    expect(x.calls).toHaveLength(1);
    x.s.message('two');
    await x.s.idle();
    expect(x.calls).toHaveLength(2);
    expect(x.store.readLog('s1').filter((r) => r.type === 'note' && /Internal error/.test(String((r.data as { text?: string }).text)))).toHaveLength(0);
  });

  it('a new message is taken while a pass runs', async () => {
    const x = rig({ idle: () => { void new Promise<void>(() => {}); } });
    x.s.message('one');
    await until(() => x.calls.length === 1);
    await x.s.idle();
    x.s.message('two');
    await x.s.idle();
    expect(x.t.turns).toHaveLength(2);
    expect(x.calls).toHaveLength(2);
  });
});
