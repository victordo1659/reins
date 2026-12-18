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
