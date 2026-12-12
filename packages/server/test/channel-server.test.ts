// W36 T1: the channel seam in a real server. A toy channel mod (a user mod, trusted by hash) sees the host a channel gets; the chat is real (fake provider).
// The D6 seam facts (a to e) are tests of the real session, so the Discord bridge can rely on them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { LogRow } from '../src/store.js';
import { kindOf } from '../src/mods/kinds.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { Registry } from '../src/mods/registry.js';
import type { ChannelHost } from '../src/mods/types.js';
import { Redactor } from '../src/secrets.js';
import { readSetting } from '../src/settings.js';
import { shellToolName } from '../src/loop/tools.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { await cleanup(); });

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods', 'toy-channel');
const SHELL = shellToolName(process.platform);
const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Toy {
  host: ChannelHost; started: number; stopped: number; rows: LogRow[]; thrown: number; throwInRow: boolean; hangStop: boolean; noteOnStop?: string;
  do(name: string, ...a: unknown[]): any;
}
const toyNow = () => (globalThis as { __toyChannel?: Toy }).__toyChannel;

/** A server whose home holds the toy channel as a trusted user mod. `owned` is the text of channel-chats.json, when the test wants one. */
async function boot(turns: Parameters<typeof bootLoop>[0] = [], o: { owned?: string; auto?: boolean } = {}) {
  delete (globalThis as { __toyChannel?: Toy }).__toyChannel;
  const dir = tmpDir();
  const folder = path.join(dir, 'mods', 'toy-channel');
  fs.cpSync(FIX, folder, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-channel': hashFiles(readFolder(folder, 'toy-channel')) }));
  if (o.owned !== undefined) fs.writeFileSync(path.join(dir, 'channel-chats.json'), o.owned);
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => [] });
  const w = await bootLoop(turns, { dir, redactor });
  if (o.auto) w.store.putSetting('autoApprove', true);
  const toy = () => toyNow()!;
  const del = (url: string) => fetch(`http://127.0.0.1:${w.srv.port}${url}`, { method: 'DELETE', headers: { authorization: `Bearer ${w.srv.token}` } });
  /** The owned chat's id, from the file the server wrote. */
  const owned = () => (JSON.parse(fs.readFileSync(path.join(dir, 'channel-chats.json'), 'utf8')) as Record<string, string>)['toy-channel']!;
  const open = () => { const r = toy().do('openChat', w.cwd, 'Toy'); expect(r).toEqual({ ok: true }); return owned(); };
  const types = (id: string) => w.rows(id).map((r) => r.type);
  const statuses = (id: string) => w.rows(id, 'status').map((r) => (r.data as { status: string }).status);
  const users = (id: string) => w.rows(id, 'message').filter((r) => (r.data as { role?: string }).role === 'user');
  return { ...w, toy, del, owned, open, types, statuses, users };
}

describe('the channel mod in the server', () => {
  it('starts after boot, once, with exactly the host of the spec: no member takes a chat id or answers a card', async () => {
    const w = await boot();
    expect(w.toy().started).toBe(1);
    expect(Object.keys(w.toy().host).sort()).toEqual(['chat', 'dir', 'key', 'note', 'now', 'onRow', 'openChat', 'redact', 'say', 'stop'].sort());
    const h = w.toy().host;
    // @ts-expect-error there is no `answer` and no `open`
    expect([h.answer, h.open]).toEqual([undefined, undefined]);
    // @ts-expect-error `say` takes the text only, never a chat id
    expect(h.say('c1', 'x')).toEqual({ error: 'There is no chat.' });
    expect(h.chat()).toBeUndefined();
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

  it('a note the channel leaves inside its own stop() reaches the owned chat; none after', async () => {
    const w = await boot([{ text: 'ONE' }]);
    const id = w.open();
    expect(w.toy().do('say', 'one')).toMatchObject({ turn: expect.any(Number) });
    await w.settled(id, 1);
    w.toy().noteOnStop = 'Some replies were not sent to Discord because Reins stopped.';
    expect((await w.del('/api/mods/toy-channel')).status).toBe(200);
    const notes = () => w.store.readLog(id).filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
    expect(notes()).toContain('Some replies were not sent to Discord because Reins stopped.');
    w.toy().do('note', 'late');
    expect(notes()).not.toContain('late');
  });

  it('Remove (a reload) stops it at once and it sees no row after', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const id = w.open();
    expect(w.toy().do('say', 'one')).toMatchObject({ turn: expect.any(Number) });
    await w.settled(id, 1);
    const seen = w.toy().rows.length;
    expect(seen).toBeGreaterThan(0);
    expect((await w.del('/api/mods/toy-channel')).status).toBe(200);
    expect(w.toy().stopped).toBe(1);
    await w.say(id, 'from the app');
    await w.settled(id, 2);
    expect(w.toy().rows.length).toBe(seen);
    expect(w.toy().do('say', 'late')).toEqual({ error: 'This channel is stopped.' });
  });

  it('a key DELETE stops it at once', async () => {
    const w = await boot();
    expect((await w.api('PUT', '/api/mods/toy-channel/key', { body: { key: 'tok-0123456789abcdef', env: 'X_TOKEN' } })).status).toBe(200);
    expect(w.toy().stopped).toBe(0);
    expect((await w.del('/api/mods/toy-channel/key')).status).toBe(200);
    expect(w.toy().stopped).toBe(1);
    expect(w.toy().do('openChat', w.cwd, 'Toy')).toEqual({ error: 'This channel is stopped.' });
  });

  it('a damaged channel-chats.json starts no channel, says so, and the server still serves', async () => {
    const w = await boot([], { owned: '{nope' });
    expect(toyNow()).toBeUndefined();
    expect(await w.session()).toMatch(/\w/);
    expect((await w.api('GET', '/api/mods')).text).toContain('channel-chats.json');
    const x = await boot([], { owned: '["x"]' });
    expect(toyNow()).toBeUndefined();
    await x.srv.close();
  });
});

describe('scope: the owned chat only', () => {
  it('rows of an app chat never reach the toy; say and stop act on the owned chat only', async () => {
    const w = await boot([{ text: 'APP', hangMs: 1500 }, { text: 'OWN' }]);
    const app = await w.session();
    await w.say(app, 'hello');
    const id = w.open();
    expect(w.toy().rows.filter((r) => r.sessionId !== id)).toEqual([]);
    expect(w.toy().do('stop')).toEqual({ error: 'Nothing is running.' });   // the app chat runs; the owned chat does not
    expect(w.statuses(app).at(-1)).toBe('running');
    await w.settled(app, 1);
    expect(w.toy().do('say', 'own')).toMatchObject({ turn: expect.any(Number) });
    await w.settled(id, 1);
    expect(w.users(app)).toHaveLength(1);
    expect(w.toy().rows.every((r) => r.sessionId === id)).toBe(true);
  });

  it('openChat twice is refused while the first exists; the first id stays', async () => {
    const w = await boot();
    const id = w.open();
    expect(w.toy().do('openChat', w.cwd, 'Again')).toEqual({ error: 'This channel already has a chat.' });
    expect(w.owned()).toBe(id);
    expect(w.store.listSessions().filter((s) => s.title === 'Again')).toEqual([]);
    expect(w.toy().do('chat')).toEqual({ cwd: w.cwd, status: 'idle' });
  });

  it('a chat the mod did not make is never owned: the file holds only what openChat wrote, and a gone chat reads as gone', async () => {
    const w = await boot([], { owned: JSON.stringify({ 'toy-channel': 'ffffffffffff' }) });
    expect(w.toy().do('chat')).toEqual({ gone: true });
    expect(w.toy().do('say', 'x')).toEqual({ error: 'There is no chat.' });
    const app = await w.session();
    expect(w.toy().do('say', 'x')).toEqual({ error: 'There is no chat.' });
    expect(w.owned()).not.toBe(app);
  });

  it('openChat refuses a root and a too-wide folder with the words of the app', async () => {
    const w = await boot();
    for (const cwd of [path.parse(w.cwd).root, path.dirname(w.dir)]) {
      const app = await w.api('POST', '/api/sessions', { body: { cwd, engine: 'fake' } });
      expect(app.status).toBe(400);
      expect(w.toy().do('openChat', cwd, 'Toy')).toEqual({ error: app.json.error });
    }
    expect(fs.existsSync(path.join(w.dir, 'channel-chats.json'))).toBe(false);
  });
});

describe('isolation', () => {
  it('a throw in the toy row callback costs only the toy: the turn still ends with its turn_ended row', async () => {
    const w = await boot([{ text: 'FINE' }]);
    const id = w.open();
    w.toy().throwInRow = true;
    w.toy().do('say', 'go');
    await w.settled(id, 1);
    expect(w.toy().thrown).toBeGreaterThan(0);
    expect((w.rows(id, 'turn_ended')[0]!.data as { text: string }).text).toBe('FINE');
  });
});

describe('the seam facts of D6', () => {
  it('(a) say on idle returns the seq of its user message row; on a closed chat it reopens it and does the same', async () => {
    const w = await boot([{ text: 'ONE' }, { text: 'TWO' }]);
    const id = w.open();
    const first = w.toy().do('say', 'hi');
    expect(first).toEqual({ turn: w.users(id)[0]!.seq });
    expect(w.users(id)[0]!.data).toMatchObject({ role: 'user', text: 'hi' });
    await w.settled(id, 1);
    expect((await w.post(id, 'close')).status).toBe(200);
    await until(() => w.toy().do('chat').status === 'closed');
    const second = w.toy().do('say', 'again');
    expect(second).toEqual({ turn: w.users(id)[1]!.seq });
    expect(second.turn).toBeGreaterThan(first.turn);
    await w.settled(id, 2);
    expect(w.toy().do('chat').status).toBe('idle');
  });

  it('(b) a plain turn ends with status idle after turn_ended, and after turn_failed', async () => {
    const w = await boot([{ text: 'DONE' }]);
    const id = w.open();
    w.toy().do('say', 'ok');
    await w.settled(id, 1);
    const ended = w.rows(id, 'turn_ended')[0]!.seq;
    const idle = w.rows(id, 'status').filter((r) => (r.data as { status: string }).status === 'idle');
    expect(idle.at(-1)!.seq).toBeGreaterThan(ended);
    w.fake.push({ status: 401, headers: { 'content-type': 'application/json' }, body: '{"type":"error","error":{"type":"authentication_error","message":"no"}}' });
    w.toy().do('say', 'fail');
    await until(() => w.rows(id, 'turn_failed').length === 1 && w.rows(id).at(-1)?.type === 'status');
    const failed = w.rows(id, 'turn_failed')[0]!.seq;
    expect(w.rows(id).filter((r) => r.type === 'status' && r.seq > failed).map((r) => (r.data as { status: string }).status)).toEqual(['idle']);
    expect(w.rows(id).at(-1)).toMatchObject({ type: 'status', data: { status: 'idle' } });
  });

  it('(c) with auto-approve on a tool question logs no status waiting; with it off it does', async () => {
    const tool = { tools: [{ name: SHELL, input: { command: 'echo ran > ran.txt' } }], text: 'done' };
    const on = await boot([tool], { auto: true });
    const a = on.open();
    on.toy().do('say', 'run');
    await on.settled(a, 1);
    expect(on.rows(a, 'question').length).toBeGreaterThan(0);
    expect(on.statuses(a)).not.toContain('waiting');
    const off = await boot([tool]);
    const b = off.open();
    off.toy().do('say', 'run');
    await askedQuestion(off.store, b, 'tool');
    await until(() => off.statuses(b).includes('waiting'));
    expect(off.toy().do('chat').status).toBe('waiting');
  });

  it('(d) an app message during the turn logs card_queued', async () => {
    const w = await boot([{ text: 'SLOW', hangMs: 1500 }, { text: 'AFTER' }]);
    const id = w.open();
    w.toy().do('say', 'go');
    await until(() => w.toy().do('chat').status === 'running');
    expect((await w.say(id, 'steer')).status).toBe(200);
    await until(() => w.rows(id, 'card_queued').length === 1);
    expect(w.toy().rows.some((r) => r.type === 'card_queued')).toBe(true);
    await w.settled(id, 2); // the queued app message runs as its own turn once the first ends
  });

  it('(e) a background wake does not start while the chat is busy', async () => {
    const flags = tmpDir();
    const script = path.join(flags, 'wait.mjs');
    fs.writeFileSync(script, `import fs from 'node:fs';
setInterval(() => { if (fs.existsSync(process.argv[2])) process.exit(0); }, 50);`);
    const flag = path.join(flags, 'f1');
    const bg = { name: SHELL, input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}' '${flag}'`, background: true } };
    const w = await boot([{ tools: [bg], text: 'started' }, { text: 'SECOND', hangMs: 1500 }, { text: 'WOKE' }], { auto: true });
    const id = w.open();
    w.toy().do('say', 'go');
    await w.settled(id, 1);
    w.toy().do('say', 'again');
    await sleep(300);
    fs.writeFileSync(flag, 'x');
    await until(() => w.rows(id, 'bg_ended').length === 1);
    await sleep(500);
    const wakes = () => w.rows(id, 'message').filter((r) => (r.data as { by?: string }).by === 'reins');
    expect(w.toy().do('chat').status).toBe('running');
    expect(wakes()).toHaveLength(0);
    await until(() => wakes().length === 1);
    expect(wakes()[0]!.seq).toBeGreaterThan(w.rows(id, 'turn_ended')[1]!.seq);
    await w.settled(id, 3);
  });
});

describe('the host rules', () => {
  it('say while running or waiting returns busy and logs nothing; stop while waiting is refused and the card stays open', async () => {
    const run = await boot([{ text: 'SLOW', hangMs: 1500 }]);
    const a = run.open();
    run.toy().do('say', 'go');
    await until(() => run.toy().do('chat').status === 'running');
    const before = run.rows(a).length;
    expect(run.toy().do('say', 'more')).toEqual({ busy: true });
    expect(run.rows(a)).toHaveLength(before);
    expect(run.toy().do('stop')).toEqual({ ok: true });
    await until(() => run.toy().do('chat').status === 'idle');

    const wait = await boot([{ tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'done' }]);
    const b = wait.open();
    wait.toy().do('say', 'go');
    const q = await askedQuestion(wait.store, b, 'tool');
    await until(() => wait.toy().do('chat').status === 'waiting');
    const n = wait.rows(b).length;
    expect(wait.toy().do('say', 'allow')).toEqual({ busy: true });
    expect(wait.toy().do('stop')).toEqual({ error: 'The chat is waiting for an answer.' });
    expect(wait.rows(b)).toHaveLength(n);
    expect(openQuestions(wait.rows(b)).map((x) => x.id)).toEqual([q.id]);
  });

  it('say("/model m2") is plain text: logged as typed, the model and the global auto-approve unchanged', async () => {
    const w = await boot([{ text: 'ok' }]);
    const id = w.open();
    const model = w.store.getSession(id)!.model;
    const auto = readSetting(w.store, 'autoApprove');
    w.toy().do('say', '/model m2');
    await w.settled(id, 1);
    expect(w.users(id)[0]!.data).toMatchObject({ text: '/model m2' });
    expect(w.rows(id, 'settings')).toEqual([]);
    expect(w.store.getSession(id)!.model).toBe(model);
    for (const call of [['chat'], ['stop'], ['note', 'x'], ['say', 'again']]) w.toy().do(call[0]!, ...call.slice(1));
    expect(readSetting(w.store, 'autoApprove')).toBe(auto);
    expect(auto).toBe(false);
  });

  it('key reads the key store of the mod, never an env var; a key saved through the route is masked in a row that echoes it', async () => {
    process.env.X_TOKEN = 'from-the-env-0123456789';
    try {
      const w = await boot();
      expect(w.toy().do('key', 'X_TOKEN')).toBeUndefined();
      const secret = 'tok-0123456789abcdef';
      expect((await w.api('PUT', '/api/mods/toy-channel/key', { body: { key: secret, env: 'X_TOKEN' } })).status).toBe(200);
      expect(w.toy().do('key', 'X_TOKEN')).toBe(secret);
      const id = w.open();
      w.toy().do('note', `echo ${secret}`);
      const note = w.rows(id, 'note').at(-1)!;
      expect(JSON.stringify(note.data)).not.toContain(secret);
    } finally {
      delete process.env.X_TOKEN;
    }
  });
});

describe('the channel manifest', () => {
  const base = { reins: 1, id: 'c', kind: 'channel', version: '1', label: 'C', main: 'index.js', order: 1 };
  const problems = (over: object) => kindOf('channel')!.validate({ ...base, ...over }, { id: 'c', registry: new Registry() }).join(' ');
  it('provides.tools is refused; keys are 1 to 4 names; code is needed', () => {
    expect(problems({})).toBe('');
    expect(problems({ provides: { tools: ['x'] } })).toContain('a channel mod adds no tools');
    expect(problems({ keys: [{ env: 'A_KEY' }] })).toBe('');
    expect(problems({ keys: [] })).toContain('1 to 4');
    expect(problems({ keys: ['A', 'B', 'C', 'D', 'E'].map((env) => ({ env })) })).toContain('1 to 4');
    expect(problems({ keys: [{ env: 'bad name' }] })).toContain('variable name');
    expect(problems({ main: undefined })).toContain('needs code');
  });
});
