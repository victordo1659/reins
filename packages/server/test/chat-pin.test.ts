// W57 T5: a chat can be pinned. The pin is one column, it never counts as use, and every open window hears of it.
import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const T = 20_000;
type Boot = Awaited<ReturnType<typeof bootLoop>>;
const viewOf = async (w: Boot, id: string) => (await w.api('GET', '/api/state')).json.sessions.find((s: { id: string }) => s.id === id);

/** The app's event stream, read as text. */
async function listen(w: Boot) {
  const ctl = new AbortController();
  const res = await fetch(new URL(`/api/stream?token=${w.srv.token}`, w.srv.url), { signal: ctl.signal });
  let text = '';
  const done = (async () => { for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) text += Buffer.from(c).toString('utf8'); })().catch(() => {});
  return { count: () => text.split('event: chats\n').length - 1, stop: async () => { ctl.abort(); await done; } };
}

describe('pinned chats (W57 T5)', () => {
  it('pin and unpin show in /api/state, leave updated_at alone, and tell the open windows', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    const before = w.store.getSession(id)!.updatedAt;
    const rows = w.store.readLog(id).length;
    const ears = await listen(w);
    expect((await viewOf(w, id)).pinned).toBeUndefined();
    await new Promise((r) => setTimeout(r, 5));
    expect((await w.post(id, 'pin')).status).toBe(200);
    const at = (await viewOf(w, id)).pinned as number;
    expect(at).toBeGreaterThan(0);
    await expect.poll(ears.count).toBe(1);
    // a second pin (another window was first) keeps the chat's place
    expect((await w.post(id, 'pin')).status).toBe(200);
    expect((await viewOf(w, id)).pinned).toBe(at);
    await expect.poll(ears.count).toBe(2);
    expect((await w.post(id, 'unpin')).status).toBe(200);
    expect((await viewOf(w, id)).pinned).toBeUndefined();
    await expect.poll(ears.count).toBe(3);
    expect(w.store.getSession(id)!.updatedAt).toBe(before);
    expect(w.store.readLog(id).length).toBe(rows); // no log row: that would be "last used"
    await ears.stop();
  }, T);

  it('archive keeps the pin, unarchive brings the chat back pinned, delete removes it', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    await w.post(id, 'pin');
    const at = (await viewOf(w, id)).pinned;
    const ears = await listen(w);
    await w.post(id, 'close');
    expect(await viewOf(w, id)).toMatchObject({ archived: true, pinned: at });
    await expect.poll(ears.count).toBe(1); // W59: the other windows hear of archive
    await w.post(id, 'unarchive');
    expect((await viewOf(w, id)).pinned).toBe(at);
    await expect.poll(ears.count).toBe(2);
    const gone = await fetch(new URL(`/api/sessions/${id}`, w.srv.url), { method: 'DELETE', headers: { Authorization: `Bearer ${w.srv.token}` } });
    expect(gone.status).toBe(200);
    expect(w.store.getSession(id)).toBeUndefined();
    await expect.poll(ears.count).toBe(3); // and of delete
    await ears.stop();
  }, T);

  it('is kept after a restart, and a database made before the column gets it', () => {
    const file = path.join(tmpDir(), 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`create table sessions (id text primary key, cwd text not null, engine text not null, model text, effort text, title text,
      auto_approve integer not null default 0, engine_session_id text, created_at integer not null, updated_at integer not null);
      insert into sessions (id, cwd, engine, created_at, updated_at) values ('s1', '/x', 'e', 1, 1);`);
    old.close();
    const first = openStore(file);
    expect(first.getSession('s1')!.pinnedAt).toBeUndefined();
    first.setPinned('s1', 5);
    first.close();
    const again = openStore(file);
    expect(again.getSession('s1')).toMatchObject({ pinnedAt: 5, updatedAt: 1 });
    again.setPinned('s1', null);
    expect(again.getSession('s1')!.pinnedAt).toBeUndefined();
    again.close();
  });
});
