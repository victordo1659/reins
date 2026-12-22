// W13 T6: the agent's three tools through a session and a server, with the fake engine's agent_tool step (spec 7, cases 1 to 14).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FakeEngine, type ScriptedTurn } from '@reins/core';
import { BUSY_CHAT_WORDS, DIRTY_WORDS, NOT_APPROVED_WORDS, NOT_GIT_WORDS, NO_COMMIT_WORDS, SPEND_UNKNOWN_WORDS, copyFilesTo, countWords, filesDirOf, noFilesWords, overlapWords, savedFiles } from '../src/agent-tools.js';
import { DENY_AGENT } from '../src/approve-fence.js';
import { shaOf } from '../src/skill-undo.js';
import { Redactor, KEY_IN_SKILL, setKey } from '../src/secrets.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { startServer } from '../src/server.js';
import { KEY_IN_IDENTITY, openStore } from '../src/store.js';
import { askedQuestion, cleanup, idleMachine, openQuestions, PROBE, request, rowsOf, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 90_000 });

const KEY = 'sk-test-key-value-12345';
const FRONT = (usd?: number, name = 't') => `---\nreins: 1\nname: ${name}\nbudget: { ${usd !== undefined ? `usd: ${usd}, ` : ''}turns: 30, minutes: 30 }\nalways: []\n---\n\n`;
const PLAY = (usd?: number) => `${FRONT(usd)}## phase go\n> do it\n`;
const SUB = `${FRONT(2)}## subagent research\n> Look.\n`;
const BUSY = 'A job is already running in this repo.';

const step = (agent: string, input: unknown) => ({ type: 'agent_tool' as const, tool: agent, agent, input });
const turn = (...events: ReturnType<typeof step>[]): ScriptedTurn => ({ text: 'REINS: done', events });
const five = (over: Record<string, unknown> = {}) => [1, 2, 3, 4, 5].map((i) => ({ name: `lib${i}`, prompt: `Build lib${i}.`, files: [`lib${i}/**`], ...(i === 1 ? over : {}) }));
const par = (tasks: unknown = five()) => step('reins_parallel', { tasks });

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

interface RepoOpts { git?: boolean; commit?: boolean; dirty?: boolean; files?: Record<string, string> }
function repoWith(o: RepoOpts = {}) {
  const repo = path.join(tmpDir(), 'repo');
  fs.mkdirSync(repo);
  if (o.git === false) return repo;
  g(repo, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  for (const [f, text] of Object.entries(o.files ?? {})) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), text); }
  if (o.commit !== false) { g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init'); }
  if (o.dirty) fs.appendFileSync(path.join(repo, 'a.txt'), 'more\n');
  return repo;
}

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await cleanup();
});

/** A server whose chats run the fake engine. The first engine made is the chat's, the next ones are task sessions' (`scripts` in order). */
async function world(scripts: ScriptedTurn[][], o: RepoOpts & { redactor?: Redactor; auto?: boolean; cap?: number; home?: Record<string, string> } = {}) {
  const dir = tmpDir();
  for (const [f, text] of Object.entries(o.home ?? {})) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }   // files of the Reins home
  setKey(dir, 'claude-sub', 'sk-test-0123456789abcdef'); // a login the server finds: the chat's engine is the fake, but the send checks the provider
  const repo = repoWith(o);
  const store = openStore(':memory:');
  closers.push(() => { try { store.close(); } catch { /* closed */ } });
  const engines: FakeEngine[] = [];
  const decisions: Array<{ agent: string | undefined; behavior: string; message?: string | undefined }> = [];
  const results: Array<{ output: unknown; error?: true | undefined }> = [];
  const queue = [...scripts];
  const srv = await startServer({
    store, dir, probe: async () => PROBE, machine: idleMachine, ...(o.redactor ? { redactor: o.redactor } : {}),
    makeEngine: ({ onApprove }) => {
      const f = new FakeEngine(queue.shift() ?? []);
      engines.push(f);
      return {
        id: 'fake', probe: () => f.probe(),
        open: async (opts) => {
          const s = await f.open({ ...opts, onApprove: async (r) => { const d = await onApprove(r); decisions.push({ agent: r.agent, behavior: d.behavior, message: d.message }); return d; } });
          return { ...s, turn: async (t) => { const r = await s.turn(t); for (const e of r.events ?? []) if (e.type === 'tool_result') results.push({ output: e.output, error: e.error }); return r; } };
        },
      };
    },
  });
  closers.push(() => srv.close());
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const made = await api('POST', '/api/sessions', { cwd: repo, engine: 'claude-sub' });
  const id = made.json.id as string;
  if (o.auto) await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true });
  if (o.cap !== undefined) await api('POST', `/api/sessions/${id}/settings`, { capUsd: o.cap });
  const rows = (type?: string) => rowsOf(store, id, type);
  const ends = () => rows('turn_ended').length;
  const idle = () => { const l = rows().at(-1); return l?.type === 'status' && (l.data as { status?: string }).status === 'idle'; };
  /** Sends a message and waits until the chat is idle again. */
  const say = async (text: string) => {
    const n = ends();
    expect((await api('POST', `/api/sessions/${id}/message`, { text })).status).toBe(200);
    await until(() => ends() > n && idle(), 60_000);   // as inPhase: a turn that opens a git run takes 30 s+ on a busy Windows laptop
  };
  const run = () => store.listParallel()[0];
  const inPhase = (...p: string[]) => until(() => p.includes(run()?.phase ?? ''), 60_000);
  const words = () => results.map((r) => String(r.output));
  const set = (b: unknown) => api('POST', `/api/sessions/${id}/settings`, b);
  const card = (kind: string) => api('POST', `/api/sessions/${id}/card`, { text: '', kind });
  return { srv, store, api, id, repo, dir, engines, decisions, results, rows, say, run, inPhase, words, set, card };
}

describe('the agent tools', () => {
  it('1: auto-approve on starts five fenced tasks at once, no question row, a note row with the run', async () => {
    const w = await world([[turn(par())]], { auto: true });
    await w.say('Build five libs, each in its own folder.');
    expect(openQuestions(w.rows())).toEqual([]);
    expect(w.rows('question')).toEqual([]);
    await w.inPhase('running');
    const run = w.run()!;
    expect(run.approve).toBe('fence');
    expect(run.capUsd).toBeUndefined();   // no cap was set for the chat, so nothing is refused or limited for money
    expect(run.tasks).toHaveLength(5);
    for (const t of run.job!.tasks) {
      expect(t.prompt).toContain('The whole job, for context:');
      expect(t.prompt!.endsWith('Build five libs, each in its own folder.')).toBe(true);
    }
    expect(w.rows('note').some((r) => (r.data as { run?: string }).run === run.id)).toBe(true);
    expect(w.words()[0]).toMatch(/^Started 5 tasks in parallel \(run \w+\)/);
  });

  it('2: auto-approve off asks one tool question with the names, the cap and the spend; no means no run, yes starts it', async () => {
    const w = await world([[turn(par())]], { cap: 5 });
    await w.api('POST', `/api/sessions/${w.id}/message`, { text: 'go' });
    const q = await askedQuestion(w.store, w.id, 'tool');
    expect(q.plain).toContain('lib1, lib2, lib3, lib4, lib5');
    expect(q.plain).toContain('Up to $5 in all.');
    expect(q.plain).toContain('This chat has spent');
    expect(openQuestions(w.rows())).toHaveLength(1);
    await w.api('POST', `/api/sessions/${w.id}/answer`, { questionId: q.id, answer: 'n' });
    await until(() => w.rows('turn_ended').length === 1, 30_000);
    expect(w.store.listParallel()).toEqual([]);
    expect(w.decisions.map((d) => d.behavior)).toEqual(['deny']);
    const y = await world([[turn(par())]], { cap: 5 });
    await y.api('POST', `/api/sessions/${y.id}/message`, { text: 'go' });
    await y.api('POST', `/api/sessions/${y.id}/answer`, { questionId: (await askedQuestion(y.store, y.id, 'tool')).id, answer: 'y' });
    await y.inPhase('running');
    expect(y.run()!.capUsd).toBeCloseTo(5, 5);
  });

  it('3: the chat fence (reins ask --yes) says yes with no question; a task session has no tools and its step gets DENY_AGENT', async () => {
    const w = await world([[turn(par())]], { auto: true });
    await w.say('go');
    expect(w.engines[0]!.opens[0]!.onAgentTool).toBeTypeOf('function');
    expect(w.engines[0]!.opens[0]!.guidance).toContain('Do not ask the user in the chat');
    const fenced = await world([[turn(par())]]);
    await fenced.set({ approve: 'fence' });
    await fenced.say('go');
    expect(fenced.decisions).toEqual([{ agent: 'reins_parallel', behavior: 'allow' }]);
    expect(fenced.rows().filter((r) => r.type === 'question')).toEqual([]);
    await until(() => fenced.store.listParallel().length === 1, 30_000);
    expect(fenced.store.listParallel()[0]!.approve).toBe('fence');
    const sub = await world([[turn(par())], ...[1, 2, 3, 4, 5].map(() => [turn(par())])], { auto: true });
    await sub.say('go');
    await sub.inPhase('running');
    await until(() => sub.decisions.length === 6, 30_000);
    expect(sub.decisions.slice(1).every((d) => d.behavior === 'deny' && d.message === DENY_AGENT.slice(2))).toBe(true);
    for (const e of sub.engines.slice(1)) {
      expect(e.opens[0]!.onAgentTool).toBeUndefined();
      expect(e.opens[0]!.guidance).toBeUndefined();
    }
  }, 240_000);   // three chats, each a git repo: about 160 s on a busy Windows laptop

  it('4: overlap, count and no files are refused in words and start nothing', async () => {
    const tasks = five();
    const over = tasks.map((t, i) => (i === 0 ? { ...t, files: ['app/**'] } : i === 1 ? { ...t, files: ['app/main.ts'] } : t));
    const none = tasks.map((t, i) => (i === 2 ? { ...t, files: [] } : t));
    const w = await world([[turn(par(over)), turn(par(tasks.slice(0, 2))), turn(par(none))]], { auto: true });
    await w.say('a');
    await w.say('b');
    await w.say('c');
    expect(w.words()).toEqual([overlapWords('lib1', 'lib2', 'app/**', 'app/main.ts'), countWords(2), noFilesWords('lib3')]);
    expect(w.store.listParallel()).toEqual([]);
  });

  it('5: a cap with no room or an unknown spend refuses; a playbook over the money left is refused', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let reached = false;
    const room = await world([[{ text: 'ok', cost: 0.6 }, { ...turn(par()), hold: () => { reached = true; return gate; } }]], { auto: true, cap: 1 });
    await room.say('one');
    await room.api('POST', `/api/sessions/${room.id}/message`, { text: 'two' });
    await until(() => reached, 30_000);   // the turn is in flight, past the chat limit's check
    await room.set({ capUsd: 0.5 });
    release();
    await until(() => room.rows('turn_ended').length === 2, 30_000);
    expect(room.words()[0]).toMatch(/spending limit has \$0 left/);
    expect(room.store.listParallel()).toEqual([]);
    const unknown = await world([[{ text: 'ok', unknownCost: true }, turn(par())]], { auto: true, cap: 5 });
    await unknown.say('one');
    await unknown.say('two');
    expect(unknown.words()).toEqual([SPEND_UNKNOWN_WORDS]);
    const files = { '.reins/workflows/big.reins.md': PLAY(6), '.reins/workflows/small.reins.md': PLAY(1) };
    const pb = await world([[turn(step('reins_run_playbook', { name: 'big' }))]], { auto: true, cap: 2, files });
    await pb.say('go');
    const opened = pb.engines[0]!.opens[0]!;
    expect(opened.skills).toMatch(/^Installed here: .*\d+ playbooks/);   // the prompt holds a count, and (W52) the names block holds the playbook names
    expect(opened.skills).toContain('small');
    expect(opened.guidance ?? '').not.toContain('Playbooks you can run here');
    expect(pb.words()).toEqual([expect.stringMatching(/spending limit has \$2 left, and this needs up to \$6/)]);
    expect(pb.rows('message').filter((r) => (r.data as { template?: string }).template !== undefined)).toEqual([]);
  });

  it('6: not git, no commit, dirty, a key in a prompt or a name, and a 409 from start: words, no run', async () => {
    const plain = await world([[turn(par())]], { auto: true, git: false });
    await plain.say('go');
    expect(plain.words()).toEqual([NOT_GIT_WORDS]);
    const none = await world([[turn(par())]], { auto: true, commit: false });
    await none.say('go');
    expect(none.words()).toEqual([NO_COMMIT_WORDS]);
    const dirty = await world([[turn(par())]], { auto: true, dirty: true });
    await dirty.say('go');
    expect(dirty.words()).toEqual([DIRTY_WORDS]);
    const redactor = new Redactor({ home: tmpDir(), env: { MY_KEY: KEY }, keyEnvNames: () => ['MY_KEY'] });
    const inPrompt = await world([[turn(par(five({ prompt: `use ${KEY}` })))]], { auto: true, redactor });
    await inPrompt.say('go');
    expect(inPrompt.words()).toEqual([KEY_IN_IDENTITY]);
    const inName = await world([[turn(par(five({ name: KEY })))]], { redactor });
    await inName.api('POST', `/api/sessions/${inName.id}/message`, { text: 'go' });
    const q = await askedQuestion(inName.store, inName.id, 'tool');
    expect(JSON.stringify(q)).not.toContain(KEY);
    await inName.api('POST', `/api/sessions/${inName.id}/answer`, { questionId: q.id, answer: 'y' });
    await until(() => inName.rows('turn_ended').length === 1, 30_000);
    expect(inName.words()).toEqual([KEY_IN_IDENTITY]);
    expect(JSON.stringify(inName.rows())).not.toContain(KEY);
    for (const x of [plain, none, dirty, inPrompt, inName]) expect(x.store.listParallel()).toEqual([]);
  });

  it('6b: a 409 from start (the tree changed after the preview) answers the dirty words', async () => {
    const store = openStore(':memory:');
    closers.push(() => store.close());
    const f = new FakeEngine([turn(par())]);
    const out: string[] = [];
    const cwd = repoWith();
    const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
    store.putSetting('autoApprove', true);
    const agentTools: NonNullable<SessionDeps['agentTools']> = {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: { dirty: [] } }),
      start: async () => ({ status: 409, body: { error: 'The working tree is not clean; commit or stash first:\n M a.txt' } }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      mcpLabels: () => [], blocks: () => [],
    };
    const s = openSession({
      store, dir: tmpDir(), agentTools,
      makeEngine: ({ onApprove }) => ({
        id: 'fake', probe: () => f.probe(),
        open: async (o) => {
          const x = await f.open({ ...o, onApprove });
          return { ...x, turn: async (t) => { const r = await x.turn(t); for (const e of r.events ?? []) if (e.type === 'tool_result') out.push(String(e.output)); return r; } };
        },
      }),
    }, row, true);
    expect(s.message('go')).toEqual({ ok: true });
    await until(() => out.length === 1, 30_000);
    expect(out).toEqual([DIRTY_WORDS]);
    expect(store.listParallel()).toEqual([]);
  });

  it('7: a second call while the run is open is refused with the busy words', async () => {
    const w = await world([[turn(par()), turn(par()), turn(par())]], { auto: true });
    await w.say('one');
    await w.inPhase('running');
    await w.say('two');
    expect(w.words()[1]).toBe(BUSY);
    w.store.patchParallel(w.run()!.id, { phase: 'merging' });
    await w.say('three');
    expect(w.words()[2]).toBe(BUSY);
    expect(w.store.listParallel()).toHaveLength(1);
  });

  it('8: a playbook starts after the turn in the same worker, with no idle row between; an unknown name lists the ids; a stop means it never starts', async () => {
    const files = { '.reins/workflows/small.reins.md': PLAY(1) };
    const w = await world([[turn(step('reins_run_playbook', { name: 'template-fix-tests', task: 'fix it' }))]], { auto: true, cap: 4, files });
    expect((await w.api('PUT', '/api/check', { cwd: w.repo, command: `"${process.execPath}" -e 0` })).status).toBe(200);
    await w.set({ capUsd: 4 });
    await w.api('POST', `/api/sessions/${w.id}/message`, { text: 'fix the tests' });
    await until(() => w.rows('message').some((r) => (r.data as { template?: string }).template !== undefined), 30_000);
    const all = w.rows();
    const first = all.findIndex((r) => r.type === 'turn_ended');
    const tpl = all.findIndex((r) => r.type === 'message' && (r.data as { template?: string }).template !== undefined);
    expect(first).toBeGreaterThan(-1);
    expect(tpl).toBeGreaterThan(first);
    expect(all.slice(first, tpl).some((r) => r.type === 'status' && (r.data as { status: string }).status === 'idle')).toBe(false);
    expect((all[tpl]!.data as { text: string }).text).toBe('fix it');
    expect(w.words()[0]).toMatch(/^The playbook "[^"]+" starts when you end this turn\./);
    await until(() => w.rows('turn_ended').length >= 1 && w.rows().at(-1)?.type === 'status' && (w.rows().at(-1)!.data as { status: string }).status === 'idle', 60_000);
    const u = await world([[turn(step('reins_run_playbook', { name: 'nope' }))]], { auto: true, files });
    await u.say('go');
    expect(u.words()).toEqual([expect.stringMatching(/^There is no playbook "nope"\. Find one with reins_find, kind playbook\.$/)]);
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const s = await world([[{ ...turn(step('reins_run_playbook', { name: 'small' })), hold: () => gate }]], { auto: true, files });
    await s.api('POST', `/api/sessions/${s.id}/message`, { text: 'go' });
    await until(() => s.rows('message').length === 1 && s.engines[0] !== undefined, 30_000);
    expect((await s.card('stop')).status).toBe(200);
    release();
    await until(() => s.rows('turn_ended').length + s.rows('turn_failed').length >= 1 || s.rows().at(-1)?.type === 'status', 30_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(s.rows('run_started')).toEqual([]);
    // W58: the promise that was dropped is said.
    await until(() => s.rows('note').some((r) => /^The playbook "small" did not start, because the reply /.test((r.data as { text: string }).text)), 30_000);
  });

  it.each([['runs after it, as after a plain turn', false], ['is said when that turn fails', true]] as const)('W58 F1: a playbook asked for in a turn made from queued cards %s', async (_name, fails) => {
    /** A turn that waits for `release`; `reached` says it is in flight, so a card sent now is queued for the next turn. */
    const held = () => {
      let release = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      const h = { reached: false, release: () => release(), hold: () => { h.reached = true; return gate; } };
      return h;
    };
    const one = held();
    const two = held();
    const files = { '.reins/workflows/small.reins.md': PLAY(1) };
    // A card sent during the last step of a run is left over: a turn is made from it, and that turn asks for the playbook. To fail after that
    // ask, a second card makes one more turn that throws.
    const w = await world([[{ text: 'REINS: done', hold: one.hold }, { ...turn(step('reins_run_playbook', { name: 'small' })), ...(fails ? { hold: two.hold } : {}) }, fails ? { text: '', reject: 'boom' } : { text: 'REINS: done' }]], { auto: true, files });
    const send = async () => expect((await w.api('POST', `/api/sessions/${w.id}/card`, { text: 'more', kind: 'steer' })).status).toBe(200);
    const started = await w.api('POST', `/api/sessions/${w.id}/run`, { path: path.join(w.repo, '.reins/workflows/small.reins.md') });
    expect(started.status, started.text).toBe(200);
    await until(() => one.reached, 30_000);
    await send();
    one.release();
    if (fails) {
      await until(() => two.reached, 30_000);
      await send();
      two.release();
      await until(() => w.rows('note').some((r) => (r.data as { text: string }).text === 'The playbook "small" did not start, because the reply failed.'), 30_000);
    } else await until(() => w.rows('run_finished').length === 2, 60_000);
  });

  it('8b: a saved playbook asks to trust its commands with auto-approve off, and is answered with it on', async () => {
    const files = { '.reins/workflows/small.reins.md': `${PLAY(1)}\n## run ok\n$ node -e 0\n` };
    const off = await world([[turn(step('reins_run_playbook', { name: 'small' }))]], { files });
    await off.api('POST', `/api/sessions/${off.id}/message`, { text: 'go' });
    await off.api('POST', `/api/sessions/${off.id}/answer`, { questionId: (await askedQuestion(off.store, off.id, 'tool')).id, answer: 'y' });
    const trust = await askedQuestion(off.store, off.id, 'trust');
    await off.api('POST', `/api/sessions/${off.id}/answer`, { questionId: trust.id, answer: 'y' });
    await until(() => off.rows('run_started').length === 1, 30_000);
    const on = await world([[turn(step('reins_run_playbook', { name: 'small' }))]], { files, auto: true });
    await on.api('POST', `/api/sessions/${on.id}/message`, { text: 'go' });
    await until(() => on.rows('run_started').length === 1, 30_000);
    expect(on.rows('question').filter((r) => (r.data as { kind: string }).kind === 'tool')).toEqual([]);
  });

  it('8c: a skill folder with playbook.reins.md runs with reins_run_playbook; its scripts come as temp paths and SKILL.md does not', async () => {
    const skill = (extra = '') => `---\nname: csv\ndescription: Make the sales report from a CSV file\n${extra}---\nRun scripts/run.py.\n`;
    const home = { 'skills/csv/SKILL.md': skill(), 'skills/csv/playbook.reins.md': PLAY(1), 'skills/csv/scripts/run.py': 'print(1)\n' };
    const w = await world([[turn(step('reins_run_playbook', { name: 'csv' }))]], { auto: true, home });
    await w.say('make the sales report');
    const out = w.words()[0]!;
    expect(out).toMatch(/^The playbook "csv" starts when you end this turn\./);
    expect(out).toMatch(/reins-playbooks-[^\n]*run\.py/);
    expect(out).not.toMatch(/SKILL\.md|playbook\.reins\.md/);
    await until(() => w.rows('run_started').length === 1, 30_000);
    // one item for the agent: the counts line has one more playbook than a home with no such skill, and no skill
    const plain = await world([[{ text: 'ok' }]], { auto: true });
    await plain.say('hello');
    const n = (s: string | undefined) => Number(/(\d+) playbooks?/.exec(s ?? '')?.[1]);
    expect(n(w.engines[0]!.opens[0]!.skills)).toBe(n(plain.engines[0]!.opens[0]!.skills) + 1);
    const k = (s: string | undefined) => Number(/(\d+) skills?/.exec(s ?? '')?.[1]);   // the bundled media skills count in both; the playbook adds none
    expect(k(w.engines[0]!.opens[0]!.skills)).toBe(k(plain.engines[0]!.opens[0]!.skills));
    // a skill with disable-model-invocation is no playbook for the agent
    const hidden = await world([[turn(step('reins_run_playbook', { name: 'csv' }))]], { auto: true, home: { ...home, 'skills/csv/SKILL.md': skill('disable-model-invocation: true\n') } });
    await hidden.say('make the sales report');
    expect(hidden.words()).toEqual([expect.stringMatching(/^There is no playbook "csv"\./)]);
    expect(n(hidden.engines[0]!.opens[0]!.skills)).toBe(n(plain.engines[0]!.opens[0]!.skills));
  });

  it('8d: the files of a skill folder leave out its top SKILL.md and playbook.reins.md; a plain .files folder is unchanged', () => {
    const root = tmpDir();
    const skill = path.join(root, 'csv');
    for (const [f, text] of Object.entries({ 'SKILL.md': 's', 'playbook.reins.md': 'p', 'scripts/run.py': 'r', 'references/SKILL.md': 'deep' })) {
      fs.mkdirSync(path.dirname(path.join(skill, f)), { recursive: true });
      fs.writeFileSync(path.join(skill, f), text);
    }
    const play = path.join(skill, 'playbook.reins.md');
    const rel = (list: string[], base: string) => list.map((f) => path.relative(base, f).split(path.sep).join('/'));
    expect(filesDirOf(play)).toBe(skill);
    expect(rel(savedFiles(play), skill)).toEqual(['references/SKILL.md', 'scripts/run.py']);
    const dest = path.join(root, 'copy');
    expect(rel(copyFilesTo(play, dest), dest)).toEqual(['references/SKILL.md', 'scripts/run.py']);
    // the old form: <name>.files next to <name>.reins.md
    const old = path.join(root, 'old.reins.md');
    fs.mkdirSync(path.join(root, 'old.files'));
    fs.writeFileSync(path.join(root, 'old.files', 'SKILL.md'), 'kept');
    fs.writeFileSync(path.join(root, 'old.files', 'a.py'), 'a');
    expect(filesDirOf(old)).toBe(path.join(root, 'old.files'));
    expect(rel(savedFiles(old), path.join(root, 'old.files'))).toEqual(['a.py', 'SKILL.md']);
  });

  const CSV = '---\nname: csv\ndescription: Read CSV files.\n---\n\nStep one.\nStep two.\n';
  const skill = (input: Record<string, unknown>) => turn(step('reins_skill', input));
  const made = { action: 'create', name: 'my-skill', description: 'Does a thing.', text: 'Do it like this.' };

  it('9: reins_skill create saves into <dir>/skills, logs one note row with the skill, and refuses a key and a taken name', async () => {
    const redactor = new Redactor({ home: tmpDir(), env: { MY_KEY: KEY }, keyEnvNames: () => ['MY_KEY'] });
    const w = await world([[skill(made), skill({ ...made, name: 'other', text: `x ${KEY}` }), skill(made), skill({ ...made, action: 'patch' })]], { auto: true, redactor });
    for (const m of ['a', 'b', 'c', 'd']) await w.say(m);
    const out = w.words();
    expect(out[0]).toBe(`Saved the skill my-skill (create). It is in ${path.join(w.dir, 'skills', 'my-skill')}.`);
    expect(out[1]).toBe(KEY_IN_SKILL);
    expect(out[2]).toContain('named my-skill exists');
    expect(out[3]).toContain('old_text');
    expect(fs.readdirSync(path.join(w.dir, 'skills'))).toEqual(['my-skill']);
    expect(fs.readFileSync(path.join(w.dir, 'skills', 'my-skill', 'SKILL.md'), 'utf8')).toContain('Do it like this.');
    // (a note about a default pin that is not installed, such as web_search before its mod, is not a skill note)
    expect(w.rows('note').map((r) => r.data).filter((d) => (d as { skill?: string }).skill)).toEqual([expect.objectContaining({ skill: 'my-skill', action: 'create', file: 'SKILL.md', dir: path.join(w.dir, 'skills', 'my-skill') })]);
    expect(w.rows('question')).toEqual([]);
    expect(JSON.stringify(w.rows())).not.toContain(KEY);
  });

  it('9b: with auto-approve off one card asks; no saves nothing, yes saves', async () => {
    const w = await world([[skill(made), skill(made)]]);
    await w.api('POST', `/api/sessions/${w.id}/message`, { text: 'go' });
    const q = await askedQuestion(w.store, w.id, 'tool');
    expect(q.plain).toContain('Save to the skill my-skill (create).');
    await w.api('POST', `/api/sessions/${w.id}/answer`, { questionId: q.id, answer: 'n' });
    await until(() => w.rows('turn_ended').length === 1, 30_000);
    expect(fs.existsSync(path.join(w.dir, 'skills'))).toBe(false);
    expect(w.rows('note').filter((r) => (r.data as { skill?: string }).skill)).toEqual([]);
    await w.api('POST', `/api/sessions/${w.id}/message`, { text: 'again' });
    const q2 = await askedQuestion(w.store, w.id, 'tool');
    await w.api('POST', `/api/sessions/${w.id}/answer`, { questionId: q2.id, answer: 'y' });
    await until(() => fs.existsSync(path.join(w.dir, 'skills', 'my-skill', 'SKILL.md')), 30_000);
  });

  it('9c: a patch of a home skill changes the file, and its note row names the file and a backup of the old bytes (a project skill is refused)', async () => {
    const files = { '.agents/skills/proj/SKILL.md': '---\nname: proj\ndescription: P.\n---\n\nbody\n' };
    const w = await world([[skill({ action: 'patch', name: 'csv', old_text: 'Step two.', text: 'Step two, then step three.' }), skill({ action: 'patch', name: 'proj', old_text: 'body', text: 'x' })]], { auto: true, home: { 'skills/csv/SKILL.md': CSV }, files });
    await w.say('a');
    await w.say('b');
    expect(w.words()[0]).toContain('Saved the skill csv (patch)');
    expect(w.words()[1]).not.toMatch(/^Saved/);
    expect(fs.readFileSync(path.join(w.dir, 'skills', 'csv', 'SKILL.md'), 'utf8')).toContain('Step two, then step three.');
    const row = w.rows('note').map((r) => r.data as { skill?: string; backup?: string; file?: string; action?: string }).filter((d) => d.skill);
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ skill: 'csv', action: 'patch', file: 'SKILL.md' });
    expect(fs.readFileSync(row[0]!.backup!, 'utf8')).toBe(CSV);
    expect((row[0] as { sha?: string; by?: string }).sha).toBe(shaOf(fs.readFileSync(path.join(w.dir, 'skills', 'csv', 'SKILL.md'))));   // what Undo checks the file against
    expect((row[0] as { by?: string }).by).toBeUndefined();   // a chat save, not the review's
    expect(fs.readFileSync(path.join(w.repo, '.agents/skills/proj/SKILL.md'), 'utf8')).toContain('body');
  });

  it('9d: reins_skill works while a playbook run holds the chat (not the busy words)', async () => {
    const files = { '.reins/workflows/small.reins.md': PLAY(1) };
    const w = await world([[turn(step('reins_run_playbook', { name: 'small' })), skill(made)]], { auto: true, files });
    await w.say('go');
    expect(w.words()[1]).toContain('Saved the skill my-skill (create)');
    expect(w.words()).not.toContain(BUSY_CHAT_WORDS);
  });
  it('10: Stop at idle stops the attached run: running and merging', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const held: ScriptedTurn[] = [{ text: 'REINS: done', hold: () => gate }];
    const w = await world([[turn(par())], held, held, held, held, held], { auto: true });
    await w.say('go');
    await w.inPhase('running');
    await until(() => w.engines.length === 6 && w.engines.slice(1).every((e) => e.receivedTexts.length === 1), 30_000);
    expect(w.rows().at(-1)).toMatchObject({ type: 'status', data: { status: 'idle' } });
    const ok = await w.card('stop');
    expect(ok.status).toBe(200);
    await until(() => w.engines.slice(1).every((e) => e.interrupts >= 1), 30_000);
    expect(w.run()!.job!.halted).toBe(true);
    release();
    const m = await world([[turn(par())], held, held, held, held, held], { auto: true });
    await m.say('go');
    await m.inPhase('running');
    m.store.patchParallel(m.run()!.id, { phase: 'merging' });
    expect((await m.card('stop')).status).toBe(200);
    expect(m.run()!.job!.halted).toBe(true);
    const none = await world([[]], { auto: true });
    expect((await none.card('stop')).status).toBe(409);
  });

  it('10b: the tasks run on the chat\'s own provider, model and effort, not the default', async () => {
    const w = await world([[turn(par())]], { auto: true });
    w.store.updateSession(w.id, { model: 'claude-haiku-5-5', effort: 'low' });
    await w.say('go');
    await w.inPhase('running');
    const tasks = w.store.listSessions().filter((x) => x.title?.startsWith('parallel: '));
    expect(tasks.length).toBe(5);
    for (const x of tasks) expect([x.engine, x.model, x.effort]).toEqual(['claude-sub', 'claude-haiku-5-5', 'low']);
  });

  it('11: a lean or subagent open gets no guidance and no tools', async () => {
    const files = { '.reins/workflows/sub.reins.md': SUB };
    const w = await world([[turn(step('reins_run_playbook', { name: 'sub' }))]], { auto: true, files });
    await w.say('go');
    await until(() => w.engines.length > 1 && w.engines.slice(1).some((e) => e.opens.length > 0), 30_000);
    for (const e of w.engines.slice(1)) for (const o of e.opens) {
      expect(o.guidance).toBeUndefined();
      expect(o.onAgentTool).toBeUndefined();
    }
  });

  it('12: the prompt names every playbook (W52) and holds one counts line; reins_find finds one by words and never a broken one', async () => {
    const files: Record<string, string> = { '.reins/workflows/broken.reins.md': 'not a playbook', '.reins/workflows/big.reins.md': PLAY(6) };
    for (let i = 0; i < 80; i++) files[`.reins/workflows/${'p'.repeat(30)}${i}.reins.md`] = PLAY();
    const w = await world([[turn(step('reins_find', { query: 'big' }), step('reins_find', { query: 'broken' }))]], { auto: true, files });
    await w.say('go');
    const opened = w.engines[0]!.opens[0]!;
    expect(opened.guidance ?? '').not.toContain('Playbooks you can run here');
    expect(opened.skills).toMatch(/^Installed here: .*\d+ playbooks/);
    expect(opened.skills).toContain('ppp');   // W52: the names are listed, none cut
    expect(w.words()[0]).toContain('playbook:big: ');   // no chat cap, so a playbook with its own $6 budget is found
    expect(w.words()[1]).not.toContain('playbook:broken');
    expect(w.rows('question')).toEqual([]);
  });
  it('13: a tool call while a playbook run holds the chat gets the busy-chat words', async () => {
    const files = { '.reins/workflows/small.reins.md': PLAY(1) };
    const w = await world([[turn(step('reins_run_playbook', { name: 'small' })), turn(par())]], { auto: true, files });
    await w.say('go');
    expect(w.words()).toEqual([expect.stringMatching(/^The playbook/), BUSY_CHAT_WORDS]);
    expect(w.store.listParallel()).toEqual([]);
  });

  it('14: a call with no approval before it is refused, and one allow covers one call', async () => {
    const w = await world([[{ text: 'ok' }, turn(par())]], { auto: true });
    await w.say('hello');
    const call = w.engines[0]!.opens[0]!.onAgentTool!;
    expect(await call('reins_parallel', { tasks: five() })).toBe(NOT_APPROVED_WORDS);
    expect(w.store.listParallel()).toEqual([]);
    await w.say('go');
    expect(w.store.listParallel()).toHaveLength(1);
    expect(await call('reins_parallel', { tasks: five() })).toBe(NOT_APPROVED_WORDS);
    expect(w.store.listParallel()).toHaveLength(1);
  });
});
