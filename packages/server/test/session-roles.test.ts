// W34 O3a: model roles in the session (spec D8): helpers, playbook steps, the goal judge, the background review and the tool specs. Fake engines record the model and effort they were made with.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { createFallback, type Fallback } from '../src/fallback.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/mods/roles-default/mod.json'), 'utf8')) as Record<string, unknown>;
const GOAL = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/mods/goal-default/mod.json'), 'utf8')) as Record<string, unknown>;
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-roles-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const until = async (f: () => boolean) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f(), 'the condition was not met in time').toBe(true); };

const MAP = {
  build: { provider: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium' },
  plan: { provider: 'claude-sub', model: 'claude-opus-5-5', effort: 'high' },
  review: { provider: 'claude-sub', model: 'claude-opus-5-5' },
  judge: { provider: 'claude-sub', model: 'claude-haiku-5-5', effort: 'low' },
};
const TASKS = [{ name: 'a', prompt: 'Do a.' }, { name: 'b', prompt: 'Do b.' }];
const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';

interface Opts { map?: Record<string, unknown>; settings?: Record<string, unknown>; cooling?: string[]; child?: string }

function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  for (const [k, v] of Object.entries(o.settings ?? {})) store.putSetting(k, v);
  if (o.map) store.putSetting('roles.map', o.map);
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const specs: Array<{ tasks: Array<{ model?: string; effort?: string }> }> = [];
  const inTurn: Array<() => Promise<void>> = [];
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
            if (k > 0 && opts.onDone === undefined) return { text: o.child ?? 'done', events: [], cost: 0.01 };
            await inTurn.shift()?.();
            const ctl = new AbortController();
            for (let next = await opts.onDone?.('reply', ctl.signal); next; next = await opts.onDone?.('reply', ctl.signal));
            return { text: 'ok', events: [], cost: 0.01 };
          },
        };
        return s;
      },
    };
  };
  const cool = new Set(o.cooling ?? []);
  const deps: SessionDeps = {
    store, makeEngine, dir: tmp(), env: () => ({ ...process.env }), priced: () => true,
    providers: {
      installed: (p) => p === 'claude-sub' || p === 'other',
      facts: (p) => (p === 'other' ? { id: 'other', label: 'Other', key: 'missing', keyEnv: ['OTHER_KEY'], defaultModel: 'x' } as never : undefined),
    },
    fallback: { ...createFallback({}), cooling: (_p, m) => cool.has(m) } as Fallback,
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async (_c: string, spec: unknown) => { specs.push(spec as { tasks: Array<{ model?: string; effort?: string }> }); return { status: 200, body: { id: 'r1' } }; },
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
      loaded: (kind: string) => (kind === 'roles' ? [{ id: 'roles-default', manifest: ROLES }] : kind === 'goal' ? [{ id: 'goal-default', manifest: GOAL }] : []),
    } as unknown as SessionDeps['agentTools'],
  };
  store.putSetting('autoApprove', true);
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub', model: 'chat-m', effort: 'xhigh' }), true);
  const message = async (f: () => Promise<void> = async () => {}) => { inTurn.push(f); expect(s.message('go')).toEqual({ ok: true }); await s.idle(); };
  const helpers = async (input: unknown): Promise<string> => {
    const d = await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' });
    expect(d.behavior).toBe('allow');
    const r = await opens[0]!.onAgentTool!('reins_helpers', input);
    return typeof r === 'string' ? r : r.text;
  };
  const parallel = async (input: unknown): Promise<string> => {
    const d = await made[0]!.onApprove({ tool: 'reins_parallel', input, agent: 'reins_parallel' });
    expect(d.behavior).toBe('allow');
    const r = await opens[0]!.onAgentTool!('reins_parallel', input);
    return typeof r === 'string' ? r : r.text;
  };
  const notes = () => store.readLog('s1').filter((r) => r.type === 'note').map((r) => String((r.data as { text: string }).text));
  const on = (i: number) => ({ model: made[i]!.model, effort: made[i]!.effort });
  return { s, store, cwd, made, opens, specs, message, helpers, parallel, notes, on };
}

describe('roles: an empty map is today', () => {
  it('helpers run on the chat model, the note is the old one, and the tool specs are today\'s bytes', async () => {
    const w = setup();
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    expect(w.on(1)).toEqual({ model: 'chat-m', effort: 'xhigh' });
    expect(w.notes()).toContain('Helper 1 (a) started.');
    for (const t of w.opens[0]!.agentTools!) expect(JSON.stringify(t)).toBe(JSON.stringify(AGENT_TOOL_SPECS.find((x) => x.name === t.name)));
    expect(w.opens[0]!.agentTools!.map((t) => t.name)).toContain('reins_helpers');
  });

  it('a task field named role is refused as an unknown field', async () => {
    const w = setup();
    let text = '';
    await w.message(async () => { text = await w.helpers({ tasks: [{ ...TASKS[0], role: 'plan' }, TASKS[1]] }); });
    expect(text).toContain('"role" is not a task field. Use name, prompt, files and skills.');
  });

  it('the goal judge and the review stay on the chat model', async () => {
    const w = setup({ settings: { 'fetch.askModel': '' }, child: JSON.stringify({ verdict: 'done', missing: '' }) });
    w.s.setGoal('ship it', false);
    await w.message();
    expect(w.on(1).model).toBe('chat-m');
  });
});

describe('roles: helpers', () => {
  it('a helper with no role runs on the helpers role (build) with its effort, and the note says so', async () => {
    const w = setup({ map: MAP });
    await w.message(async () => { await w.helpers({ tasks: TASKS }); });
    expect(w.on(1)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(w.notes()).toContain('Helper 1 (a) started on build: claude-sonnet-5-5, medium.');
  });

  it('role plan runs on plan; the why shows in the row; a model beats the role', async () => {
    const w = setup({ map: MAP });
    await w.message(async () => { await w.helpers({ tasks: [{ ...TASKS[0], role: 'plan', why: 'hard core parser' }, { ...TASKS[1], role: 'plan', model: 'claude-haiku-5-5' }] }); });
    expect(w.on(1)).toEqual({ model: 'claude-opus-5-5', effort: 'high' });
    expect(w.notes()).toContain('Helper 1 (a) started on plan: claude-opus-5-5, high (why: hard core parser).');
    expect(w.on(2).model).toBe('claude-haiku-5-5');
    expect(w.notes()).toContain('Helper 2 (b) started on claude-haiku-5-5.');
  });

  it('an unknown role and a long or many-line why are refused', async () => {
    const w = setup({ map: MAP });
    const texts: string[] = [];
    await w.message(async () => {
      texts.push(await w.helpers({ tasks: [{ ...TASKS[0], role: 'wizard' }, TASKS[1]] }));
      texts.push(await w.helpers({ tasks: [{ ...TASKS[0], why: 'x'.repeat(121) }, TASKS[1]] }));
      texts.push(await w.helpers({ tasks: [{ ...TASKS[0], why: 'a\nb' }, TASKS[1]] }));
    });
    expect(texts[0]).toContain('role that is not one of');
    expect(texts[1]).toContain('why that is not one line of at most 120');
    expect(texts[2]).toContain('why that is not one line');
    expect(w.made).toHaveLength(1);
  });

  it('a role whose provider has no login says so once and the helpers use the chat model', async () => {
    const w = setup({ map: { build: { provider: 'other', model: 'x-1' } } });
    await w.message(async () => { await w.helpers({ tasks: TASKS }); await w.helpers({ tasks: TASKS }); });
    expect(w.on(1).model).toBe('chat-m');
    expect(w.on(3).model).toBe('chat-m');
    const words = w.notes().filter((n) => n.startsWith('Role build uses x-1 on other'));
    expect(words).toHaveLength(1);
    expect(words[0]).toContain('using the chat\'s model');
  });

  it('a role whose model is cooling logs the words once and the helpers use the chat model', async () => {
    const w = setup({ map: MAP, cooling: ['claude-sonnet-5-5'] });
    await w.message(async () => { await w.helpers({ tasks: TASKS }); await w.helpers({ tasks: TASKS }); });
    expect(w.on(1).model).toBe('chat-m');
    expect(w.on(3).model).toBe('chat-m');
    expect(w.notes().filter((n) => n.includes('is resting after a limit'))).toHaveLength(1);
    expect(w.notes()).toContain('Helper 1 (a) started on chat-m.');
  });
});

describe('roles: reins_parallel', () => {
  const P3 = ['a', 'b', 'c'].map((n) => ({ name: n, prompt: `Do ${n}.`, files: [`dir${n}/**`] }));
  it('each task runs on its role, then the parallel default; a task model wins; an empty map keeps the chat model', async () => {
    const w = setup({ map: MAP });
    let said = '';
    await w.message(async () => { said = await w.parallel({ tasks: [{ ...P3[0], role: 'plan' }, { ...P3[1], model: 'claude-haiku-5-5' }, P3[2]] }); });
    expect(said).toContain('Started 3 tasks');
    expect(w.specs[0]!.tasks.map((t) => t.model)).toEqual(['claude-sub:claude-opus-5-5', 'claude-haiku-5-5', 'claude-sub:claude-sonnet-5-5']);
    const e = setup();
    await e.message(async () => { await e.parallel({ tasks: P3 }); });
    expect(e.specs[0]!.tasks.map((t) => t.model)).toEqual(['claude-sub:chat-m', 'claude-sub:chat-m', 'claude-sub:chat-m']);
  });
});

describe('roles: the tool specs', () => {
  it('with a map, reins_helpers and reins_skill say the roles and helpers take the three fields', async () => {
    const w = setup({ map: MAP });
    await w.message();
    const spec = (n: string) => w.opens[0]!.agentTools!.find((t) => t.name === n)!;
    expect(spec('reins_helpers').description).toContain('Roles: plan (');
    const props = ((spec('reins_helpers').schema.properties as { tasks: { items: { properties: Record<string, unknown> } } }).tasks.items.properties);
    expect(Object.keys(props)).toEqual(['name', 'prompt', 'files', 'skills', 'role', 'model', 'why']);
    expect(spec('reins_skill').description).toContain('`role:`');
    expect(spec('reins_find').description).toBe(AGENT_TOOL_SPECS.find((t) => t.name === 'reins_find')!.description);
  });
});

describe('roles: playbook steps', () => {
  const run = async (w: ReturnType<typeof setup>, body: string) => {
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, `${FRONT}${body}`);
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => w.made.length >= 2);
    await w.s.idle();
  };
  it('role: review runs the step on review', async () => {
    const w = setup({ map: MAP });
    await run(w, '## subagent one\nrole: review\n> Look.\n');
    expect(w.on(1).model).toBe('claude-opus-5-5');
  });
  it('the subagent_started row names the role and the model, "role · model"; a hand-set model has no role in it (P2)', async () => {
    const w = setup({ map: MAP });
    await run(w, '## subagent one\nrole: review\n> Look.\n');
    const started = () => w.store.readLog('s1').filter((r) => r.type === 'subagent_started').map((r) => r.data as { role?: string; label?: string });
    await until(() => started().length >= 1);
    expect(started()[0]).toMatchObject({ role: 'review' });
    expect(started()[0]!.label).toMatch(/^review · .+/);
    const v = setup({ map: MAP });
    await run(v, '## subagent one\nmodel: claude-haiku-5-5\n> Look.\n');
    await until(() => v.store.readLog('s1').some((r) => r.type === 'subagent_started'));
    expect((v.store.readLog('s1').find((r) => r.type === 'subagent_started')!.data as { label?: string }).label).not.toContain(' · ');
  });
  it('model: with role: on the step keeps that model', async () => {
    const w = setup({ map: MAP });
    await run(w, '## subagent one\nrole: review\nmodel: claude-haiku-5-5\n> Look.\n');
    expect(w.on(1).model).toBe('claude-haiku-5-5');
  });
  it('model: on the step keeps that model, and with a map too', async () => {
    const w = setup({ map: MAP });
    await run(w, '## subagent one\nmodel: claude-haiku-5-5\n> Look.\n');
    expect(w.on(1).model).toBe('claude-haiku-5-5');
  });
  it('a step with no role and no map is on the chat model', async () => {
    const w = setup();
    await run(w, '## subagent one\n> Look.\n');
    expect(w.on(1).model).toBe('chat-m');
  });
});

describe('roles: the goal judge and the review', () => {
  const DONE = JSON.stringify({ verdict: 'done', missing: '' });
  it('the judge runs on the judge role with its effort; fetch.askModel does not change it', async () => {
    const w = setup({ map: MAP, settings: { 'fetch.askModel': 'claude-opus-5-5' }, child: DONE });
    w.s.setGoal('ship it', false);
    await w.message();
    expect(w.on(1)).toEqual({ model: 'claude-haiku-5-5', effort: 'low' });
  });
  it('with no role the judge does not take fetch.askModel either', async () => {
    const w = setup({ settings: { 'fetch.askModel': 'claude-opus-5-5' }, child: DONE });
    w.s.setGoal('ship it', false);
    await w.message();
    expect(w.on(1).model).toBe('chat-m');
  });
  it('goal.judgeModel beats the role', async () => {
    const w = setup({ map: MAP, settings: { 'goal.judgeModel': 'claude-sonnet-5-5' }, child: DONE });
    w.s.setGoal('ship it', false);
    await w.message();
    expect(w.on(1).model).toBe('claude-sonnet-5-5');
  });
  it('the same role after a verdict that says continue: no move by the verdict', async () => {
    const w = setup({ map: MAP, child: JSON.stringify({ verdict: 'continue', missing: 'tests' }), settings: { 'goal.rounds': 2 } });
    w.s.setGoal('ship it', false);
    await w.message();
    const judges = w.made.slice(1).map((e) => e.model);
    expect(judges.length).toBeGreaterThanOrEqual(2);
    expect(new Set(judges)).toEqual(new Set(['claude-haiku-5-5']));
  });
  it('the review runs on the judge role; reviewModel beats it', async () => {
    const calls = Array.from({ length: 50 }, () => ({ type: 'engine', data: { type: 'tool_call', tool: 'Read', input: {} } }));
    const a = setup({ map: MAP });
    await a.message(async () => { for (const c of calls) a.store.appendLog('s1', c); });
    await a.s.reviewDone();
    expect(a.made[1]!.model).toBe('claude-haiku-5-5');
    const b = setup({ map: MAP, settings: { reviewModel: 'claude-sonnet-5-5' } });
    await b.message(async () => { for (const c of calls) b.store.appendLog('s1', c); });
    await b.s.reviewDone();
    expect(b.made[1]!.model).toBe('claude-sonnet-5-5');
  });
});
