// W38 T3: the folder's .reins/rules.json in the chat: the system slot at every engine open, a changed file, a bad file, redaction and helpers.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineSession, OpenOptions } from '@reins/core';
import { projectRules } from '../src/mods/job-rules/project.js';
import { Redactor } from '../src/secrets.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { usePack } from './pack-helper.js';

usePack();
vi.setConfig({ testTimeout: 60_000 });

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w38-')); tmps.push(d); return d; };
afterEach(async () => { await cleanup(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const rule = (id: string, ...appliesTo: string[]) => ({ id, instruction: `Do ${id}.`, appliesTo });
const write = (cwd: string, rules: unknown) => {
  fs.mkdirSync(path.join(cwd, '.reins'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.reins', 'rules.json'), JSON.stringify(rules));
};

const AGENT_STUB: NonNullable<SessionDeps['agentTools']> = {
  repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
  stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
  skills: () => [], mcpLabels: () => [], blocks: () => [],
};

/** A chat on a fake engine; `opens` is every engine open, `turns` every turn's text (`k` = which open). */
async function setup(o: { rules?: unknown; off?: boolean } = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  if (o.rules) write(cwd, o.rules);
  const opens: OpenOptions[] = [];
  const turns: Array<{ k: number; text: string }> = [];
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const inTurn: Array<() => Promise<void>> = [];
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        const k = opens.push(opts) - 1;
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (text) => { turns.push({ k, text: String(text) }); await inTurn.shift()?.(); return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = {
    store, makeEngine, dir: tmp(), env: () => ({ ...process.env }), workRules: () => 'RULES', agentTools: AGENT_STUB,
    memoryFiles: { block: () => ({ text: 'MEMORY', skipped: [] }), move: async () => undefined, apply: async () => ({ answer: 'ok', changes: [] }) },
    ...(o.off ? {} : { projectRules }),
  };
  store.putSetting('autoApprove', true);
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
  const send = async (text = 'go') => { expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  const notes = () => store.readLog('s1').filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
  const ruleNotes = () => notes().filter((t) => /project rules|rules\.json|Rules sent/i.test(t));
  return { s, cwd, opens, turns, made, inTurn, send, notes, ruleNotes };
}

describe('project rules in the chat', () => {
  it('with no rules file the open options and the message are those of a chat without the seam', async () => {
    const shape = (o: OpenOptions) => JSON.stringify([o.guidance, o.workRules, o.skills, o.memory, o.agentTools]);
    const on = await setup();
    const off = await setup({ off: true });
    await on.send('hello');
    await off.send('hello');
    expect(shape(on.opens[0]!)).toBe(shape(off.opens[0]!));
    expect(on.turns).toEqual([{ k: 0, text: 'hello' }]);
    expect(on.ruleNotes()).toEqual([]);
  });

  it('puts only the chat rules in the guidance, not in the message', async () => {
    const x = await setup({ rules: [rule('tone', 'chat'), rule('whoosh', 'Sound'), rule('files', 'helper')] });
    await x.send('hello');
    expect(x.opens[0]!.guidance).toContain('[Reins · job rules for chat]');
    expect(x.opens[0]!.guidance).toContain('- tone: Do tone.');
    expect(x.opens[0]!.guidance).not.toMatch(/whoosh|files/);
    expect(x.turns).toEqual([{ k: 0, text: 'hello' }]);
    expect(x.ruleNotes()).toEqual(['Project rules for this chat: tone (from .reins/rules.json).']);
  });

  it('adds nothing and says nothing for a file with no chat rule, also when it changes', async () => {
    const x = await setup({ rules: [rule('whoosh', 'Sound')] });
    await x.send();
    expect(x.opens[0]!.guidance).toBeUndefined();
    write(x.cwd, [rule('boom', 'Sound')]);
    await x.send();
    expect(x.opens).toHaveLength(2);
    expect(x.ruleNotes()).toEqual([]);
  });

  it('keeps the rules on a new open, and says them once', async () => {
    const x = await setup({ rules: [rule('tone', 'chat')] });
    await x.send();
    expect(x.s.settings({ model: 'opus' })).toEqual({ ok: true });
    await x.send();
    expect(x.opens).toHaveLength(2);
    expect(x.opens[1]!.guidance).toContain('- tone: Do tone.');
    expect(x.ruleNotes()).toEqual(['Project rules for this chat: tone (from .reins/rules.json).']);
  });

  it('opens a new engine when the file is made, edited or deleted, and only then', async () => {
    const x = await setup();
    await x.send('one');
    write(x.cwd, [rule('tone', 'chat')]);
    await x.send('two');
    expect(x.opens).toHaveLength(2);
    write(x.cwd, [rule('pace', 'chat')]);
    await x.send('three');
    expect(x.opens).toHaveLength(3);
    expect(x.opens[2]!.guidance).toContain('- pace: Do pace.');
    expect(x.opens[2]!.guidance).not.toContain('tone');
    await x.send('four');
    expect(x.opens).toHaveLength(3);
    fs.rmSync(path.join(x.cwd, '.reins', 'rules.json'));
    await x.send('five');
    expect(x.opens).toHaveLength(4);
    expect(x.opens[3]!.guidance).toBeUndefined();
    expect(x.turns.map((t) => t.text)).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(x.ruleNotes()).toEqual([
      'Project rules changed: tone now apply to this chat.',
      'Project rules changed: pace now apply to this chat.',
      'Project rules changed: none apply to this chat now.',
    ]);
  });

  it('tells a bad file, and does not guess its rules', async () => {
    const x = await setup({ rules: [{ id: 'tone', instruction: 'Do tone.' }] });
    await x.send();
    expect(x.opens[0]!.guidance).toContain('Tell the user; do not guess the rules.');
    expect(x.opens[0]!.guidance).not.toContain('Do tone.');
    expect(x.ruleNotes()).toEqual(['.reins/rules.json was not used: Invalid or duplicate rule in .reins/rules.json. Each rule needs an id, instruction and appliesTo.']);
  });

  it('gives each helper the helper rules in front of its task, and says which', async () => {
    const x = await setup({ rules: [rule('tone', 'chat'), rule('files', 'helper')] });
    x.inTurn.push(async () => {
      const input = { tasks: [{ name: 'a', prompt: 'Read a.' }, { name: 'b', prompt: 'Read b.' }] };
      expect((await x.made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' })).behavior).toBe('allow');
      await x.opens[0]!.onAgentTool!('reins_helpers', input);
    });
    await x.send();
    const kids = x.turns.filter((t) => t.k > 0);
    expect(kids).toHaveLength(2);
    for (const t of kids) {
      expect(t.text).toMatch(/^\[Reins · job rules for helper\][\s\S]*- files: Do files\.\n\n---\n\n/);
      expect(t.text).not.toContain('tone');
    }
    expect(x.notes().filter((n) => n.includes('started'))).toEqual(['Helper 1 (a) started. Rules sent (files).', 'Helper 2 (b) started. Rules sent (files).']);
  });

  it('hides a saved key in the rules the server sends', async () => {
    const KEY = 'sk-w38-secret-0123456789abcdef';
    const redactor = new Redactor({ home: tmpDir(), env: { MY_KEY: KEY }, keyEnvNames: () => ['MY_KEY'] });
    const w = await bootLoop([{ text: 'ok' }], { redactor });
    write(w.cwd, [{ id: 'login', instruction: `Log in with ${KEY} first.`, appliesTo: ['chat'] }]);
    const id = await w.session();
    await w.say(id, 'go');
    await until(() => w.rows(id, 'turn_ended').length === 1, 45_000);   // a real server: over 20 s under load
    const sent = JSON.stringify(w.fake.requests.map((r) => r.body));
    expect(sent).toContain('- login: Log in with ');
    expect(sent).not.toContain(KEY);
  });
});
