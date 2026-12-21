// W48 T3: what recover says was cut, and the park.json file.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recover } from '../src/recover.js';
import { openStore } from '../src/store.js';
import { mergeCuts, readPark, rekeyParallel, writePark, PARK_STOP_TEXT, type Cut } from '../src/park/cuts.js';

const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function world() {
  const store = openStore(':memory:');
  const add = (sid: string, type: string, data: unknown = {}, runId?: string) => store.appendLog(sid, { type, data, ...(runId ? { runId } : {}) });
  for (const s of ['turn', 'run', 'bg', 'hand', 'paused', 'ptask']) store.createSession({ id: s, cwd: '/x', engine: 'claude' });
  return { store, add };
}

describe('recover fills the cut list', () => {
  it('gives one Cut per kind, none for a chat stopped by hand, and none twice', () => {
    const { store, add } = world();
    add('turn', 'message', { role: 'user', text: 'go' });
    add('turn', 'status', { status: 'running' });
    add('turn', 'engine', { type: 'tool_call', tool: 'Bash', input: { command: 'sleep 9' }, id: 'c1' });
    add('run', 'run_started', {}, 'r1');
    add('run', 'status', { status: 'running' });
    add('bg', 'bg_started', { bg: 'b1', kind: 'shell', name: 'dev', command: 'npm run dev', cwd: '/x' });
    add('hand', 'message', { role: 'user', text: 'go' });
    add('hand', 'status', { status: 'idle' });
    const cut: Cut[] = [];
    recover(store, undefined, cut);
    expect(cut.map((c) => [c.what, c.sessionId, c.runId, c.bg, c.calls])).toEqual([
      ['turn', 'turn', undefined, undefined, ['Bash: sleep 9']],
      ['run', 'run', 'r1', undefined, undefined],
      ['background', 'bg', undefined, { command: 'npm run dev', cwd: '/x', name: 'dev' }, undefined],
    ]);
    const again: Cut[] = [];
    recover(store, undefined, again);
    expect(mergeCuts(cut, again)).toEqual(cut);
  });

  it('a tagged resume turn counts (keyed on the status row)', () => {
    const { store, add } = world();
    add('turn', 'message', { role: 'user', text: 'go', tags: ['resume'], by: 'reins' });
    add('turn', 'status', { status: 'running' });
    const cut: Cut[] = [];
    recover(store, undefined, cut);
    expect(cut.map((c) => c.what)).toEqual(['turn']);
  });

  it('a run paused by hand gives no item, a run paused by park does', () => {
    const { store, add } = world();
    add('run', 'run_started', {}, 'r1');
    add('run', 'run_paused', { reason: 'stop', text: 'stop' }, 'r1');
    add('paused', 'run_started', {}, 'r2');
    add('paused', 'run_paused', { reason: 'stop', text: PARK_STOP_TEXT }, 'r2');
    const cut: Cut[] = [];
    recover(store, undefined, cut);
    expect(cut.map((c) => [c.what, c.runId])).toEqual([['run', 'r2']]);
  });

  it('cuts in a parallel run\'s task chats give one parallel item per run id', () => {
    const { store, add } = world();
    store.createParallel({ id: 'p1', title: 'P', tasks: [{ name: 'a', sessionId: 'turn' }, { name: 'b', sessionId: 'run' }], phase: 'running' });
    add('turn', 'message', { role: 'user', text: 'go' });
    add('turn', 'status', { status: 'running' });
    add('run', 'run_started', {}, 'r1');
    const cut: Cut[] = [];
    recover(store, undefined, cut);
    expect(cut.map((c) => [c.what, c.parallelId])).toEqual([['parallel', 'p1']]);
  });

  it('a parallel run in setup, merging or gating gives a parallel item', () => {
    const { store } = world();
    store.createParallel({ id: 'p2', title: 'P', tasks: [{ name: 'a', sessionId: 'ptask' }], phase: 'merging' });
    const cut: Cut[] = [];
    recover(store, undefined, cut);
    expect(cut.map((c) => [c.what, c.parallelId])).toEqual([['parallel', 'p2']]);
  });
});

describe('parallel rounds (final review B3)', () => {
  it('a parallel cut recover finds after a resumed one gets the next round, so it is a new item', () => {
    const old: Cut[] = [{ key: 'parallel:p1:0', sessionId: 'a', what: 'parallel', parallelId: 'p1', state: 'resumed' }];
    const found = rekeyParallel(old, [{ key: 'parallel:p1:0', sessionId: 'a', what: 'parallel', parallelId: 'p1' }]);
    expect(found[0]!.key).toBe('parallel:p1:1');
    expect(mergeCuts(old, found).map((c) => c.key)).toEqual(['parallel:p1:0', 'parallel:p1:1']);
  });
  it('an open item of the same round is the same item', () => {
    const old: Cut[] = [{ key: 'parallel:p1:0', sessionId: 'a', what: 'parallel', parallelId: 'p1' }];
    expect(mergeCuts(old, rekeyParallel(old, [{ key: 'parallel:p1:0', sessionId: 'a', what: 'parallel', parallelId: 'p1' }]))).toHaveLength(1);
  });
});

describe('mergeCuts and park.json', () => {
  it('an item already Resumed or Dismissed keeps that state', () => {
    const old: Cut[] = [{ key: 'a', sessionId: 's', what: 'turn', state: 'dismissed' }];
    expect(mergeCuts(old, [{ key: 'a', sessionId: 's', what: 'turn' }, { key: 'b', sessionId: 's', what: 'run' }]))
      .toEqual([old[0], { key: 'b', sessionId: 's', what: 'run' }]);
  });

  it('writes and reads park.json, and a broken file reads as none', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-park-')); tmps.push(dir);
    expect(readPark(dir)).toBeUndefined();
    writePark(dir, { how: 'parked', at: 5, items: [] });
    expect(readPark(dir)).toEqual({ how: 'parked', at: 5, items: [] });
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir, 'park.json')).mode & 0o777).toBe(0o600);
    fs.writeFileSync(path.join(dir, 'park.json'), '{nope');
    expect(readPark(dir)).toBeUndefined();
  });
});
