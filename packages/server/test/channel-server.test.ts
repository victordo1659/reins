// W39 T2: the channel seam in a real server. A toy channel mod (a user mod, trusted by hash) sees the host a channel gets; the chats are real
// (fake provider). The host gives the chats as the app has them, through the app's own actions.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { kindOf } from '../src/mods/kinds.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { Registry } from '../src/mods/registry.js';
import type { ChannelAck, ChannelHost } from '../src/mods/types.js';
import { Redactor } from '../src/secrets.js';
import { readSetting } from '../src/settings.js';
import { shellToolName } from '../src/loop/tools.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, openStream, tmpDir } from './http-helpers.js';
import { FAKE_PROVIDER, until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { vi.restoreAllMocks(); await cleanup(); });

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods', 'toy-channel');
const SHELL = shellToolName(process.platform);
const PICK = 'Pick a project Reins already knows.';
const APP_ONLY = 'Answer this in the Reins app.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Toy {
  host: ChannelHost; started: number; stopped: number; changed: number; rows: LogRow[]; thrown: number; throwInRow: boolean; hangStop: boolean;
  noteOnStop?: { id: string; text: string };
}
const toyNow = () => (globalThis as { __toyChannel?: Toy }).__toyChannel;

/** A server whose home holds the toy channel as a trusted user mod, and a second data mod whose Remove is a reload. */
async function boot(turns: Parameters<typeof bootLoop>[0] = [], o: { auto?: boolean; dir?: string; store?: Store; main?: string } = {}) {
  delete (globalThis as { __toyChannel?: Toy }).__toyChannel;
  const dir = o.dir ?? tmpDir();
  const folder = path.join(dir, 'mods', 'toy-channel');
  fs.cpSync(FIX, folder, { recursive: true });
  if (o.main) fs.writeFileSync(path.join(folder, 'index.js'), o.main);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-channel': hashFiles(readFolder(folder, 'toy-channel')) }));
  fs.mkdirSync(path.join(dir, 'mods', 'toy-other'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'mods', 'toy-other', 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-other', kind: 'command', version: '1', label: 'Other', commands: [{ name: 'other', line: 'x', category: 'Chat', call: { action: 'compress' } }] }));
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => [] });
  const w = await bootLoop(turns, { dir, redactor, ...(o.store ? { store: o.store } : {}) });
  if (o.auto) w.store.putSetting('autoApprove', true);
  const toy = () => toyNow()!;
  const host = () => toy().host;
  const del = (url: string) => fetch(`http://127.0.0.1:${w.srv.port}${url}`, { method: 'DELETE', headers: { authorization: `Bearer ${w.srv.token}` } });
  const reload = async () => { expect((await del('/api/mods/toy-other')).status).toBe(200); };
  const act = (id: string, action: string, body: Record<string, unknown> = {}) => host().act(id, action, body);
  const users = (id: string) => w.rows(id, 'message').filter((r) => (r.data as { role?: string }).role === 'user');
  return { ...w, dir, toy, host, del, reload, act, users };
}
const seqsOf = (a: ChannelAck) => { expect(a).toMatchObject({ ok: true }); return (a as { seqs: number[] }).seqs; };

describe('the channel mod in the server', () => {
  it('W58: a channel that cannot start says why on its Mods row', async () => {
    const w = await boot([], { main: "export default (api) => api.registerChannel(() => ({ start() { throw new Error('no token here'); }, stop() {} }));" });
    const mods = (await w.api('GET', '/api/mods')).json.mods as Array<{ id: string; status?: unknown }>;
    expect(mods.find((m) => m.id === 'toy-channel')!.status).toEqual({ text: 'The chat channel did not start: no token here.', tone: 'warn' });
    expect(fs.readFileSync(path.join(w.dir, 'server.log'), 'utf8')).toContain('no token here');
  });

  it('a running channel says how it is on its Mods row, a stopped or a throwing one says nothing', async () => {
    const w = await boot([], { main: "export default (api) => api.registerChannel(() => ({ start() {}, async stop() {}, status() { if (globalThis.__toyThrows) throw new Error('x'); return { text: 'Stopped: the token is wrong.', tone: 'warn' }; } }));" });
    const shown = async () => ((await w.api('GET', '/api/mods')).json.mods as Array<{ id: string; status?: unknown }>).find((m) => m.id === 'toy-channel')!.status;
    expect(await shown()).toEqual({ text: 'Stopped: the token is wrong.', tone: 'warn' });
    const g = globalThis as { __toyThrows?: boolean };
    g.__toyThrows = true;
    try { expect(await shown()).toBeUndefined(); } finally { delete g.__toyThrows; }
  });

  it('starts after boot, once, with exactly the host of the spec', async () => {
    const w = await boot();
    expect(w.toy().started).toBe(1);
    expect(Object.keys(w.host()).sort()).toEqual(['act', 'autoApprove', 'chat', 'chats', 'commands', 'dir', 'fileMedia', 'items', 'key', 'note', 'now', 'onRow', 'open', 'projects', 'putMedia', 'questions', 'readMedia', 'redact', 'rows', 'setting', 'suggest'].sort());
    expect(w.host().chats()).toEqual([]);
    expect(w.host().autoApprove()).toBe(false);
  });

  it('stops on close, and a stop() that never resolves does not hold close past about 2 s', async () => {
    const a = await boot();
    await a.srv.close();
    expect(a.toy().stopped).toBe(1);
    const b = await boot();
    b.toy().hangStop = true;
    const t0 = Date.now();
    await b.srv.close();
    expect(Date.now() - t0).toBeLessThan(4500);
    expect(b.toy().stopped).toBe(1);
  });

  it('changed() runs after a reload for a channel still running, not after it stopped', async () => {
    const w = await boot();
    expect(w.toy().changed).toBe(0);
    await w.reload();
    await until(() => w.toy().changed === 1);
    expect(w.toy().stopped).toBe(0);
    expect((await w.del('/api/mods/toy-channel')).status).toBe(200);
    await sleep(50);
    expect(w.toy().changed).toBe(1);
  });

  it('Remove stops it at once: its note in stop() lands, it sees no row after and can do nothing', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const id = await w.session();
    seqsOf(await w.act(id, 'message', { text: 'one' }));
    await w.settled(id, 1);
    const seen = w.toy().rows.length;
    expect(seen).toBeGreaterThan(0);
    w.toy().noteOnStop = { id, text: 'Some replies were not sent to Discord because Reins stopped.' };
    expect((await w.del('/api/mods/toy-channel')).status).toBe(200);
    expect(w.toy().stopped).toBe(1);
    const notes = () => w.rows(id, 'note').map((r) => (r.data as { text: string }).text);
    expect(notes()).toContain('Some replies were not sent to Discord because Reins stopped.');
    w.host().note(id, 'late');
    expect(notes()).not.toContain('late');
    await w.say(id, 'from the app');
    await w.settled(id, 2);
    expect(w.toy().rows.length).toBe(seen);
    expect(await w.act(id, 'message', { text: 'late' })).toEqual({ ok: false, status: 409, error: 'This channel is stopped.' });
    expect(w.host().open(w.cwd, 'late')).toEqual({ error: 'This channel is stopped.' });
  });

  it('a key DELETE stops it at once', async () => {
    const w = await boot();
    expect((await w.api('PUT', '/api/mods/toy-channel/key', { body: { key: 'tok-0123456789abcdef', env: 'X_TOKEN' } })).status).toBe(200);
    expect(w.toy().stopped).toBe(0);
    expect((await w.del('/api/mods/toy-channel/key')).status).toBe(200);
    expect(w.toy().stopped).toBe(1);
  });

  it('a channel-chats.json left by W36 is not read and not removed', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'channel-chats.json'), '{nope');
    const w = await boot([], { dir });
    expect(w.toy().started).toBe(1);
    expect(fs.readFileSync(path.join(dir, 'channel-chats.json'), 'utf8')).toBe('{nope');
  });
});

describe('the chats, projects and open', () => {
  it('chats() gives folder, title, status, model, goal and spend, newest first; chat(gone) is undefined; projects() is the folders, newest first', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const a = await w.session({ title: 'Alpha' });
    const other = tmpDir();
    await sleep(20);
    const b = await w.session({ cwd: other, title: 'Beta' });
    expect(w.host().projects().map((p) => p.cwd)).toEqual([other, w.cwd]);
    await sleep(20);
    await w.post(a, 'goal', { text: 'ship it', send: false });
    seqsOf(await w.act(a, 'message', { text: 'go' }));
    await w.settled(a, 1);
    const [first, second] = w.host().chats();
    expect([first!.id, second!.id]).toEqual([a, b]);
    expect(first).toMatchObject({ cwd: w.cwd, title: 'Alpha', status: 'idle', provider: FAKE_PROVIDER, model: 'fake-model', goal: 'ship it', spentUnknown: false, updatedAt: expect.any(Number) });
    expect(first!.spentUsd).toBeGreaterThan(0);
    expect(second).toMatchObject({ goal: '', spentUsd: 0 });
    expect(w.host().chat(a)).toEqual(first);
    expect(w.host().chat('ffffffffffff')).toBeUndefined();
    expect(w.host().projects()).toEqual([
      { cwd: w.cwd, name: path.basename(w.cwd), chats: 1, last: first!.updatedAt },
      { cwd: other, name: path.basename(other), chats: 1, last: second!.updatedAt },
    ]);
  });

  it('a parallel run\'s task session is marked, so a channel can leave it out', async () => {
    const w = await boot();
    const plain = await w.session();
    const task = await w.session();
    w.store.createParallel({ id: 'abcabcabcabc', title: 'run', tasks: [{ name: 't', sessionId: task }] });
    expect(w.host().chat(task)!.task).toBe(true);
    expect(w.host().chat(plain)).not.toHaveProperty('task');
    expect(w.host().chats().filter((c) => c.task).map((c) => c.id)).toEqual([task]);
  });

  it('open refuses a folder that is not a project; in a project it makes a chat with no auto-approve', async () => {
    const w = await boot();
    expect(w.host().open(w.cwd, 'Thread')).toEqual({ error: PICK });
    await w.session();
    expect(w.host().open(tmpDir(), 'Thread')).toEqual({ error: PICK });
    const made = w.host().open(w.cwd, 'Thread') as { id: string };
    expect(made).toEqual({ id: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(w.store.getSession(made.id)).toMatchObject({ cwd: w.cwd, title: 'Thread' });
    expect(w.rows(made.id, 'settings')).toEqual([]);
    expect(readSetting(w.store, 'autoApprove')).toBe(false);
    const keyed = w.host().open(w.cwd, 'sk-test-0123456789abcdef') as { id: string };
    expect(w.host().chat(keyed.id)!.title).not.toContain('sk-test-0123456789abcdef'); // a key is never a title
  });

  it('a known project that is a root or too wide is refused with the words of the app', async () => {
    const dir = tmpDir();
    const bad = [path.parse(dir).root, path.dirname(dir)];
    const store = openStore(':memory:');
    bad.forEach((cwd, i) => store.createSession({ id: `aaaaaaaaaaa${i}`, cwd, engine: FAKE_PROVIDER, model: 'fake-model' }));
    const w = await boot([], { dir, store });
    for (const cwd of bad) {
      const app = await w.api('POST', '/api/sessions', { body: { cwd, engine: FAKE_PROVIDER } });
      expect(app.status).toBe(400);
      expect(w.host().open(cwd, 'Thread')).toEqual({ error: app.json.error });
    }
  });
});

describe('act', () => {
  it('message on an idle chat: the seq of its row, which the app stream shows; on a closed chat it reopens it', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const id = await w.session();
    const app = openStream(w.srv);
    await app.ready;
    const first = seqsOf(await w.act(id, 'message', { text: 'hi' }));
    expect(first).toEqual([w.users(id)[0]!.seq]);
    await until(() => app.rows.some((r) => r.sessionId === id && r.seq === first[0]));
    app.close();
    await w.settled(id, 1);
    expect((await w.post(id, 'close')).status).toBe(200);
    await until(() => w.host().chat(id)!.status === 'closed');
    expect(seqsOf(await w.act(id, 'message', { text: 'again' }))).toEqual([w.users(id)[1]!.seq]);
    await w.settled(id, 2);
  });

  it('message while busy is a steer: the seq of its card_queued row; /stop stops the turn', async () => {
    const w = await boot([{ text: 'SLOW', hangMs: 1500 }, { text: 'AFTER' }]);
    const id = await w.session();
    seqsOf(await w.act(id, 'message', { text: 'go' }));
    await until(() => w.host().chat(id)!.status === 'running');
    const steer = seqsOf(await w.act(id, 'message', { text: 'faster' }));
    expect(steer).toEqual([w.rows(id, 'card_queued')[0]!.seq]);
    seqsOf(await w.act(id, 'message', { text: '/stop' }));
    await until(() => w.host().chat(id)!.status === 'idle');
  });

  it('/model goes through the slash path with no seq; an unknown command gets the server words; no such chat or action', async () => {
    const w = await boot();
    const id = await w.session();
    expect(seqsOf(await w.act(id, 'message', { text: '/model fake-model' }))).toEqual([]);
    const bad = await w.act(id, 'message', { text: '/model no-such-model' });
    expect(bad).toEqual({ ok: false, status: 400, error: "Unknown model for this session's provider." });
    expect(await w.act(id, 'message', { text: '/model fake:m2' })).toEqual({ ok: true, seqs: [] });
    expect(w.host().chat(id)!.model).toBe('m2');
    expect(await w.act(id, 'message', { text: '/x' })).toEqual({ ok: false, status: 400, error: 'There is no command /x. Type / to see them all.' });
    expect(await w.act('ffffffffffff', 'message', { text: 'x' })).toMatchObject({ ok: false, status: 404 });
    expect(await w.act(id, 'constructor', {})).toMatchObject({ ok: false, status: 404 });
    expect(w.users(id)).toEqual([]);
  });

  it('an app message sent while act(message) resolves its media is not one of our seqs', async () => {
    const w = await boot([{ text: 'ONE', delayMs: 300 }, { text: 'TWO' }]); // the app's turn must outlast the 400 ms read
    const id = await w.session();
    const file = await w.api('POST', '/api/media', { raw: 'x'.repeat(20_000), headers: { 'x-name': 'big.txt', 'content-type': 'text/plain' } });
    expect(file.status).toBe(200);
    const sha = file.json.sha as string;
    const read = fs.promises.readFile.bind(fs.promises);
    let reading = 0;
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (f: unknown, o?: unknown) => {
      if (String(f).endsWith(sha)) { reading++; await sleep(400); }
      return read(f as never, o as never);
    }) as never);
    const mine = w.act(id, 'message', { text: 'from discord', media: [{ sha, name: 'a.txt' }, { sha, name: 'b.txt' }] });
    await until(() => reading > 0);
    expect((await w.say(id, 'from the app')).status).toBe(200);
    const appRow = w.users(id).find((r) => (r.data as { text: string }).text === 'from the app')!;
    const seqs = seqsOf(await mine);
    expect(seqs).toHaveLength(1);
    expect(seqs).not.toContain(appRow.seq);
    const queued = w.rows(id, 'card_queued').find((r) => r.seq === seqs[0]);
    expect(queued).toBeDefined(); // the app's message started the turn first, so ours is a steer
  });

  it('the same file under two names keeps both names; a ref that does not resolve gets the action words', async () => {
    const w = await boot([{ text: 'ONE' }]);
    const id = await w.session();
    const sha = (await w.api('POST', '/api/media', { raw: 'hello', headers: { 'x-name': 'a.txt', 'content-type': 'text/plain' } })).json.sha as string;
    expect(await w.act(id, 'message', { text: 'x', media: [{ sha: 'f'.repeat(64), name: 'no.txt' }] })).toEqual({ ok: false, status: 400, error: 'An attachment is not a stored file. Attach it again.' });
    seqsOf(await w.act(id, 'message', { text: 'two', media: [{ sha, name: 'a.txt' }, { sha, name: 'b.txt' }] }));
    expect((w.users(id)[0]!.data as { media: Array<{ name: string }> }).media.map((m) => m.name)).toEqual(['a.txt', 'b.txt']);
    await w.settled(id, 1);
  });

  it('a row Reins wrote itself (by) or a queued-card turn (fromCards) in the window is not one of our seqs', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const id = await w.session();
    const append = w.store.appendLog.bind(w.store);
    const mark: Record<string, unknown> = { wake: { by: 'reins' }, cards: { fromCards: true } };
    vi.spyOn(w.store, 'appendLog').mockImplementation((sid, row) => {
      const d = row.data as { role?: string; text?: string } | undefined;
      return append(sid, row.type === 'message' && d?.role === 'user' && mark[d.text!] ? { ...row, data: { ...d, ...(mark[d.text!] as object) } } : row);
    });
    for (const [i, text] of ['wake', 'cards'].entries()) {
      expect(seqsOf(await w.act(id, 'message', { text }))).toEqual([]);
      await w.settled(id, i + 1);
    }
  });

  it('answer returns its seq, and twice is 409; settings autoApprove flips the one global setting', async () => {
    const w = await boot([{ tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'done' }]);
    const id = await w.session();
    seqsOf(await w.act(id, 'message', { text: 'run it' }));
    const q = await askedQuestion(w.store, id, 'tool');
    const seqs = seqsOf(await w.act(id, 'answer', { questionId: q.id, answer: 'y' }));
    expect(seqs).toEqual([w.rows(id, 'answer')[0]!.seq]);
    expect(await w.act(id, 'answer', { questionId: q.id, answer: 'y' })).toEqual({ ok: false, status: 409, error: `Question ${q.id} is not open.` });
    await w.settled(id, 1);
    seqsOf(await w.act(id, 'settings', { autoApprove: true }));
    expect(w.host().autoApprove()).toBe(true);
    expect(readSetting(w.store, 'autoApprove')).toBe(true);
  });

  it('a USD question, a bound gate and a spending limit are for the app only', async () => {
    const w = await boot([{ text: 'ONE' }]);
    const id = await w.session();
    expect(await w.act(id, 'settings', { capUsd: 5 })).toEqual({ ok: false, status: 403, error: APP_ONLY });
    expect(w.rows(id, 'settings')).toEqual([]);
    expect((await w.post(id, 'settings', { capUsd: 0.000001 })).status).toBe(200);
    seqsOf(await w.act(id, 'message', { text: 'spend' }));
    await w.settled(id, 1);
    await w.say(id, 'again');
    const q = await askedQuestion(w.store, id, 'usd');
    expect(await w.act(id, 'answer', { questionId: q.id, answer: 'allow $5 more' })).toEqual({ ok: false, status: 403, error: APP_ONLY });
    expect(openQuestions(w.rows(id)).map((x) => x.id)).toContain(q.id);
    // A bound gate, and a gate anyone may answer: the seam reads the logged row. The second reaches the action, which has no such open question.
    w.store.appendLog(id, { type: 'question', data: { id: 'bbbbbbbbbbbb', kind: 'gate', prompt: 'approve?', human: true } });
    w.store.appendLog(id, { type: 'question', data: { id: 'cccccccccccc', kind: 'gate', prompt: 'approve?' } });
    expect(await w.act(id, 'answer', { questionId: 'bbbbbbbbbbbb', answer: 'approve' })).toEqual({ ok: false, status: 403, error: APP_ONLY });
    expect(await w.act(id, 'answer', { questionId: 'cccccccccccc', answer: 'approve' })).toMatchObject({ ok: false, status: 409 });
  });

  it('a command mod whose call is app-only is refused too', async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'mods', 'toy-cap'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', 'toy-cap', 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-cap', kind: 'command', version: '1', label: 'Cap', commands: [{ name: 'cap', line: 'x', category: 'Chat', call: { action: 'settings', body: { capUsd: 5 } } }] }));
    const w = await boot([], { dir });
    const id = await w.session();
    expect(await w.act(id, 'message', { text: '/cap' })).toEqual({ ok: false, status: 403, error: APP_ONLY });
    expect(w.rows(id, 'settings')).toEqual([]);
  });

  it('the /effort command is in the palette, and /effort high changes the reasoning level', async () => {
    const w = await boot();
    // The test provider has no levels: give it two, then reload.
    const file = path.join(w.dir, 'mods', FAKE_PROVIDER, 'mod.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] }));
    await w.reload();
    const id = await w.session();
    const items = (await w.api('GET', `/api/palette?cwd=${encodeURIComponent(w.cwd)}`)).json.items as Array<{ name: string; arg?: string }>;
    expect(items.find((i) => i.name === 'effort')).toMatchObject({ arg: 'effort' });
    expect(await w.act(id, 'message', { text: '/effort high' })).toEqual({ ok: true, seqs: [] });
    expect(w.host().chat(id)).toMatchObject({ effort: 'high', effortLabel: 'High' });
  });
});

describe('rows, notes and keys', () => {
  it('onRow sees the rows of every chat; a throw in it leaves the turn intact', async () => {
    const w = await boot([{ text: 'APP' }, { text: 'MINE' }]);
    w.toy().throwInRow = true;
    const a = await w.session();
    const b = await w.session();
    await w.say(a, 'one');
    await w.settled(a, 1);
    seqsOf(await w.act(b, 'message', { text: 'two' }));
    await w.settled(b, 1);
    expect(w.toy().thrown).toBeGreaterThan(0);
    expect(new Set(w.toy().rows.map((r) => r.sessionId))).toEqual(new Set([a, b]));
    expect((w.rows(a, 'turn_ended')[0]!.data as { text: string }).text).toBe('APP');
  });

  it('key reads the key store of the mod, never an env var; a key saved through the route is masked in a note that echoes it', async () => {
    process.env.X_TOKEN = 'from-the-env-0123456789';
    try {
      const w = await boot();
      expect(w.host().key('X_TOKEN')).toBeUndefined();
      const secret = 'tok-0123456789abcdef';
      expect((await w.api('PUT', '/api/mods/toy-channel/key', { body: { key: secret, env: 'X_TOKEN' } })).status).toBe(200);
      expect(w.host().key('X_TOKEN')).toBe(secret);
      const id = await w.session();
      w.host().note(id, `echo ${secret}`);
      expect(JSON.stringify(w.rows(id, 'note').at(-1)!.data)).not.toContain(secret);
      w.host().note('ffffffffffff', 'no chat');
      expect(w.store.readLog('ffffffffffff')).toEqual([]);
    } finally {
      delete process.env.X_TOKEN;
    }
  });
});

describe('the channel manifest', () => {
  const base = { reins: 1, id: 'c', kind: 'channel', version: '1', label: 'C', main: 'index.js', order: 1 };
  const problems = (over: object) => kindOf('channel')!.validate({ ...base, ...over }, { id: 'c', registry: new Registry() }).join(' ');
  it('validates optional tool declarations, keys and code, and describes channel access in the trust line', () => {
    expect(problems({})).toBe('');
    expect(problems({ provides: { tools: ['x'] } })).toBe('');
    expect(problems({ provides: { tools: ['reins_find'] } })).toContain('Reins already has');
    expect(problems({ keys: [{ env: 'A_KEY' }] })).toBe('');
    expect(problems({ keys: [] })).toContain('1 to 4');
    expect(problems({ keys: ['A', 'B', 'C', 'D', 'E'].map((env) => ({ env })) })).toContain('1 to 4');
    expect(problems({ keys: [{ env: 'bad name' }] })).toContain('variable name');
    expect(problems({ main: undefined })).toContain('needs code');
    expect((kindOf('channel') as unknown as { trustLines(m: unknown): string[] }).trustLines(base)).toEqual(['It can read and drive every Reins chat: it takes messages and commands for them from another service and sends their rows back.']);
  });
});
