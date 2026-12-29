// W40 T5: every save Reins makes to itself gets one line in `<home>/learned.jsonl`. A scripted engine stands in for the loop (as session-review.test.ts).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { readLines, type LearnLine } from '../src/learn-log.js';
import type { Change } from '../src/memory-files.js';
import type { Redactor } from '../src/secrets.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ll-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

interface Opts { changes?: Change[]; refuse?: boolean; stored?: string; learn?: boolean }

function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  store.putSetting('reviewEvery', 10);
  const cwd = tmp();
  const home = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const script = { parent: undefined as undefined | (() => Promise<void>), review: undefined as undefined | ((k: number) => Promise<void>), replies: [] as string[] };
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async () => {
            if (k === 0) await script.parent?.(); else await script.review?.(k);
            return { text: k > 0 && script.replies.length ? script.replies.shift()! : 'Nothing to save.', events: [], cost: 0.01 };
          },
        };
        return s;
      },
    };
  };
  const redactor = { redact: (s: string) => s.replaceAll('SECRETXYZ', '[key]'), has: () => false } as unknown as Redactor;
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true, redactor,
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => (fs.existsSync(path.join(home, 'skills')) ? fs.readdirSync(path.join(home, 'skills')).map((name) => ({ name, description: 'd', dir: path.join(home, 'skills', name), source: 'home' as const, read: true })) : []), mcpLabels: () => [], blocks: () => [],
      ...(o.learn ? { loaded: ((kind: string) => (kind === 'provider' ? [{ id: 'claude-sub', manifest: { small: 'haiku' } }] : kind === 'roles' ? [{ id: 'base', manifest: { roles: [{ id: 'judge', default: ['bgreview'] }] } }] : [])) as never } : {}),
    },
    memoryFiles: {
      block: () => ({ skipped: [] }), move: async () => undefined,
      apply: async () => (o.refuse ? { refused: 'Not saved: no. Nothing changed.' } : { answer: 'memory saved', changes: o.changes ?? [] }),
    },
    memory: { hostConfig: async () => ({ tools: [{ name: 'knowl_store' }] }), writes: () => true, storedId: (a: string) => /^Successfully stored \S+ (\S+)/.exec(a)?.[1], noteTool: () => {}, beforeTurn: async (m: { text: string }) => m.text, callTool: async () => o.stored ?? 'stored', release: () => {} } as unknown as SessionDeps['memory'],
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  store.putSetting('autoApprove', true);
  const s = openSession(deps, row, true);
  if (o.learn) s.reviewHold();
  const say = async (f: () => Promise<void> = async () => {}) => { script.parent = f; expect(s.message('go')).toEqual({ ok: true }); await s.idle(); script.parent = undefined; };
  /** The agent's own tool call, inside its turn: the yes first, then the call. */
  const tool = async (name: string, input: unknown, k = 0) => {
    expect((await made[k]!.onApprove({ tool: name, input, agent: name })).behavior).toBe('allow');
    return String(await opens[k]!.onAgentTool!(name, input));
  };
  const lines = () => readLines(home) as LearnLine[];
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type);
  return { s, store, cwd, home, made, opens, script, say, tool, lines, rows };
}

const CREATE = { action: 'create', name: 'csv-report', description: 'Make a CSV report', text: 'Write the header first.' };

describe('learned.jsonl from a session', () => {
  it('an agent skill save appends a line that matches its note, and the note carries the id', async () => {
    const w = setup();
    await w.say(async () => {
      await w.tool('reins_skill', CREATE);
      await w.tool('reins_skill', { action: 'patch', name: 'nope', old_text: 'a', text: 'b' });   // refused: no line
    });
    const notes = w.rows('note').filter((r) => (r.data as { skill?: string }).skill);
    expect(notes).toHaveLength(1);
    const note = notes[0]!.data as { learn: string; sha: string };
    expect(w.lines()).toEqual([{
      v: 1, id: note.learn, at: expect.any(Number), kind: 'skill', by: 'agent', what: 'a new skill csv-report', chat: { session: 's1', seq: notes[0]!.seq },
      undo: { skill: 'csv-report', action: 'create', file: 'SKILL.md', sha: note.sha },
    }]);
  });

  it('a patch keeps the backup in the line', async () => {
    const w = setup();
    await w.say(async () => { await w.tool('reins_skill', CREATE); await w.tool('reins_skill', { action: 'patch', name: 'csv-report', old_text: 'header first', text: 'header last' }); });
    const note = w.rows('note').map((r) => r.data as { action?: string; backup?: string; sha?: string }).find((d) => d.action === 'patch')!;
    expect(note.backup).toBeTruthy();
    expect(w.lines()[1]).toMatchObject({ what: 'a fix to the skill csv-report (SKILL.md)', undo: { skill: 'csv-report', action: 'patch', file: 'SKILL.md', backup: note.backup, sha: note.sha } });
  });

  it('a review save appends by: review', async () => {
    const w = setup();
    w.script.review = async (k) => { await w.opens[k]!.onAgentTool!('reins_skill', CREATE); };
    await w.say(async () => { for (let i = 0; i < 10; i++) w.store.appendLog('s1', { type: 'engine', data: { type: 'tool_call', tool: 'Read', input: {} } }); });
    await w.s.reviewDone();
    expect(w.lines().map((l) => [l.kind, l.by])).toEqual([['skill', 'review']]);
  });

  it('a memory add appends one line per change, with cwd for project', async () => {
    const w = setup({ changes: [{ target: 'user', op: 'add', text: 'Use pnpm.' }, { target: 'project', op: 'replace', old: 'one', text: 'two' }] });
    await w.say(async () => { await w.tool('reins_memory', { ops: [] }); });
    const seq = w.rows('memory')[0]!.seq;
    const [a, b] = w.lines();
    expect(w.lines()).toHaveLength(2);
    expect(a).toMatchObject({ kind: 'memory', by: 'agent', what: 'a rule in About you: "Use pnpm."', chat: { session: 's1', seq }, undo: { target: 'user', op: 'add', text: 'Use pnpm.' } });
    expect(a).not.toHaveProperty('cwd');
    expect(b).toMatchObject({ what: 'a changed rule in This project: "one" is now "two"', cwd: w.cwd });
    expect((w.rows('memory')[0]!.data as { learn: string }).learn).toBe(a!.id);
  });

  it('what is redacted, and a change holding a key cannot be undone', async () => {
    const w = setup({ changes: [{ target: 'user', op: 'remove', old: 'token SECRETXYZ' }] });
    await w.say(async () => { await w.tool('reins_memory', { ops: [] }); });
    expect(w.lines()[0]).toMatchObject({ what: 'a removed rule in About you: "token [key]"', undo: null });
    expect(fs.readFileSync(path.join(w.home, 'learned.jsonl'), 'utf8')).not.toContain('SECRETXYZ');
  });

  it('a Knowl store that made a fact appends a note line with no undo', async () => {
    const w = setup({ stored: 'Successfully stored fact b0c5a1b0725e4774' });
    await w.say(async () => { await w.made[0]!.hostConfig!('claude-sub'); await w.tool('knowl_store', { title: 'Build uses pnpm', content: 'c' }); });
    expect(w.lines()).toMatchObject([{ kind: 'note', by: 'agent', undo: null, what: 'a note in this project\'s memory: "Build uses pnpm" (b0c5a1b0725e4774)' }]);
    expect(w.lines()[0]!.chat.seq).toBeGreaterThan(0);
  });

  it('guard: a duplicate Knowl answer or a refused save appends nothing', async () => {
    const w = setup({ refuse: true, stored: 'NOT STORED: this is already held as item b0c5a1b0725e4774' });
    await w.say(async () => {
      await w.made[0]!.hostConfig!('claude-sub');
      await w.tool('knowl_store', { title: 't' });
      await w.tool('reins_memory', { ops: [] });
      await w.tool('reins_skill', { action: 'create', name: 'Bad Name', description: 'd', text: 't' });
    });
    expect(w.lines()).toEqual([]);
  });

  it('W47: a learned rule lesson puts its words and scope on the note row; a skill lesson has no rule; rules.json is not touched', async () => {
    const w = setup({ learn: true, changes: [{ target: 'project', op: 'add', text: 'Run `npx vitest run` before you finish.' }, { target: 'user', op: 'remove', old: 'old one' }] });
    await w.say(async () => {});
    expect(w.s.message('from now on run `npx vitest run` before you finish')).toEqual({ ok: true }); await w.s.idle();
    const n = w.store.readLog('s1').filter((r) => r.type === 'message').at(-1)!.seq;
    w.script.replies.push(JSON.stringify({ actions: [{ do: 'rule', target: 'project', op: 'add', text: 'Run `npx vitest run` before you finish.', why_seq: [n] }] }));
    await w.s.learnNow();
    const notes = w.rows('note').map((r) => r.data as { learn?: string; rule?: string; scope?: string });
    const learned = notes.filter((d) => d.learn);
    expect(learned).toHaveLength(2);
    expect(learned[0]).toMatchObject({ rule: 'Run `npx vitest run` before you finish.', scope: 'project' });
    expect(learned[1]).not.toHaveProperty('rule');   // a removed rule has no words
    expect(fs.existsSync(path.join(w.home, 'rules.json'))).toBe(false);
    expect(w.lines()[0]).toMatchObject({ kind: 'memory', cwd: w.cwd });
  });

  it('W47: a skill lesson has no rule on its note row', async () => {
    const w = setup({ learn: true });
    await w.say(async () => {});
    expect(w.s.message('no man, pnpm not npm')).toEqual({ ok: true }); await w.s.idle();
    expect(w.s.message('no man, pnpm not npm again')).toEqual({ ok: true }); await w.s.idle();
    const [m, n] = w.store.readLog('s1').filter((r) => r.type === 'message').slice(-2).map((r) => r.seq) as [number, number];
    w.script.replies.push(JSON.stringify({ flag: [m, n] }), JSON.stringify({ actions: [{ do: 'create', kind: 'skill', name: 'csv-report', description: 'Make a CSV report', text: 'Write the header first.', why_seq: [m, n] }] }));
    await w.s.learnNow();
    const learned = w.rows('note').map((r) => r.data as { learn?: string }).filter((d) => d.learn);
    expect(learned).toHaveLength(1);
    expect(learned[0]).not.toHaveProperty('rule');
    expect(learned[0]).not.toHaveProperty('scope');
  });

  it('a steer from Reins or from a command marks its card', async () => {
    const w = setup();
    let sent = false;   // the queued cards start a second turn, which must not queue them again
    await w.say(async () => { if (sent) return; sent = true; w.s.message('wake', [], 'reins'); w.s.card('ship it', 'steer', 'ship'); });
    expect(w.rows('card_queued').map((r) => r.data)).toMatchObject([{ card: 'wake', by: 'reins' }, { card: 'ship it', command: 'ship' }]);
  });

  it('a command message carries its command name', async () => {
    const w = setup();
    expect(w.s.message('ship', [], undefined, [], [], 'ship')).toEqual({ ok: true });
    await w.s.idle();
    expect(w.rows('message')[0]!.data).toMatchObject({ role: 'user', text: 'ship', command: 'ship' });
  });
});
