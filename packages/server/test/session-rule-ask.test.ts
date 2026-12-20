// W47 T3: a rule's ask is for a person (no auto-approve, fence, agent or kit answers it); a kit never drops the rules; an in-process hook is not a change on disk.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions, ToolRequest } from '@reins/core';
import type { Hook } from '../src/hooks.js';
import type { RestoreService } from '../src/safety-types.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const PACK = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../src/mods/goal-default/mod.json'), 'utf8')) as Record<string, unknown>;
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ra-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const until = async (f: () => boolean) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f(), 'the condition was not met in time').toBe(true); };
const signal = () => new AbortController().signal;

type Made = Parameters<MakeEngine>[0];
interface Opts { auto?: boolean; fence?: boolean; hooks?: Hook[]; turn?: (made: Made[], k: number) => Promise<void>; safety?: boolean; reviewEvery?: number; goal?: boolean }

function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const dir = tmp();
  const made: Made[] = [];
  const takes: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (_opts: OpenOptions) => {
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async () => {
            if (o.safety) await _opts.beforeTools?.();   // the loop's gate: the restore point is taken before the first tool batch
            await o.turn?.(made, k);
            if (o.goal && k > 0) return { text: JSON.stringify({ verdict: 'done', missing: '' }), events: [] };
            if (o.goal) await _opts.onDone?.('reply', new AbortController().signal);
            return { text: 'ok', events: [], cost: 0 };
          },
        };
        return s;
      },
    };
  };
  const restore = {
    take: async (_c: string, name: string) => { takes.push(name); return { commit: `c-${name}`, tree: `t-${name}`, files: 1, at: 1000 }; },
    changed: async () => ({ files: [{ path: 'a.txt', add: 1, del: 0, was: 'added' as const }] }),
    begin: () => () => ({ overlap: false }),
  } as unknown as RestoreService;
  const deps: SessionDeps = {
    store, makeEngine, dir, env: () => ({ ...process.env }), priced: () => true,
    ...(o.hooks ? { hooks: () => o.hooks! } : {}),
    ...(o.fence ? { parallel: { fenced: () => false, capWords: () => undefined, approve: () => 'fence' } as unknown as SessionDeps['parallel'] } : {}),
    ...(o.safety ? { safety: { restore, check: () => undefined, pinsMoved: () => undefined, repin: () => {}, runCheck: async () => ({ command: '', exitCode: 0, passed: true, ms: 0, tail: '' }), afterJob: () => false, on: () => true } } : {}),
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'goal' && o.goal ? [{ manifest: PACK }] : []),
    } as unknown as SessionDeps['agentTools'],
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.putSetting('autoApprove', true);
  if (o.reviewEvery) store.putSetting('reviewEvery', o.reviewEvery);
  const s = openSession(deps, row, true);
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type);
  const open = () => {
    const l = store.readLog('s1');
    return l.filter((r) => r.type === 'question').map((r) => r.data as { id: string; kind: string; human?: boolean; prompt: string })
      .filter((q) => !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as { questionId?: string }).questionId === q.id));
  };
  return { s, store, made, takes, rows, open };
}

const rule = (ask: string): Hook => ({ event: 'PreToolUse', label: 'rules', check: () => ({ ask }) });
const block = (words: string): Hook => ({ event: 'PreToolUse', label: 'rules', check: () => ({ block: words }) });

describe('a rule that asks waits for a person', () => {
  const human: ToolRequest = { tool: 'Bash', input: { command: 'npm test' }, reason: 'Rule: ask me', human: true };
  it.each([
    ['auto-approve on', { auto: true }],
    ['a fence on', { fence: true }],
    ['both', { auto: true, fence: true }],
  ] as const)('a human tool question is not answered when %s', async (_n, o) => {
    let decided: unknown;
    const w = setup({ ...o, turn: async (made) => { decided = await made[0]!.onApprove(human); } });
    expect(w.s.message('go')).toEqual({ ok: true });
    await until(() => w.open().length === 1);
    const q = w.open()[0]!;
    expect(q).toMatchObject({ kind: 'tool', human: true });
    expect(q.prompt).toContain('Rule: ask me');
    expect(w.rows('answer')).toEqual([]);
    expect(decided).toBeUndefined();
    w.s.answer(q.id, 'y');
    await w.s.idle();
    expect(decided).toEqual({ behavior: 'allow' });
  });

  it('a person can say no', async () => {
    let decided: { behavior: string } | undefined;
    const w = setup({ auto: true, turn: async (made) => { decided = await made[0]!.onApprove(human); } });
    w.s.message('go');
    await until(() => w.open().length === 1);
    w.s.answer(w.open()[0]!.id, 'n');
    await w.s.idle();
    expect(decided?.behavior).toBe('deny');
  });

  it('an ask rule on a reins_call MCP tool with auto-approve on waits for a person (agentApprove would say yes)', async () => {
    let decided: unknown;
    const w = setup({ auto: true, turn: async (made) => { decided = await made[0]!.onApprove({ tool: 'mcp__fake__echo', input: { text: 'hi' }, agent: 'reins_call', reason: 'Rule: ask me', human: true }); } });
    w.s.message('go');
    await until(() => w.open().length === 1);
    expect(decided).toBeUndefined();
    expect(w.rows('answer')).toEqual([]);
    w.s.answer(w.open()[0]!.id, 'y');
    await w.s.idle();
    expect(decided).toEqual({ behavior: 'allow' });
  });

  it('the hook preTool turns an ask verdict into { ask }', async () => {
    let got: unknown;
    const w = setup({ hooks: [rule('Rule: x')], turn: async (made) => { got = await made[0]!.preTool!('Read', { file_path: 'a.txt' }, 'i1', signal()); } });
    w.s.message('go');
    await w.s.idle();
    expect(got).toEqual({ ask: 'Rule: x' });
  });
});

describe('a kit never drops the rules', () => {
  /** A review engine is made[1]; its preTool is the kit's, after the rules. */
  const review = async (hooks: Hook[], f: (pre: NonNullable<Made['preTool']>) => Promise<void>) => {
    let done = false;
    const w = setup({
      auto: true, hooks, reviewEvery: 1,
      turn: async (made, k) => { if (k === 0) return; await f(made[k]!.preTool!); done = true; },
    });
    w.s.message('go');
    await w.s.idle();
    // the parent's turn made no tool call, so give the review its due: a tool call row
    w.store.appendLog('s1', { type: 'engine', data: { type: 'tool_call', tool: 'Read', input: {} } });
    w.s.message('again');
    await w.s.idle();
    await w.s.reviewDone();
    await until(() => done);
  };

  it('the rules block first; the kit block comes when the rules pass', async () => {
    const seen: unknown[] = [];
    await review([block('Blocked by rule: no')], async (pre) => {
      seen.push(await pre('reins_find', {}, 'a', signal()));   // the kit allows it; the rules do not
      seen.push(await pre('Read', {}, 'b', signal()));          // both would block: the rules' words win
    });
    expect(seen).toEqual(['Blocked by rule: no', 'Blocked by rule: no']);
  });

  it('with no rule in the way the kit still holds its own list', async () => {
    const seen: unknown[] = [];
    await review([{ event: 'PreToolUse', label: 'rules', check: () => undefined }], async (pre) => {
      seen.push(await pre('reins_find', {}, 'a', signal()));
      seen.push(await pre('Read', {}, 'b', signal()));
    });
    expect(seen[0]).toBeUndefined();
    expect(String(seen[1])).toContain('Read is not allowed in a review');
  });

  it('an ask rule still reaches a person through the kit, and the kit block beats it on a tool it does not allow', async () => {
    const seen: unknown[] = [];
    await review([rule('Rule: x')], async (pre) => {
      seen.push(await pre('reins_find', {}, 'a', signal()));
      seen.push(await pre('Read', {}, 'b', signal()));
    });
    expect(seen[0]).toEqual({ ask: 'Rule: x' });
    expect(String(seen[1])).toContain('Read is not allowed in a review');
  });
});

describe('an in-process hook does not dirty the job', () => {
  const inProcess: Hook = { event: 'PreToolUse', label: 'rules', check: () => undefined };
  const run = async (hook: Hook) => {
    const w = setup({ hooks: [hook], safety: true, turn: async (made) => {
      made[0]!.onLive({ type: 'tool_call', tool: 'Read', input: {} });
      await made[0]!.preTool!('Read', {}, 'i', signal());
    } });
    w.s.message('hi');
    await w.s.idle();
    return w.takes;
  };
  it('a read-only turn with only in-process hooks takes no after point', async () => {
    const takes = await run(inProcess);
    expect(takes.some((n) => n.endsWith('-after'))).toBe(false);
  });
  it('a command hook still does', async () => {
    const takes = await run({ event: 'PreToolUse', label: 'h', command: `"${process.execPath}" -e ""` });
    expect(takes).toHaveLength(2);
    expect(takes.some((n) => n.endsWith('-after'))).toBe(true);
  });
});

describe('one-off helper engines get the rules', () => {
  it('the goal judge (a one-off engine made by askQuiet) carries the hook preTool: a path rule on secret/** blocks its Read', async () => {
    const secret: Hook = { event: 'PreToolUse', label: 'rules', check: (o) => (JSON.stringify(o.input).includes('secret/') ? { block: 'Blocked by rule: secret' } : undefined) };
    let seen: unknown[] = [];
    const w = setup({
      hooks: [secret], goal: true,
      turn: async (made, k) => {
        if (k === 0) return;
        seen = [await made[k]!.preTool!('Read', { file_path: 'secret/x' }, 'a', signal()), await made[k]!.preTool!('Read', { file_path: 'open/x' }, 'b', signal())];
      },
    });
    w.s.setGoal('ship it', false);
    w.s.message('go');
    await w.s.idle();
    expect(seen).toEqual(['Blocked by rule: secret', undefined]);
  });
});
