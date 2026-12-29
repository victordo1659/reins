// W57 T1: editing an earlier message. The log keeps every row; what the model is sent leaves the replaced ones out. A server (or one session)
// on the real loop and the fake Messages server, and what that server was asked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { contextOf } from '../src/agent-tools.js';
import { chatMarkdown } from '../src/chat-export.js';
import { JobCancelled } from '../src/job-queue.js';
import { collect, freeSignals } from '../src/learn-signals.js';
import { cutsOf, liveRows } from '../src/live-rows.js';
import { openConversation } from '../src/loop/store.js';
import { shellToolName } from '../src/loop/tools.js';
import { transcript } from '../src/review.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { contextSize, contextWindow } from '../src/settings.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { fakeLoop } from './fake-loop.js';
import { FAKE_PROVIDER, until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

vi.setConfig({ testTimeout: 60_000 });
const extra: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of extra.splice(0).reverse()) await f();
  await cleanup();
});

type Reqs = Array<{ path: string; body: any }>;
const asked = (requests: Reqs) => requests.filter((r) => r.path.endsWith('/v1/messages'));
/** The messages of one request the fake model server got (the last one by default), as text. */
const sent = (requests: Reqs, at = -1) => JSON.stringify(asked(requests).at(at)!.body.messages);
const data = (r: LogRow) => r.data as Record<string, any>;
const seqOf = (rows: LogRow[], text: string) => rows.find((r) => r.type === 'message' && data(r).text === text)!.seq;

const edit = (w: LoopWorld, id: string, replaces: number, text: string, more: object = {}) => w.post(id, 'message', { text, replaces, ...more });
/** One message and its reply, waited for. */
async function turn(w: LoopWorld, id: string, text: string) {
  const n = w.rows(id, 'turn_ended').length;
  const r = await w.say(id, text);
  expect(r.status, r.text).toBe(200);
  await w.settled(id, n + 1);
}
async function chat(turns: LoopTurn[], o: Parameters<typeof bootLoop>[1] = {}) {
  const w = await bootLoop(turns, o);
  w.store.putSetting('autoApprove', true);
  const id = await w.session();
  return { w, id };
}
const THREE: LoopTurn[] = [{ text: 'reply-one' }, { text: 'reply-two' }, { text: 'reply-three' }];
async function three(w: LoopWorld, id: string) {
  for (const t of ['alpha-one', 'bravo-two', 'charlie-three']) await turn(w, id, t);
}
function fileStore(): { store: Store; file: string } {
  const file = path.join(tmpDir(), 'reins.db');
  const store = openStore(file);
  return { store, file };
}
const sql = (file: string, text: string) => { const db = new DatabaseSync(file); db.exec(text); db.close(); };
const failMessages = (file: string) => sql(file, "create trigger full before insert on session_log when new.type = 'message' begin select raise(abort, 'database or disk is full'); end");

/** One session with no server, for what only a seam of the session can show (a held slot, a slow open). */
async function bare(turns: LoopTurn[], more: (made: SessionDeps['makeEngine']) => Partial<SessionDeps> = () => ({})) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const store = openStore(':memory:');
  const loop = await fakeLoop({ dir, store, env: { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' }, turns });
  extra.push(async () => { await loop.close(); store.close(); });
  const deps: SessionDeps = { store, dir, makeEngine: loop.makeEngine, ...more(loop.makeEngine) };
  const row = store.createSession({ id: 'abcdefgh-edit', cwd, engine: FAKE_PROVIDER });
  const open = () => {
    const s = openSession(deps, row);
    extra.push(() => s.shutdown());
    return s;
  };
  const rows = (type?: string) => store.readLog(row.id).filter((r) => !type || r.type === type);
  const ended = (n: number) => until(() => rows('turn_ended').length >= n && rows('status').at(-1) !== undefined && data(rows('status').at(-1)!).status === 'idle');
  const say = (s: ReturnType<typeof open>, text: string, replaces?: number) => {
    const ack = s.message(text, [], undefined, [], [], undefined, replaces);
    expect(ack).toEqual({ ok: true });
  };
  return { loop, store, dir, open, rows, ended, say };
}

describe('what the model is sent after an edit', () => {
  it('holds the turns before the edited message and the new text, and nothing after', async () => {
    const { w, id } = await chat([...THREE, { text: 'reply-new' }]);
    await three(w, id);
    const at = seqOf(w.rows(id), 'bravo-two');
    expect((await edit(w, id, at, 'delta-new')).status).toBe(200);
    await w.settled(id, 4);
    const got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'reply-one', 'delta-new']) expect(got).toContain(has);
    for (const gone of ['bravo-two', 'reply-two', 'charlie-three', 'reply-three']) expect(got).not.toContain(gone);
    expect(data(w.rows(id, 'message').at(-1)!)).toMatchObject({ text: 'delta-new', replaces: at, mark: true });
  });

  it('is the same after a restart, and with the restart between the new row and its turn', async () => {
    const { store } = fileStore();
    const { w, id } = await chat([...THREE, { text: 'reply-new' }], { store });
    await three(w, id);
    const at = seqOf(w.rows(id), 'bravo-two');
    expect((await edit(w, id, at, 'delta-new')).status).toBe(200);
    await w.settled(id, 4);
    await w.srv.close();
    const w2 = await bootLoop([{ text: 'reply-later' }], { store, dir: w.dir, provider: w.fake });
    await turn(w2, id, 'echo-later');
    let got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'delta-new', 'reply-new', 'echo-later']) expect(got).toContain(has);
    for (const gone of ['bravo-two', 'charlie-three']) expect(got).not.toContain(gone);

    // A crash right after the edit row was written: its turn never ran.
    await w2.srv.close();
    const last = seqOf(store.readLog(id), 'echo-later');
    store.appendLog(id, { type: 'message', data: { role: 'user', text: 'never-ran', mark: true, replaces: last } });
    const w3 = await bootLoop([{ text: 'reply-last' }], { store, dir: w.dir, provider: w.fake });
    await turn(w3, id, 'foxtrot-last');
    got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'delta-new', 'foxtrot-last']) expect(got).toContain(has);
    for (const gone of ['echo-later', 'reply-later', 'bravo-two']) expect(got).not.toContain(gone);
  });

  // A tail over the compaction's budget, so turn 1 alone is summarised.
  const BIG = `reply-one ${'x'.repeat(200_000)}`;

  it('gives the words from before a compression back when an earlier message is edited', async () => {
    const { w, id } = await chat([{ text: BIG }, { text: 'reply-two' }, { text: 'THE-SUMMARY' }, { text: 'reply-new' }]);
    await turn(w, id, 'alpha-one');
    await turn(w, id, 'bravo-two');
    expect((await w.post(id, 'compress')).status).toBe(200);
    await w.settled(id, 3);
    expect(w.rows(id, 'engine').some((r) => data(r).type === 'compacted')).toBe(true);
    expect((await edit(w, id, seqOf(w.rows(id), 'bravo-two'), 'delta-new')).status).toBe(200);
    await w.settled(id, 4);
    const got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'reply-one', 'delta-new']) expect(got).toContain(has);
    for (const gone of ['THE-SUMMARY', 'bravo-two', 'reply-two']) expect(got).not.toContain(gone);
  });

  it('keeps the summary when the edited message is after the compression', async () => {
    const { w, id } = await chat([{ text: BIG }, { text: 'reply-two' }, { text: 'THE-SUMMARY' }, { text: 'reply-three' }, { text: 'reply-new' }]);
    await turn(w, id, 'alpha-one');
    await turn(w, id, 'bravo-two');
    expect((await w.post(id, 'compress')).status).toBe(200);
    await w.settled(id, 3);
    await turn(w, id, 'charlie-three');
    expect((await edit(w, id, seqOf(w.rows(id), 'charlie-three'), 'delta-new')).status).toBe(200);
    await w.settled(id, 5);
    const got = sent(w.fake.requests);
    for (const has of ['THE-SUMMARY', 'bravo-two', 'delta-new']) expect(got).toContain(has);
    for (const gone of ['alpha-one', 'charlie-three', 'reply-three']) expect(got).not.toContain(gone);
  });

  it('works for an edit of an edit, and then of the first message', async () => {
    const { w, id } = await chat([...THREE, { text: 'r4' }, { text: 'r5' }, { text: 'r6' }]);
    await three(w, id);
    expect((await edit(w, id, seqOf(w.rows(id), 'bravo-two'), 'delta-new')).status).toBe(200);
    await w.settled(id, 4);
    expect((await edit(w, id, seqOf(w.rows(id), 'delta-new'), 'echo-new')).status).toBe(200);
    await w.settled(id, 5);
    let got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'echo-new']) expect(got).toContain(has);
    for (const gone of ['bravo-two', 'charlie-three', 'delta-new']) expect(got).not.toContain(gone);
    expect((await edit(w, id, seqOf(w.rows(id), 'alpha-one'), 'golf-first')).status).toBe(200);
    await w.settled(id, 6);
    got = sent(w.fake.requests);
    expect(asked(w.fake.requests).at(-1)!.body.messages).toHaveLength(1);
    expect(got).toContain('golf-first');
  });

  it('keeps every old row byte for byte, the cost, and the known total of the file', async () => {
    const { w, id } = await chat([...THREE, { text: 'reply-new' }]);
    await three(w, id);
    const before = JSON.stringify(w.rows(id));
    const n = w.rows(id).length;
    const cost = () => w.rows(id, 'turn_ended').reduce((s, r) => s + (data(r).cost as number), 0);
    const file = () => openConversation(w.dir, w.store.getSession(id)!.engineSessionId!).load('anthropic-messages').total!;
    const [cost0, total0] = [cost(), file()];
    expect((await edit(w, id, seqOf(w.rows(id), 'bravo-two'), 'delta-new')).status).toBe(200);
    await w.settled(id, 4);
    expect(JSON.stringify(w.rows(id).slice(0, n))).toBe(before);
    expect(cost()).toBeGreaterThan(cost0);
    expect(file()).toBeGreaterThan(total0);
  });

  it('is cut although the warm engine was still opening with the old history', async () => {
    let gate: Promise<void> | undefined;
    let waiting = 0;
    const t = await bare([...THREE, { text: 'reply-new' }], (make) => ({
      makeEngine: (a) => {
        const real = make(a);
        return { ...real, open: async (o) => { if (gate) { waiting++; await gate; } return real.open(o); } };
      },
    }));
    const first = t.open();
    for (const [i, text] of ['alpha-one', 'bravo-two'].entries()) { t.say(first, text); await t.ended(i + 1); }
    await first.shutdown();
    const s = t.open();
    let release!: () => void;
    gate = new Promise<void>((ok) => { release = ok; });
    s.warm();
    await until(() => waiting === 1);
    t.say(s, 'delta-new', seqOf(t.rows(), 'bravo-two'));
    gate = undefined;
    release();
    await t.ended(3);
    const got = sent(t.loop.fake.requests);
    expect(got).toContain('alpha-one');
    expect(got).toContain('delta-new');
    expect(got).not.toContain('bravo-two');
  });

  it('is cut although Stop ended the edited turn while it waited for a slot', async () => {
    let holding = false;
    const t = await bare([{ text: 'reply-one' }, { text: 'reply-two' }, { text: 'reply-new' }], () => ({
      parallel: {
        fenced: () => false,
        capWords: () => undefined,
        hold: (_id, work, signal) => (holding ? new Promise<void>((_ok, no) => signal.addEventListener('abort', () => no(new JobCancelled()))) : work()),
      },
    }));
    const s = t.open();
    for (const [i, text] of ['alpha-one', 'bravo-two'].entries()) { t.say(s, text); await t.ended(i + 1); }
    holding = true;
    t.say(s, 'delta-new', seqOf(t.rows(), 'bravo-two'));
    expect(s.card('', 'stop')).toEqual({ ok: true });
    await s.idle();
    holding = false;
    t.say(s, 'echo-plain');
    await t.ended(3);
    const got = sent(t.loop.fake.requests);
    expect(got).toContain('alpha-one');
    expect(got).toContain('echo-plain');
    expect(got).not.toContain('bravo-two');
    expect(got).not.toContain('reply-two');
  });

  it('sends the memory text again with the edited turn', async () => {
    const memory = fakeMemory();
    const { w, id } = await chat([{ text: 'reply-one' }, { text: 'reply-new' }], { memory: memory.factory });
    await turn(w, id, 'alpha-one');
    expect(sent(w.fake.requests)).toContain('first standing note');
    expect((await edit(w, id, seqOf(w.rows(id), 'alpha-one'), 'delta-new')).status).toBe(200);
    await w.settled(id, 2);
    // Only the edited message goes, and the memory text is with it.
    const messages = asked(w.fake.requests).at(-1)!.body.messages;
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages)).toContain('first standing note');
  });

  it('sends the memory text again after a restart between the edit row and its turn', async () => {
    const { store } = fileStore();
    const { w, id } = await chat([{ text: 'reply-one' }], { store, memory: fakeMemory().factory });
    await turn(w, id, 'alpha-one');
    await w.srv.close();
    store.appendLog(id, { type: 'message', data: { role: 'user', text: 'never-ran', mark: true, replaces: seqOf(store.readLog(id), 'alpha-one') } });
    const w2 = await bootLoop([{ text: 'reply-later' }], { store, dir: w.dir, provider: w.fake, memory: fakeMemory().factory });
    await turn(w2, id, 'echo-later');
    const got = sent(w.fake.requests);
    expect(got).not.toContain('alpha-one');
    expect(got).toContain('first standing note');
  });

  it('writes the attached skills on the message row', async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'skills', 'tidy'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: Tidy things up\n---\nTidy it.\n');
    const { w, id } = await chat([{ text: 'reply-one' }], { dir });
    const r = await w.post(id, 'message', { text: 'alpha-one', skills: ['tidy'] });
    expect(r.status, r.text).toBe(200);
    await w.settled(id, 1);
    expect(data(w.rows(id, 'message')[0]!).skills).toEqual(['tidy']);
  });
});

describe('a refused edit', () => {
  it('writes nothing, runs no command, and the next message still sends the whole chat', async () => {
    const dir = tmpDir();
    const mod = path.join(dir, 'mods', 'toy-ship');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-ship', kind: 'command', version: '1', label: 'Ship', commands: [{ name: 'ship', line: 'x', category: 'Chat', arg: 'what', call: { action: 'message', body: { text: 'Ship it {arg}' } } }] }));
    const { w, id } = await chat([{ text: 'reply-one' }, { text: 'reply-two', hangMs: 1500 }, { text: 'reply-three' }], { dir });
    await turn(w, id, 'alpha-one');
    const at = () => seqOf(w.rows(id), 'alpha-one');
    const refused = async (replaces: unknown, text: string, status: number, words: RegExp, more: object = {}) => {
      const rows = w.rows(id).length;
      const calls = asked(w.fake.requests).length;
      const r = await edit(w, id, replaces as number, text, more);
      expect([r.status, r.json?.error]).toEqual([status, expect.stringMatching(words)]);
      expect(w.rows(id).length).toBe(rows);
      expect(asked(w.fake.requests).length).toBe(calls);
    };

    // While a turn runs.
    await w.say(id, 'bravo-two');
    await until(() => asked(w.fake.requests).length === 2);
    const running = await edit(w, id, at(), 'new');
    expect([running.status, running.json.error]).toEqual([409, 'Press Stop first, then edit.']);
    await w.settled(id, 2);
    expect(w.rows(id, 'card_queued')).toHaveLength(0);

    await refused('x', 'new', 400, /replaces/);
    await refused(w.rows(id, 'turn_ended')[0]!.seq, 'new', 409, /^That message was replaced already\.$/);
    await refused(9999, 'new', 409, /^That message was replaced already\.$/);
    await refused(at(), '/goal win', 400, /command/i);
    await refused(at(), '/ship it now', 400, /command/i);
    await refused(at(), '/compress', 400, /command/i);
    await refused(at(), 'new', 400, /no skill/, { skills: ['nope'] });
    await refused(at(), 'new', 400, /./, { tags: [{ tag: 'no-such-tag' }] });

    // A message with no mark is one from before W57.
    const old = w.store.appendLog(id, { type: 'message', data: { role: 'user', text: 'old-words' } }).seq;
    await refused(old, 'new', 409, /^This message is too old to replace\.$/);
    // A run left paused.
    w.store.appendLog(id, { type: 'run_detached', runId: 'r1', data: {} });
    await refused(at(), 'new', 409, /paused/);
    w.store.appendLog(id, { type: 'run_stopped', runId: 'r1', data: {} });

    await turn(w, id, 'charlie-three');
    const got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'reply-one', 'bravo-two', 'reply-two', 'charlie-three']) expect(got).toContain(has);
  });

  it('refuses while a question is open: nothing is written, and the question stays', async () => {
    const { w, id } = await chat([{ text: 'reply-one' }], { models: ['fake-model', 'other-model'] });
    await turn(w, id, 'alpha-one');
    w.store.putSetting('autoApprove', false);
    w.store.putSetting('switchApprovalTokens', 1);
    expect((await w.post(id, 'settings', { model: 'other-model' })).status).toBe(200);
    await until(() => w.rows(id, 'question').length === 1);
    const rows = w.rows(id).length;
    const r = await edit(w, id, seqOf(w.rows(id), 'alpha-one'), 'delta-new');
    expect([r.status, r.json?.error]).toEqual([409, 'Answer the open question first, then edit.']);
    expect(w.rows(id).length).toBe(rows);
  });

  it('refuses a message that another edit hid', async () => {
    const { w, id } = await chat([{ text: 'reply-one' }, { text: 'reply-new' }]);
    await turn(w, id, 'alpha-one');
    const at = seqOf(w.rows(id), 'alpha-one');
    expect((await edit(w, id, at, 'delta-new')).status).toBe(200);
    await w.settled(id, 2);
    const rows = w.rows(id).length;
    const r = await edit(w, id, at, 'echo-new');
    expect([r.status, r.json.error]).toEqual([409, 'That message was replaced already.']);
    expect(w.rows(id).length).toBe(rows);
  });
});

const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);

describe('background work and an edit', () => {
  /** A command that lives until its flag file is there. */
  function jobs() {
    const flags = tmpDir();
    const script = path.join(flags, 'wait.mjs');
    fs.writeFileSync(script, `import fs from 'node:fs';
console.log('waiting');
setInterval(() => { if (fs.existsSync(process.argv[2])) process.exit(0); }, 50);`);
    const flag = (n: number) => path.join(flags, `f${n}`);
    return {
      bg: (n: number) => ({ name: SHELL, input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}' '${flag(n)}'`, background: true } }),
      end: (n: number) => fs.writeFileSync(flag(n), 'x'),
    };
  }
  const wakes = (w: LoopWorld, id: string) => w.rows(id, 'message').filter((r) => data(r).by === 'reins');
  const endedIds = (w: LoopWorld, id: string) => w.rows(id, 'bg_ended').map((r) => data(r).bg as string);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('stops what started after the message, which wakes nobody, and leaves what started before', async () => {
    const j = jobs();
    const { w, id } = await chat([{ tools: [j.bg(1)], text: 'one' }, { tools: [j.bg(2)], text: 'two' }, { text: 'reply-new' }, { text: 'WOKE' }]);
    await turn(w, id, 'alpha-one');
    await turn(w, id, 'bravo-two');
    expect((await edit(w, id, seqOf(w.rows(id), 'bravo-two'), 'delta-new')).status).toBe(200);
    await w.settled(id, 3);
    expect(endedIds(w, id)).toEqual(['b2']);
    j.end(2);
    j.end(1);
    await until(() => wakes(w, id).length === 1);
    await w.settled(id, 4);
    await sleep(300);
    expect(wakes(w, id)).toHaveLength(1);
    expect(data(wakes(w, id)[0]!).text).toContain('background job b1 ended');
    expect(data(wakes(w, id)[0]!).text).not.toContain('job b2');   // the text also holds paths with a random id, which may hold "b2"
  });

  it('drops a result that waits to wake the chat and belongs to the hidden part', async () => {
    const dropped: string[][] = [];
    const t = await bare([{ text: 'reply-one' }, { text: 'reply-new' }], () => ({ dropWakes: (_id, items) => void dropped.push(items) }));
    const s = t.open();
    t.say(s, 'alpha-one');
    await t.ended(1);
    // A job the replaced part started, whose result may still wait in the wake queue.
    t.store.appendLog('abcdefgh-edit', { type: 'bg_started', data: { bg: 'b1', name: 'job' } });
    t.say(s, 'delta-new', seqOf(t.rows(), 'alpha-one'));
    await t.ended(2);
    expect(dropped).toEqual([['b1']]);
  });

  it('a row that could not be written: refused, nothing stopped, and the whole chat is still sent', async () => {
    const j = jobs();
    const { store, file } = fileStore();
    const { w, id } = await chat([{ text: 'reply-one' }, { tools: [j.bg(1)], text: 'two' }, { text: 'reply-three' }], { store });
    await turn(w, id, 'alpha-one');
    await turn(w, id, 'bravo-two');
    const at = seqOf(w.rows(id), 'bravo-two');
    failMessages(file);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const rows = w.rows(id).length;
    const calls = asked(w.fake.requests).length;
    const r = await edit(w, id, at, 'delta-new');
    expect([r.status, r.json.error]).toEqual([409, 'Reins could not save the edit, so nothing was changed. Try again.']);
    await sleep(200);
    expect(w.rows(id).length).toBe(rows);
    expect(asked(w.fake.requests).length).toBe(calls);
    sql(file, 'drop trigger full');
    err.mockRestore();
    await turn(w, id, 'charlie-three');
    const got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'bravo-two', 'charlie-three']) expect(got).toContain(has);
    expect(got).not.toContain('delta-new');
  });
});

describe('a chat with a file from before W57', () => {
  it('refuses an old message and edits a new one', async () => {
    const { store, file } = fileStore();
    const { w, id } = await chat([{ text: 'reply-one' }, { text: 'reply-two' }, { text: 'reply-new' }], { store });
    await turn(w, id, 'alpha-one');
    // What an older Reins leaves: no mark on the row, none in the file.
    sql(file, "update session_log set data = json_remove(data, '$.mark') where type = 'message'");
    const conv = path.join(w.dir, 'conversations', `${w.store.getSession(id)!.engineSessionId}.jsonl`);
    fs.writeFileSync(conv, fs.readFileSync(conv, 'utf8').split('\n').filter((l) => !l.startsWith('{"t":"mark"')).join('\n'));
    await turn(w, id, 'bravo-two');
    const no = await edit(w, id, seqOf(w.rows(id), 'alpha-one'), 'delta-new');
    expect([no.status, no.json.error]).toEqual([409, 'This message is too old to replace.']);
    expect((await edit(w, id, seqOf(w.rows(id), 'bravo-two'), 'delta-new')).status).toBe(200);
    await w.settled(id, 3);
    const got = sent(w.fake.requests);
    for (const has of ['alpha-one', 'reply-one', 'delta-new']) expect(got).toContain(has);
    expect(got).not.toContain('bravo-two');
  });
});

describe('the other readers leave the replaced rows out', () => {
  let seq = 0;
  const row = (type: string, d: object = {}): LogRow => ({ sessionId: 's', seq: ++seq, ts: 1000 + seq, type, data: d });
  const me = (text: string, more: object = {}) => row('message', { role: 'user', text, ...more });
  const log = (): LogRow[] => {
    seq = 0;
    return [
      me('keep-me'),                                                             // 1
      row('turn_ended', { text: 'kept-reply', cost: 1 }),                         // 2
      row('engine', { type: 'usage', used: 10, window: 100 }),                    // 3
      me('from now on hide-me'),                                                  // 4
      row('turn_ended', { text: 'hidden-reply', cost: 2 }),                       // 5
      row('engine', { type: 'usage', used: 90, window: 500 }),                    // 6
      me('new-text', { replaces: 4 }),                                            // 7
    ];
  };

  it('cuts from the replaced message up to the new one', () => {
    expect(cutsOf(log())).toEqual([{ from: 4, to: 7 }]);
    expect(liveRows(log()).map((r) => r.seq)).toEqual([1, 2, 3, 7]);
  });

  it('in the context figures, where a model switch still counts', () => {
    expect(contextSize(log().slice(0, 6))).toBe(90);
    expect(contextSize(log())).toBe(10);
    expect(contextWindow(log())).toBe(100);
    const rows = log();
    rows[4] = { ...rows[4]!, type: 'settings', data: { model: 'other' } };
    expect(contextWindow(rows)).toBeUndefined();
  });

  it('in the review, the helpers, the learn pass and the export', () => {
    expect(transcript(log(), (s) => s)).not.toMatch(/hide-me|hidden-reply/);
    expect(contextOf(log(), (s) => s)).toBe('keep-me\n\nnew-text');
    expect(collect(log(), 0).map((c) => c.owner)).toEqual(['new-text']);
    expect(freeSignals(log(), 0)).toEqual([]);
    const md = chatMarkdown({ title: 't', cwd: 'c', rows: log() });
    expect(md).not.toMatch(/hide-me|hidden-reply/);
    expect(md).toContain('new-text');
    expect(md).toContain('total $3');   // the money was spent
  });
});
