// W32 T1: the `tool` mod kind (manifest checks, `api.registerTool`, replacing a bundled tool mod) and its wiring in a chat: loadable, pinned, found by
// words, run before the busy check, and asked about by `readOnly`, `quiet` and `askKey`. A scripted engine stands in for the loop, as in session-loader.test.ts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { BUSY_CHAT_WORDS } from '../src/agent-tools.js';
import { kindOf } from '../src/mods/kinds.js';
import { loadMods } from '../src/mods/loader.js';
import { Registry } from '../src/mods/registry.js';
import type { LoadedMod, Mods, RegisteredTool } from '../src/mods/types.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { tempHome } from './mods-harness.js';
import { usePack } from './pack-helper.js';

usePack();

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods');
let h: ReturnType<typeof tempHome>;
let bundledDir: string;
beforeEach(() => {
  h = tempHome();
  bundledDir = path.join(h.home, 'bundled');
  fs.mkdirSync(bundledDir);
});
afterEach(() => h.cleanup());

const bundle = (...ids: string[]) => { for (const id of ids) fs.cpSync(path.join(FIX, id), path.join(bundledDir, id), { recursive: true }); };
const load = () => loadMods({ bundledDir, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
const modOf = (mods: Mods, id: string): LoadedMod => mods.mods.find((m) => m.id === id)!;
const tool = (id: string, tools: string[], code: string, extra: object = {}) =>
  h.writeMod(id, { reins: 1, id, kind: 'tool', version: '1.0.0', label: id, main: 'index.js', order: 200, provides: { tools }, ...extra }, { 'index.js': code });
const spec = (name: string) => `{ name: '${name}', description: 'd', schema: { type: 'object' } }`;
const reg = (name: string) => `api.registerTool({ spec: ${spec(name)}, run: async () => 'user' });`;
const code = (...lines: string[]) => `export default function activate(api) { ${lines.join(' ')} }`;

describe('the tool kind: manifest and api', () => {
  it('the toy mods load, and each tool is in the registry under its name with the mod that brought it', async () => {
    bundle('toy-tool', 'toy-tool-extra');
    const mods = await load();
    expect(modOf(mods, 'toy-tool').problems).toEqual([]);
    expect(modOf(mods, 'toy-tool-extra').problems).toEqual([]);
    expect(mods.registry.ids('tool-impl')).toEqual(['echo_a', 'echo_boom', 'echo_ctx', 'echo_loose', 'echo_media', 'echo_quiet', 'echo_ro', 'echo_site']);
    const a = mods.registry.get<RegisteredTool>('tool-impl', 'echo_a')!;
    expect(a.mod).toBe('toy-tool');
    expect(Object.isFrozen(a)).toBe(true);
    expect(mods.registry.get<RegisteredTool>('tool-impl', 'echo_loose')!.triggers).toEqual(['gizmo']);
    expect(mods.registry.get<RegisteredTool>('tool-impl', 'echo_quiet')!.triggers).toEqual(['quietword']);   // from the manifest
    expect(kindOf('tool')!.trustLines!({ provides: { tools: ['echo_a', 'echo_site'] } })).toEqual(['It adds the agent tools: echo_a, echo_site.']);
  });

  it('a tool the code registers but `provides.tools` does not list is refused with words', async () => {
    tool('toy-bad', ['one'], code(reg('one'), reg('two')));
    expect(modOf(await load(), 'toy-bad').problems.join(' ')).toMatch(/`provides.tools` does not list the tool "two"/);
  });

  it.each([['Read', 'Reins already has'], ['Bash', 'Reins already has'], ['reins_find', 'Reins already has'], ['reins_call', 'Reins already has'], ['mcp__x', 'only an MCP server may use']])(
    'a tool named %s is refused in the manifest',
    async (name, words) => {
      tool('toy-bad', [name], code(reg(name)));
      const mod = modOf(await load(), 'toy-bad');
      expect(mod.problems.join(' ')).toContain(words);
      expect(mod.problems.join(' ')).toContain(`\`${name}\``);
    },
  );

  it('a tool mod needs code and a list of tools; bad names and bad triggers are refused', async () => {
    h.writeMod('toy-nocode', { reins: 1, id: 'toy-nocode', kind: 'tool', version: '1.0.0', label: 'x', order: 1, provides: { tools: ['one'] } });
    tool('toy-empty', [], code());
    tool('toy-name', ['1bad'], code(reg('1bad')));
    tool('toy-trig', ['one'], code(reg('one')), { triggers: { other: ['a'], one: 'not a list' } });
    const mods = await load();
    expect(modOf(mods, 'toy-nocode').problems.join(' ')).toContain('needs code');
    expect(modOf(mods, 'toy-empty').problems.join(' ')).toContain('`provides.tools` lists nothing');
    expect(modOf(mods, 'toy-name').problems.join(' ')).toContain('`provides.tools` must be a list of at most 50 names');
    const trig = modOf(mods, 'toy-trig').problems.join(' ');
    expect(trig).toContain('`triggers.other` is not in `provides.tools`');
    expect(trig).toContain('`triggers` must be a list of 1 to 20');
  });

  it('`provides.tools` on a block mod is refused', () => {
    const why = kindOf('step')!.validate({ reins: 1, id: 'toy-blk', kind: 'step', main: 'index.js', order: 1, provides: { steps: ['k'], tools: ['t'] } }, { id: 'toy-blk', registry: new Registry() });
    expect(why.join(' ')).toContain('`provides.tools` is not something a step mod can add');
  });

  it('registerTool from a mod of another kind is refused', async () => {
    h.writeMod('toy-cond', { reins: 1, id: 'toy-cond', kind: 'condition', version: '1.0.0', label: 'c', main: 'index.js', order: 1, provides: { conditions: ['toyc'] } }, { 'index.js': code(reg('toyc')) });
    expect(modOf(await load(), 'toy-cond').problems.join(' ')).toContain('`registerTool` is for tool, scheduler and channel mods; this is a test mod');
  });

  it('a second mod that registers a taken tool name is refused, naming both mods', async () => {
    bundle('toy-tool');
    tool('toy-two', ['echo_a'], code(reg('echo_a')));
    const mods = await load();
    const why = modOf(mods, 'toy-two').problems.join(' ');
    expect(why).toContain('`toy-two` cannot add the tool `echo_a`: the mod `toy-tool` already has it.');
    expect(mods.registry.get<RegisteredTool>('tool-impl', 'echo_a')!.mod).toBe('toy-tool');
  });

  it('a user mod with the id of the bundled one replaces its tools; it cannot take another mod\'s tool', async () => {
    bundle('toy-tool', 'toy-tool-extra');
    tool('toy-tool', ['echo_a'], code(reg('echo_a')));
    const mods = await load();
    expect(modOf(mods, 'toy-tool')).toMatchObject({ source: 'user', problems: [], replaces: 'bundled' });
    expect(await mods.registry.get<RegisteredTool>('tool-impl', 'echo_a')!.run({}, {} as never)).toBe('user');
    expect(await mods.registry.get<RegisteredTool>('tool-impl', 'echo_loose')!.run({ text: 'x' }, {} as never)).toBe('loose:x');   // the bundled mod's other tools stay

    fs.rmSync(path.join(h.modsDir, 'toy-tool'), { recursive: true });
    tool('toy-tool', ['echo_ro'], code(reg('echo_ro')));   // echo_ro belongs to toy-tool-extra
    const grab = (await load()).mods.find((m) => m.id === 'toy-tool' && m.source === 'user')!;   // refused, so the built-in stays in the list too
    expect(grab.problems.join(' ')).toContain('the mod `toy-tool-extra` already has it');
  });
});

// ---- the tools in a chat

const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-tm-'))); tmps.push(d); return d; };

interface Opts { auto?: boolean; pinned?: string[]; accepts?: string[]; turn?: (text: string) => Promise<void> }
async function setup(o: Opts = {}) {
  bundle('toy-tool', 'toy-tool-extra');
  const mods = await load();
  const store = openStore(':memory:');
  store.putSetting('suggest.onMessage', true);   // W49 F1: the keyword hint is off by default
  const cwd = tmp();
  const home = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const sent: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => { sent.push(t); await o.turn?.(t); return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }),
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: (c) => findSkills({ home, cwd: c, sources: [] }),
      mcpLabels: () => [], blocks: () => [],
      tools: () => mods.registry.list<RegisteredTool>('tool-impl'),
      resultAccepts: () => o.accepts ?? [],
    },
    toolWords: (_p, t) => ({ text: `Run ${t}`, more: 0 }),
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.putSetting('autoApprove', true);
  if (o.pinned) store.putSetting('loader.pinned', o.pinned);
  const s = openSession(deps, row, true);
  const rows = () => store.readLog('s1');
  const notes = () => rows().filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
  const questions = () => rows().filter((r) => r.type === 'question').map((r) => r.data as { kind: string; prompt: string; id: string; plain?: string });
  return { s, store, mods, made, opens, sent, rows, notes, questions, cwd, home };
}
type World = Awaited<ReturnType<typeof setup>>;
const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);
const first = async (w: World, text = 'go') => { expect(w.s.message(text)).toEqual({ ok: true }); await w.s.idle(); };
const names = (o: OpenOptions) => (o.agentTools ?? []).map((t) => t.name);
/** One agent tool call as the engine makes it: the approval, then the call. */
const call = async (w: World, name: string, input: unknown) => {
  const d = await w.made[0]!.onApprove({ tool: name, input, agent: name });
  return d.behavior === 'allow' ? { d, raw: await w.opens[0]!.onAgentTool!(name, input) } : { d, raw: undefined };
};
/** The calls run inside one turn (a card needs a turn); each question that opens is answered yes. Returns what each call answered and how many cards came. */
async function inTurn(o: Opts, calls: Array<[string, unknown]>) {
  const out: string[] = [];
  const w: World = await setup({
    ...o,
    turn: async () => { for (const [name, input] of calls) { const r = await call(w, name, input); out.push(r.raw === undefined ? 'DENIED' : textOf(r.raw)); } },
  });
  expect(w.s.message('go')).toEqual({ ok: true });
  let over = false;
  void w.s.idle().then(() => { over = true; });
  for (let answered = 0; !over;) {
    await new Promise((r) => setTimeout(r, 10));
    const qs = w.questions();
    if (qs.length > answered) w.s.answer(qs[answered++]!.id, 'y');
  }
  return { w, out, cards: w.questions().length };
}

describe('a chat with tool mods', () => {
  it('a new chat has no toy tool in its tool list; they are loadable', async () => {
    const w = await setup();
    await first(w);
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
    expect(w.opens[0]!.skills).toContain('10 Reins tools');   // reins_parallel, reins_run_playbook and the eight toys
  });

  it('a pin puts the tool in the tool list, with its spec and no trigger words', async () => {
    const w = await setup({ pinned: ['tool:echo_a', 'tool:echo_loose'] });
    await first(w);
    expect(names(w.opens[0]!)).toEqual(expect.arrayContaining(['echo_a', 'echo_loose']));
    const loose = w.opens[0]!.agentTools!.find((t) => t.name === 'echo_loose')!;
    expect(loose).toEqual({ name: 'echo_loose', description: 'Echo the text back, with a gizmo word to find it by.', schema: expect.any(Object) });
  });

  it('reins_find shows the tool, and reins_call runs it', async () => {
    const w = await setup({ auto: true });
    await first(w);
    expect(textOf((await call(w, 'reins_find', { query: 'echo' })).raw!)).toContain('tool:echo_loose');
    expect(textOf((await call(w, 'reins_call', { id: 'tool:echo_a', input: { text: 'hi' } })).raw!)).toBe('a:hi');
    expect(textOf((await call(w, 'echo_a', { text: 'by name' })).raw!)).toBe('a:by name');
  });

  it('a message that holds a trigger word suggests the tool (code trigger and manifest trigger)', async () => {
    const w = await setup();
    await first(w, 'please fix the gizmo');
    expect(w.sent[0]).toMatch(/^\[Reins note, not from the user\] The installed items that best fit this message, best first\.[\s\S]*tool:echo_loose/);
    expect(w.notes().filter((n) => n.startsWith('Suggested:'))).toEqual([expect.stringMatching(/^Suggested: tool:echo_loose[,.]/)]);   // the trigger ranks it first; W52 lists up to 6
    const x = await setup();
    await first(x, 'a quietword in this one');
    expect(x.notes().filter((n) => n.startsWith('Suggested:'))).toEqual([expect.stringMatching(/^Suggested: tool:echo_quiet[,.]/)]);
    const none = await setup();
    await first(none, 'nothing to see here');
    expect(none.sent[0]).toBe('nothing to see here');
  });

  it('a call while a playbook runs answers, not the busy words', async () => {
    const w = await setup({ auto: true });
    await first(w);
    const file = path.join(w.cwd, 'w.reins.md');
    fs.writeFileSync(file, '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase one\n> One.\n');
    expect(w.s.runFile(file)).toEqual({ ok: true });
    await until(() => w.s.status() !== 'idle');
    const r = textOf((await call(w, 'echo_a', { text: 'busy' })).raw!);
    expect(r).not.toBe(BUSY_CHAT_WORDS);
    expect(r).toBe('a:busy');
  });

  it('echo_site asks one card for site a, none for a second call with a, one for b', async () => {
    const { out, cards, w } = await inTurn({}, [['echo_site', { site: 'a' }], ['echo_site', { site: 'a' }], ['echo_site', { site: 'b' }]]);
    expect(out).toEqual(['site:a', 'site:a', 'site:b']);
    expect(cards).toBe(2);
    expect(w.questions()[0]!.plain).toBe('Run echo_site');
  });

  it('a tool with no askKey asks every time', async () => {
    const { out, cards } = await inTurn({}, [['echo_a', { text: '1' }], ['echo_a', { text: '2' }]]);
    expect(out).toEqual(['a:1', 'a:2']);
    expect(cards).toBe(2);
  });

  it('a readOnly tool asks none; a quiet call asks none while another call of that tool asks', async () => {
    const ro = await inTurn({}, [['echo_ro', {}]]);
    expect(ro.out).toEqual(['ro']);
    expect(ro.cards).toBe(0);
    const q = await inTurn({}, [['echo_quiet', { action: 'list' }], ['echo_quiet', { action: 'drop' }]]);
    expect(q.out).toEqual(['quiet:list', 'quiet:drop']);
    expect(q.cards).toBe(1);
  });

  it('auto-approve asks none', async () => {
    const { out, cards } = await inTurn({ auto: true }, [['echo_site', { site: 'a' }], ['echo_a', { text: 'x' }]]);
    expect(out).toEqual(['site:a', 'a:x']);
    expect(cards).toBe(0);
  });

  it('a tool that throws gives the Not done words', async () => {
    const w = await setup({ auto: true });
    await first(w);
    expect(textOf((await call(w, 'echo_boom', {})).raw!)).toBe('Not done: echo_boom failed (it broke).');
  });

  it('a { text, media } answer keeps its media, put away by the chat', async () => {
    const w = await setup({ auto: true });
    await first(w);
    const raw = (await call(w, 'echo_media', {})).raw as { text: string; media: Array<{ name: string; mime: string; size: number }> };
    expect(raw.text).toBe('see file');
    expect(raw.media).toHaveLength(1);
    expect(raw.media[0]).toMatchObject({ name: 'toy.pdf', mime: 'application/pdf' });
    expect(fs.existsSync(path.join(w.home, 'media'))).toBe(true);
  });

  it('the run context has the folder, the chat, the settings and what the model takes', async () => {
    const w = await setup({ accepts: ['application/pdf'] });
    await first(w);
    const got = JSON.parse(textOf((await call(w, 'echo_ctx', {})).raw!));
    expect(got).toEqual({ cwd: w.cwd, sessionId: 's1', pdf: true, png: false, review: true, signal: false });
  });
});
