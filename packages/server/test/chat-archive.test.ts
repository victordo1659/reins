// W42 T3: Close archives a chat, a message or Unarchive brings it back, and Delete removes it for good.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, type Store } from '../src/store.js';
import { shellToolName } from '../src/loop/tools.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const T = 20_000;
/** The test helper has no DELETE call, so this sends it with the server's own token. */
const del = async (w: Awaited<ReturnType<typeof bootLoop>>, id: string) => {
  const r = await fetch(new URL(`/api/sessions/${id}`, w.srv.url), { method: 'DELETE', headers: { Authorization: `Bearer ${w.srv.token}` } });
  return { status: r.status, json: await r.json() as { error?: string; ok?: boolean } };
};
const archivedOf = async (w: Awaited<ReturnType<typeof bootLoop>>, id: string) =>
  (await w.api('GET', '/api/state')).json.sessions.find((s: { id: string }) => s.id === id).archived;

describe('archive (W42 T3)', () => {
  it('close sets archived in /api/state, unarchive clears it, and a message clears it', async () => {
    const w = await bootLoop([{ text: 'one back' }, { text: 'two back' }]);
    const id = await w.session();
    expect(await archivedOf(w, id)).toBeUndefined();
    expect((await w.post(id, 'close')).status).toBe(200);
    expect(await archivedOf(w, id)).toBe(true);
    expect((await w.post(id, 'unarchive')).status).toBe(200);
    expect(await archivedOf(w, id)).toBeUndefined();
    expect((await w.post(id, 'close')).status).toBe(200);
    expect(await archivedOf(w, id)).toBe(true);
    await w.say(id, 'back again');
    await w.settled(id, 1);
    expect(await archivedOf(w, id)).toBeUndefined();
  }, T);
});

describe('archive edge cases (W42 F1)', () => {
  it('a refused send keeps the chat archived', async () => {
    const w = await bootLoop([{ text: 'one back' }]);
    const id = await w.session();
    expect((await w.post(id, 'close')).status).toBe(200);
    const r = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'x', tags: [{ tag: 'no-such-tag' }] } });
    expect(r.status).toBe(400);
    expect(await archivedOf(w, id)).toBe(true);
  }, T);
});

describe('delete a chat (W42 T3)', () => {
  it('is refused while the chat is running or waiting', async () => {
    const w = await bootLoop([{ tools: [{ name: shellToolName(process.platform), input: { command: "node -e \"require('fs').writeFileSync('note.txt','x')\"" } }] }]);
    const id = await w.session();
    await w.say(id, 'write it');
    await askedQuestion(w.store, id, 'tool'); // the chat waits for an answer
    const r = await del(w, id);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('Stop the chat first.');
    expect(w.store.getSession(id)).toBeDefined();
  }, T);

  it('is refused for a chat of a parallel run', async () => {
    const w = await bootLoop([{}]);
    const base = tmpDir();
    const repo = path.join(base, 'repo');
    const dir = path.join(base, 'a');
    fs.mkdirSync(repo);
    fs.mkdirSync(dir);
    const made = await w.api('POST', '/api/parallel', { body: { title: 'Run', repo, tasks: [{ name: 'a', dir }] } });
    expect(made.status).toBe(200);
    const id = made.json.tasks[0].sessionId as string;
    const r = await del(w, id);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('This chat is part of a parallel run. Use Forget run on the Agents board.');
    expect(w.store.getSession(id)).toBeDefined();
  }, T);

  it('removes the rows, keeps a draft that named the chat (with no chat id), and answers 404 after', async () => {
    const w = await bootLoop([{ text: 'one back' }]);
    const id = await w.session();
    await w.say(id, 'one');
    await w.settled(id, 1);
    w.store.putDraft({ id: 'd_00000001', store: 'k', cwd: w.cwd, by: 'agent', state: 'open', title: 'T', createdAt: 1, sessionId: id, body: { what: 'note', title: 'T', text: 'x' } });
    expect(w.store.readLog(id).length).toBeGreaterThan(0);
    const r = await del(w, id);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(w.store.listSessions()).toEqual([]);
    expect(w.store.readLog(id)).toEqual([]);
    const d = w.store.getDraft('d_00000001')!;
    expect(d.title).toBe('T');
    expect(d.sessionId).toBeUndefined();
    expect((await w.api('GET', '/api/state')).json.sessions).toEqual([]);
    const gone = await del(w, id);
    expect(gone.status).toBe(404);
    expect(gone.json.error).toBe('No such chat.');
  }, T);

  it('removes the conversation and its long output from disk, keeps the usage, and leaves another chat alone', async () => {
    const w = await bootLoop([{ text: 'one back' }, { text: 'two back' }]);
    const conv = (id: string) => path.join(w.dir, 'conversations', `${w.store.getSession(id)!.engineSessionId}.jsonl`);
    const a = await w.session();
    await w.say(a, 'a private word');
    await w.settled(a, 1);
    const b = await w.session();
    await w.say(b, 'other');
    await w.settled(b, 1);
    const mine = conv(a);
    const other = conv(b);
    expect(fs.readFileSync(mine, 'utf8')).toContain('a private word');
    const out = mine.replace(/\.jsonl$/, '.out');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'long.txt'), 'x');
    const usage = async () => (await w.api('GET', '/api/usage?days=30')).json.days;
    const before = await usage();
    expect(before.length).toBeGreaterThan(0);
    expect((await del(w, a)).json).toEqual({ ok: true });
    expect(fs.existsSync(mine)).toBe(false);
    expect(fs.existsSync(out)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
    expect(await usage()).toEqual(before);
  }, T);

  it('counts the calls of an old file that the usage table never read, then removes it', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    w.store.updateSession(id, { engineSessionId: 'conv-old-1' });
    const file = path.join(w.dir, 'conversations', 'conv-old-1.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ t: 'msg', role: 'assistant', protocol: 'x', provider: 'prov', blocks: [{ type: 'text', text: 'hi' }], usage: { model: 'm1', input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cost: 0.5, at: Date.now() } })}\n`);
    expect((await del(w, id)).status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
    const days = (await w.api('GET', '/api/usage?days=30')).json.days as Array<{ model: string; cost: number }>;
    expect(days.filter((d) => d.model === 'm1').map((d) => d.cost)).toEqual([0.5]);
  }, T);

  it('takes the files of its helpers, never one that is only guessed or that another chat uses', () => {
    const store = openStore(':memory:');
    for (const id of ['s1', 's2']) store.createSession({ id, cwd: '/x', engine: 'e' });
    store.updateSession('s1', { engineSessionId: 'own' });
    store.updateSession('s2', { engineSessionId: 'theirs' });
    const row = (id: string, chat: string, sure = true) => ({ id, at: 1, provider: 'p', model: 'm', chat, who: 'helper' as const, sure });
    store.addCalls([row('own:1', 's1'), row('helper:1', 's1'), row('guess:1', 's1', false), row('both:1', 's1'), row('both:2', 's2'), row('theirs:1', 's1')]);
    expect(store.conversationsOf('s1').sort()).toEqual(['helper', 'own']);
    store.createSession({ id: 's3', cwd: '/x', engine: 'e' });
    store.updateSession('s3', { engineSessionId: 'own' });
    expect(store.conversationsOf('s1')).toEqual(['helper']);
    store.close();
  });

  it('deletes an archived (closed) chat', async () => {
    const w = await bootLoop([{ text: 'one back' }]);
    const id = await w.session();
    await w.say(id, 'one');
    await w.settled(id, 1);
    expect((await w.post(id, 'close')).status).toBe(200);
    expect((await del(w, id)).status).toBe(200);
    expect(w.store.listSessions()).toEqual([]);
  }, T);
});

describe('the archived column (W42 T3)', () => {
  it('a database made before the column gets it on open, and keeps its chats', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`create table sessions (id text primary key, cwd text not null, engine text not null, model text, effort text, title text,
      auto_approve integer not null default 0, engine_session_id text, created_at integer not null, updated_at integer not null);
      insert into sessions (id, cwd, engine, created_at, updated_at) values ('s1', '/x', 'e', 1, 1);`);
    old.close();
    const store: Store = openStore(file);
    expect(store.listSessions().map((s) => s.id)).toEqual(['s1']);
    expect(store.getSession('s1')!.archivedAt).toBeUndefined();
    store.setArchived('s1', 5);
    expect(store.getSession('s1')!.archivedAt).toBe(5);
    store.setArchived('s1', null);
    expect(store.getSession('s1')!.archivedAt).toBeUndefined();
  });
});
