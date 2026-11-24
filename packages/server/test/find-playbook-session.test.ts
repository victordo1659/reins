// W15 T4: reins_find_playbook through a session and a server: never asks, denied under the fence, answers during a playbook run, the purpose of an entry.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FakeEngine, type ScriptedTurn } from '@reins/core';
import { BUSY_CHAT_WORDS, NOT_APPROVED_WORDS } from '../src/agent-tools.js';
import { DENY_AGENT } from '../src/approve-fence.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { startServer } from '../src/server.js';
import { setKey } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { cleanup, idleMachine, openQuestions, PROBE, request, rowsOf, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const FRONT = (extra = '') => `---\nreins: 1\nname: t\n${extra}budget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n`;
const find = (query: unknown) => ({ type: 'agent_tool' as const, tool: 'mcp__reins__reins_find_playbook', agent: 'reins_find_playbook', input: { query } });
const run = (name: string) => ({ type: 'agent_tool' as const, tool: 'mcp__reins__reins_run_playbook', agent: 'reins_run_playbook', input: { name } });
const turn = (...events: Array<ReturnType<typeof find> | ReturnType<typeof run>>): ScriptedTurn => ({ text: 'REINS: done', events });

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await cleanup();
});

/** A server whose chat runs the fake engine; `files` land in the chat folder. */
async function world(scripts: ScriptedTurn[][], o: { auto?: boolean; files?: Record<string, string> } = {}) {
  const dir = tmpDir();
  setKey(dir, 'claude-sub', 'sk-test-0123456789abcdef'); // a login the server finds: the chat's engine is the fake, but the send checks the provider
  const cwd = tmpDir();
  for (const [f, text] of Object.entries(o.files ?? {})) { fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }); fs.writeFileSync(path.join(cwd, f), text); }
  const store = openStore(':memory:');
  closers.push(() => { try { store.close(); } catch { /* closed */ } });
  const engines: FakeEngine[] = [];
  const results: string[] = [];
  const sent: string[] = [];
  const queue = [...scripts];
  const srv = await startServer({
    store, dir, probe: async () => PROBE, machine: idleMachine,
    makeEngine: ({ onApprove }) => {
      const f = new FakeEngine(queue.shift() ?? []);
      engines.push(f);
      return {
        id: 'fake', probe: () => f.probe(),
        open: async (opts) => {
          const s = await f.open({ ...opts, onApprove });
          return { ...s, turn: async (t) => { sent.push(t); const r = await s.turn(t); for (const e of r.events ?? []) if (e.type === 'tool_result') results.push(String(e.output)); return r; } };
        },
      };
    },
  });
  closers.push(() => srv.close());
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const id = (await api('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).json.id as string;
  if (o.auto) await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true });
  const rows = (type?: string) => rowsOf(store, id, type);
  const say = async (text: string) => {
    const n = rows('turn_ended').length;
    expect((await api('POST', `/api/sessions/${id}/message`, { text })).status).toBe(200);
    await until(() => rows('turn_ended').length > n && rows().at(-1)?.type === 'status', 30_000);
  };
  return { rows, say, results, engines, sent };
}

describe('reins_find_playbook through a chat', () => {
  for (const auto of [false, true]) {
    it(`auto-approve ${auto ? 'on' : 'off'}: it answers with no question row`, async () => {
      const w = await world([[turn(find('failing test requirement'))]], { auto });
      await w.say('what playbooks are there');
      expect(w.results).toEqual([expect.stringMatching(/^template-add-feature: /)]);
      expect(w.rows('question')).toEqual([]);
      expect(openQuestions(w.rows())).toEqual([]);
    });
  }

  it('an entry shows its purpose: a template its description, a saved one its task, else its first "> " line, cut to 160', async () => {
    const files = {
      '.reins/workflows/with-task.reins.md': `${FRONT('task: Add an endpoint with a test\n')}## phase go\n> ignored prompt\n`,
      '.reins/workflows/no-task.reins.md': `${FRONT()}## phase go\n> Rename the widget everywhere\n`,
      '.reins/workflows/longone.reins.md': `${FRONT()}## phase go\n> ${'b'.repeat(200)}\n`,
    };
    const w = await world([[turn(find('endpoint'), find('widget'), find('longone'), find('requirement'))]], { auto: true, files });
    await w.say('go');
    expect(w.results[0]).toBe('with-task: Add an endpoint with a test. Needs: nothing. Budget: none.\n\nSteps of with-task (follow them in this chat, or run it as a run with reins_run_playbook):\nignored prompt');
    expect(w.results[1].split('\n')[0]).toBe('no-task: Rename the widget everywhere. Needs: nothing. Budget: none.');
    expect(w.results[2].split('\n')[0]).toBe(`longone: ${'b'.repeat(160)}. Needs: nothing. Budget: none.`);
    expect(w.results[3]).toContain('template-add-feature: Writes one failing test at a time and the code that makes it pass, until every requirement has a test. Needs: nothing.');
  });

  it('during a playbook run it still answers, not the busy words', async () => {
    const files = { '.reins/workflows/small.reins.md': `${FRONT()}## phase go\n> do it\n` };
    const w = await world([[turn(run('small')), turn(find('small'))]], { auto: true, files });
    await w.say('go');
    expect(w.results[0]).toMatch(/^The playbook/);
    expect(w.results[1]).toMatch(/^small: /);
    expect(w.results[1]).not.toBe(BUSY_CHAT_WORDS);
  });

  it('a call with no approve step first gets the not-approved words', async () => {
    const w = await world([[{ text: 'ok' }]], { auto: true });
    await w.say('hi');
    const call = w.engines[0]!.opens[0]!.onAgentTool!;
    expect(await call('reins_find_playbook', { query: 'test' })).toBe(NOT_APPROVED_WORDS);
  });
});

describe('under a parallel fence', () => {
  it('the find tool is denied', async () => {
    const store = openStore(':memory:');
    closers.push(() => store.close());
    const t = testEngine([{}]);
    const made: Array<Parameters<MakeEngine>[0]> = [];
    const deps: SessionDeps = {
      store, dir: tmpDir(), makeEngine: (e) => { made.push(e); return t.makeEngine(e); },
      parallel: { fenced: () => true, capWords: () => undefined, approve: () => 'fence' as const },
    };
    const s = openSession(deps, store.createSession({ id: 's1', cwd: tmpDir(), engine: 'claude-sub' }), true);
    s.message('go');
    await s.idle();
    const d = await made[0]!.onApprove({ tool: 'mcp__reins__reins_find_playbook', input: { query: 'x' }, agent: 'reins_find_playbook' });
    expect(d).toEqual({ behavior: 'deny', message: DENY_AGENT.slice(2) });
  });
});

describe('a saved playbook that fits the message', () => {
  it('goes with the message once per chat, with a note row; a message it does not fit goes alone', async () => {
    const files = { '.reins/workflows/add-endpoint.reins.md': `${FRONT('task: Add a REST endpoint with a test and a changelog line\n')}## phase do\n> 1. Route in src/app.js.\n> 2. Test and changelog.\n` };
    const w = await world([[{ text: 'ok' }, { text: 'ok' }, { text: 'ok' }]], { auto: true, files });
    await w.say('Add a route listing empty columns, with a test and a changelog note.');
    expect(w.sent[0]).toMatch(/^A saved playbook may fit this job: add-endpoint\./);
    expect(w.sent[0]).toContain('1. Route in src/app.js.\n2. Test and changelog.\n\n---\n\nAdd a route listing empty columns');
    expect(w.rows('note').map((r) => (r.data as { text: string }).text)).toContain('Saved playbook add-endpoint fits this message: its steps were sent with it.');
    await w.say('Another endpoint, with a test and a changelog line.');
    expect(w.sent[1]).toBe('Another endpoint, with a test and a changelog line.');   // once per chat
    await w.say('what is the weather');
    expect(w.sent[2]).toBe('what is the weather');
  });
});
