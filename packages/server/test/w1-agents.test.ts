// W1 T5: agent identity rows, edit rows and the queue marker, written by the session.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack(); // the built-in step kinds are the default pack's mods

const tmps: string[] = [];
// realpath.native expands a Windows 8.3 temp name, so the "outside the folder" cases are not refused by the `~1` rule instead.
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w1a-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function until(f: () => boolean) {
  for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(f(), 'the condition was not met in time').toBe(true);
}

const STYLE = {
  name: '{slug}-{n}',
  palette: ['#111111', '#222222', '#333333'],
  cursor: { shape: 'M0 0L1 1Z', label: '{name}' },
};
const LISTED: Record<string, string> = { 'claude-sonnet-5-5': 'Sonnet 5.5', m1: 'm1', m2: 'm2' };
const describeModel: NonNullable<SessionDeps['describeModel']> = (_e, m) => ({ listed: m in LISTED, label: LISTED[m] ?? m });

interface Opt { script?: TestTurn[]; agents?: boolean; peers?: (sid: string) => string[]; hold?: Pick<NonNullable<SessionDeps['parallel']>, 'fenced' | 'capWords' | 'hold'> }
function rig(o: Opt = {}) {
  const store = openStore(':memory:');
  const t = testEngine(o.script ?? []);
  const peers: Record<string, string[]> = {};
  const dir = tmp();
  const open = (sid: string, cwd = tmp(), model?: string) => {
    const row = store.createSession({ id: sid, cwd, engine: 'claude-code', ...(model ? { model } : {}) });
    const s = openSession({
      store, makeEngine: t.makeEngine, dir, describeModel,
      ...(o.hold ? { parallel: o.hold } : {}),
      ...(o.agents === false ? {} : { agents: { style: () => STYLE, defaultModel: () => 'claude-sonnet-5-5', peers: o.peers ?? ((x: string) => peers[x] ?? [x]) } }),
    }, row, true);
    return { s, cwd, sid };
  };
  const rows = (sid: string, type: string) => store.readLog(sid).filter((r) => r.type === type);
  const data = (sid: string, type: string) => rows(sid, type).map((r) => r.data as any);
  return { store, t, peers, open, rows, data };
}
type Rig = ReturnType<typeof rig>;

const FRONT = '---\nreins: 1\nname: sub\nbudget: { turns: 10, minutes: 10, usd: 2.00 }\nalways: []\n---\n\n';
const PLAIN_WF = `${FRONT}## phase use\n> Use it.\n`;
const SUB_WF = `${FRONT}## subagent a\nmodel: m1\nusd: 0.50\n> A.\n\n## subagent b\nmodel: m1\nusd: 0.50\n> B.\n\n## subagent c\nmodel: m2\nusd: 0.50\n> C.\n\n## phase use\n> Use it.\n`;
const put = (dir: string, name: string, text: string) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, text);
  return f;
};
async function runWf(x: Rig, h: { s: ReturnType<Rig['open']>['s']; cwd: string }, text: string, name = 'w.reins.md') {
  h.s.settings({ autoApprove: true });
  expect(h.s.runFile(put(h.cwd, name, text))).toEqual({ ok: true });
  await h.s.idle();
}

describe('agent rows (spec test 1)', () => {
  it('numbers the main line and the helpers in start order; a second run starts again at 1', async () => {
    const x = rig({ script: [{}, {}, {}, {}, {}, {}] });
    const h = x.open('s1');
    await runWf(x, h, SUB_WF);
    const rowsA = x.data('s1', 'agent_started');
    expect(rowsA.map((d) => [d.agent, d.step])).toEqual([
      ['sonnet-5-5-1', undefined], ['m1-1', 'subagent-1'], ['m1-2', 'subagent-2'], ['m2-1', 'subagent-3'],
    ]);
    for (const d of rowsA) {
      expect(d.name).toBe(d.agent);
      expect(d.colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(d.cursor).toEqual({ shape: 'M0 0L1 1Z', label: d.agent });
    }
    expect(rowsA.map((d) => d.colour)).toEqual(['#111111', '#222222', '#333333', '#111111']);
    expect(rowsA[0]).toMatchObject({ slug: 'sonnet-5-5', provider: 'claude-code', modelId: 'claude-sonnet-5-5' });
    expect(x.rows('s1', 'agent_started').every((r) => r.runId !== undefined)).toBe(true);
    await runWf(x, h, PLAIN_WF, 'w2.reins.md');
    expect(x.data('s1', 'agent_started').at(-1).agent).toBe('sonnet-5-5-1');
  });

  it('three peer sessions on one model get -1, -2, -3 and three colours', async () => {
    const x = rig({ script: [{}, {}, {}] });
    const hs = ['a', 'b', 'c'].map((n) => x.open(n));
    for (const h of hs) x.peers[h.sid] = ['a', 'b', 'c'];
    for (const h of hs) await runWf(x, h, PLAIN_WF);
    const all = ['a', 'b', 'c'].map((n) => x.data(n, 'agent_started')[0]);
    expect(all.map((d) => d.agent)).toEqual(['sonnet-5-5-1', 'sonnet-5-5-2', 'sonnet-5-5-3']);
    expect(new Set(all.map((d) => d.colour)).size).toBe(3);
  });

  it('a resumed run (same runId, same step) writes no second agent_started row', async () => {
    let words: string | undefined = 'cap reached';
    const x = rig({ script: [{}], hold: { fenced: () => false, capWords: () => words } });
    const h = x.open('s1');
    await runWf(x, h, PLAIN_WF);
    const runId = x.rows('s1', 'run_started')[0]!.runId!;
    expect(x.rows('s1', 'run_detached')).toHaveLength(1);
    expect(x.rows('s1', 'agent_started')).toHaveLength(1);
    words = undefined;
    expect(h.s.resume(runId)).toEqual({ ok: true });
    await h.s.idle();
    expect(x.rows('s1', 'run_finished')).toHaveLength(1);
    expect(x.rows('s1', 'agent_started')).toHaveLength(1);
  });
});
describe('agent_edit rows (spec tests 3 and 4)', () => {
  const OLD = 'const old = 1;';
  const lines = (n: number) => Array.from({ length: n }, (_, i) => (i === 11 ? OLD : `line ${i + 1}`)).join('\n') + '\n';

  it('a plain Edit: one agent_started, then agent_edit with the located line; a miss has no range; a model switch starts a new agent', async () => {
    const x = rig({ script: [
      { tools: [{ tool: 'Edit', input: { file_path: 'src/a.ts', old_string: OLD, new_string: 'const n = 2;' }, preTool: true }] },
      { tools: [{ tool: 'Edit', input: { file_path: 'src/a.ts', old_string: 'not there', new_string: 'x' }, preTool: true }] },
      { tools: [{ tool: 'Edit', input: { file_path: 'src/a.ts', old_string: OLD, new_string: 'y' }, preTool: true }] },
    ] });
    const h = x.open('s1');
    fs.mkdirSync(path.join(h.cwd, 'src'));
    fs.writeFileSync(path.join(h.cwd, 'src', 'a.ts'), lines(20));
    h.s.message('go');
    await h.s.idle();
    expect(x.data('s1', 'agent_started')).toHaveLength(1);
    expect(x.data('s1', 'agent_started')[0].agent).toBe('sonnet-5-5-1');
    expect(x.rows('s1', 'agent_started')[0]!.runId).toBeUndefined();
    expect(x.data('s1', 'agent_edit')).toEqual([{ agent: 'sonnet-5-5-1', file: 'src/a.ts', kind: 'edit', from: 12, to: 12, added: 1, removed: 1 }]);
    h.s.message('again');
    await h.s.idle();
    const edits = x.data('s1', 'agent_edit');
    expect(edits).toHaveLength(2);
    expect(edits[1]).toEqual({ agent: 'sonnet-5-5-1', file: 'src/a.ts', kind: 'edit', added: 1 });
    expect(x.rows('s1', 'turn_failed')).toHaveLength(0);
    expect(x.data('s1', 'agent_started')).toHaveLength(1);
    h.s.settings({ autoApprove: true }); // a switch with a context asks; auto-approve answers it
    expect(h.s.settings({ model: 'm1', estimate: 0.01, label: 'm1' })).toEqual({ ok: true });
    h.s.message('third');
    await h.s.idle();
    expect(x.data('s1', 'agent_started').map((d) => d.agent)).toEqual(['sonnet-5-5-1', 'm1-1']);
    expect(x.data('s1', 'agent_edit')[2].agent).toBe('m1-1');
  });

  it('an Edit outside cwd gives no agent_edit and no row holds the absolute path', async () => {
    const outside = tmp();
    const file = path.join(outside, 'x.ts');
    fs.writeFileSync(file, 'a\n');
    const x = rig({ script: [{ tools: [{ tool: 'Edit', input: { file_path: file, old_string: 'a', new_string: 'b' }, preTool: true }] }] });
    const h = x.open('s1');
    h.s.message('go');
    await h.s.idle();
    expect(x.rows('s1', 'agent_edit')).toHaveLength(0);
    expect(JSON.stringify(x.store.readLog('s1').filter((r) => r.type.startsWith('agent_')))).not.toContain(outside.replaceAll('\\', '\\\\'));
  });
  it('without deps.agents the rows still appear: the name is the key and there is no colour', async () => {
    const x = rig({ agents: false, script: [{ tools: [{ tool: 'Write', input: { file_path: 'n.txt', content: 'a\nb\n' }, preTool: true }] }] });
    const h = x.open('s1', undefined, 'm1');
    h.s.message('go');
    await h.s.idle();
    const d = x.data('s1', 'agent_started')[0];
    expect(d).toMatchObject({ agent: 'm1-1', name: 'm1-1', modelId: 'm1' });
    expect(d).not.toHaveProperty('colour');
    expect(d).not.toHaveProperty('cursor');
    expect(x.data('s1', 'agent_edit')).toEqual([{ agent: 'm1-1', file: 'n.txt', kind: 'create', from: 1, to: 2, added: 2, removed: 0 }]);
  });
});

describe('announce is a record (review blocking 1, B)', () => {
  it('a throwing peers lookup still lets a run with subagents finish and closes their engine sessions', async () => {
    const x = rig({ script: [{}, {}, {}, {}, {}, {}], peers: () => { throw new Error('peers down'); } });
    const h = x.open('s1');
    await runWf(x, h, SUB_WF);
    expect(x.rows('s1', 'run_finished')).toHaveLength(1);
    expect(x.rows('s1', 'agent_started')).toHaveLength(0);
    expect(x.t.opens.length).toBeGreaterThanOrEqual(3);
    expect(x.t.closes).toBeGreaterThanOrEqual(3);
  });

  const ED = (to: string) => ({ tools: [{ tool: 'Edit', input: { file_path: 'a.ts', old_string: 'one', new_string: to }, preTool: true }] });
  it('a second edit of the same agent does not read the log again', async () => {
    const x = rig({ script: [ED('two'), {}, ED('three')] });
    const h = x.open('s1');
    fs.writeFileSync(path.join(h.cwd, 'a.ts'), 'one\n');
    h.s.message('go');
    await h.s.idle();
    expect(x.data('s1', 'agent_edit')).toHaveLength(1);
    const spy = vi.spyOn(x.store, 'readLog');
    const reads = async (text: string) => { spy.mockClear(); h.s.message(text); await h.s.idle(); return spy.mock.calls.length; };
    const plain = await reads('no edit'); // what a turn reads for itself
    expect(await reads('again')).toBe(plain);
    expect(x.data('s1', 'agent_edit')).toHaveLength(2);
  });

  it('a switch of provider on the same model id gives a new key', async () => {
    const x = rig({ script: [ED('two'), ED('three')] });
    const h = x.open('s1', undefined, 'claude-sonnet-5-5');
    fs.writeFileSync(path.join(h.cwd, 'a.ts'), 'one\n');
    h.s.message('go');
    await h.s.idle();
    x.store.updateSession('s1', { engine: 'other' });
    h.s.message('again');
    await h.s.idle();
    expect(x.data('s1', 'agent_started').map((d) => [d.agent, d.provider])).toEqual([['sonnet-5-5-1', 'claude-code'], ['sonnet-5-5-2', 'other']]);
  });
});

describe('queue marker (B4)', () => {
  it('a waiting hold logs the note with queued: true, then queue_ended when the work begins', async () => {
    let free!: () => void;
    const hold = (_s: string, work: () => Promise<void>) => new Promise<void>((res, rej) => { free = () => work().then(res, rej); });
    const x = rig({ hold: { fenced: () => false, capWords: () => undefined, hold }, script: [{}] });
    const h = x.open('s1');
    h.s.message('go');
    expect(x.data('s1', 'note')).toEqual([{ text: 'Waiting for a free slot.', queued: true }]);
    expect(x.rows('s1', 'queue_ended')).toHaveLength(0);
    free();
    await until(() => x.rows('s1', 'queue_ended').length === 1);
    await h.s.idle();
    expect(x.data('s1', 'queue_ended')).toEqual([{ queued: false }]);
  });

  it('a hold that starts at once logs neither', async () => {
    const hold = (_s: string, work: () => Promise<void>) => work();
    const x = rig({ hold: { fenced: () => false, capWords: () => undefined, hold }, script: [{}] });
    const h = x.open('s1');
    h.s.message('go');
    await h.s.idle();
    expect(x.rows('s1', 'note')).toHaveLength(0);
    expect(x.rows('s1', 'queue_ended')).toHaveLength(0);
  });
});
