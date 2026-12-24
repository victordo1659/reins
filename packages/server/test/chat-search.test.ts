// W46 T2: the chat-search mod, GET /api/search?q=. A real server; chats over HTTP, rows put with store.appendLog.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Redactor } from '../src/secrets.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

interface Hit { sessionId: string; seq: number; ts: number; who: string; title: string; snippet: string; at: number }
const search = async (w: Awaited<ReturnType<typeof bootLoop>>, q: string) => w.api('GET', `/api/search?q=${encodeURIComponent(q)}`);

describe('GET /api/search', () => {
  it('finds a message and a reply, newest first, with who, seq and title', async () => {
    const w = await bootLoop();
    const a = await w.session();
    const b = await w.session();
    const m = w.store.appendLog(a, { type: 'message', data: { text: 'the blue whale' } });
    await new Promise((r) => setTimeout(r, 5));
    const e = w.store.appendLog(b, { type: 'engine', data: { type: 'text', text: 'whales sing' } });
    const r = await search(w, 'whale');
    expect(r.status).toBe(200);
    const hits = r.json as Hit[];
    expect(hits.map((h) => [h.sessionId, h.who, h.seq])).toEqual([[b, 'ai', e.seq], [a, 'you', m.seq]]);
    expect(typeof hits[0].title).toBe('string');
    expect(hits[1].snippet).toBe('the blue whale');
    expect(hits[1].snippet.slice(hits[1].at, hits[1].at + 5)).toBe('whale');
  });

  it('finds words of any alphabet in any case', async () => {
    const w = await bootLoop();
    const a = await w.session();
    for (const text of ['Привет, мир', 'ĐÀ NẴNG', 'ÇA VA', 'ΟΔΟΣ']) w.store.appendLog(a, { type: 'message', data: { text } });
    for (const [q, found] of [['привет', 'Привет, мир'], ['ПРИВЕТ', 'Привет, мир'], ['đà nẵng', 'ĐÀ NẴNG'], ['ça', 'ÇA VA'], ['οδος', 'ΟΔΟΣ']] as const) {
      const hits = (await search(w, q)).json as Hit[];
      expect(hits.map((h) => h.snippet), q).toEqual([found]);
      expect(hits[0]!.at, q).toBe(0);
    }
  });

  it('signs in the words are plain signs', async () => {
    const w = await bootLoop();
    const a = await w.session();
    for (const text of ['Знак [а-я]* здесь?', 'знак б здесь', '100%_done ^x']) w.store.appendLog(a, { type: 'message', data: { text } });
    for (const [q, n] of [['знак [а-я]*', 1], ['здесь?', 1], ['знак *', 0], ['я]', 1], ['%_D', 1], ['^X', 1]] as const) expect((await search(w, q)).json, q).toHaveLength(n);
  });

  it('a text sent while the agent worked is one hit, whether it was taken at once or became the next message', async () => {
    const w = await bootLoop();
    const a = await w.session();
    const card = (text: string, more: object = {}) => w.store.appendLog(a, { type: 'card_queued', data: { card: text, kind: 'steer', ...more } });
    const c = card('use the blue theme');
    w.store.appendLog(a, { type: 'engine', data: { type: 'card_delivered', card: 'use the blue theme', channel: 'mid-turn' } });
    expect(((await search(w, 'Blue')).json as Hit[]).map((h) => [h.seq, h.who, h.snippet])).toEqual([[c.seq, 'you', 'use the blue theme']]);
    card('later words');
    const m = w.store.appendLog(a, { type: 'message', data: { role: 'user', text: 'later words\n\nand more', fromCards: true } });
    expect(((await search(w, 'later')).json as Hit[]).map((h) => h.seq)).toEqual([m.seq]);
    card('auto zebra', { source: 'auto' });
    card('wake zebra', { by: 'reins' });
    card('stop zebra', { kind: 'stop' });
    expect((await search(w, 'zebra')).json).toEqual([]);
  });

  it('tool calls and command output are not hits', async () => {
    const w = await bootLoop();
    const a = await w.session();
    w.store.appendLog(a, { type: 'engine', data: { type: 'tool_call', text: 'whale', input: { cmd: 'whale' } } });
    w.store.appendLog(a, { type: 'command_output', data: { text: 'whale' } });
    expect((await search(w, 'whale')).json).toEqual([]);
  });

  it('refuses a short query, a non-GET, and a query that holds a saved key', async () => {
    const KEY = 'sk-test-0123456789abcdef';
    const redactor = new Redactor({ home: tmpDir(), env: { MY_KEY: KEY }, keyEnvNames: () => ['MY_KEY'] });
    const w = await bootLoop([], { redactor });
    const a = await w.session();
    w.store.appendLog(a, { type: 'message', data: { text: `use ${KEY} now` } });
    const s = await search(w, 'w');
    expect(s.status).toBe(400);
    expect(s.json.error ?? s.text).toContain('Type at least 2 letters.');
    expect((await search(w, '  w ')).status).toBe(400);
    expect((await search(w, 'x'.repeat(201))).status).toBe(400);
    const k = await search(w, KEY);
    expect(k.status).toBe(400);
    expect(k.json.error ?? k.text).toContain('That search holds a saved key.');
    expect((await w.api('POST', '/api/search?q=whale', { body: {} })).status).toBe(404);
    expect((await w.api('GET', '/api/search/x?q=whale')).status).toBe(404);
  });

  it('a reply holding a key saved later shows the placeholder in the snippet', async () => {
    const KEY = 'sk-late-0123456789abcdef';
    const env: NodeJS.ProcessEnv = {};
    const redactor = new Redactor({ home: tmpDir(), env, keyEnvNames: () => ['MY_KEY'] });
    const w = await bootLoop([], { redactor });
    const a = await w.session();
    w.store.appendLog(a, { type: 'engine', data: { type: 'text', text: `the token is ${KEY} ok` } });
    env.MY_KEY = KEY;
    redactor.refresh();
    const hits = (await search(w, 'token is')).json as Hit[];
    expect(hits).toHaveLength(1);
    expect(hits[0].snippet).not.toContain(KEY);
  });

  it('at most 3 hits per chat and 30 in all', async () => {
    const w = await bootLoop();
    const one = await w.session();
    for (let i = 0; i < 10; i++) w.store.appendLog(one, { type: 'message', data: { text: `needle ${i}` } });
    expect((await search(w, 'needle')).json).toHaveLength(3);
    for (let i = 0; i < 39; i++) {
      const id = await w.session();
      w.store.appendLog(id, { type: 'message', data: { text: 'needle again' } });
    }
    expect((await search(w, 'needle')).json).toHaveLength(30);
  });

  it('cuts the snippet to one line, 40 before and 100 after, with dots', async () => {
    const w = await bootLoop();
    const a = await w.session();
    const text = `${'a'.repeat(60)}\n\n  NEEDLE ${'b'.repeat(200)}`;
    w.store.appendLog(a, { type: 'message', data: { text } });
    const h = ((await search(w, 'needle')).json as Hit[])[0];
    expect(h.snippet).not.toMatch(/\n/);
    expect(h.snippet.startsWith('...')).toBe(true);
    expect(h.snippet.endsWith('...')).toBe(true);
    expect(h.snippet.slice(h.at, h.at + 6)).toBe('NEEDLE');
    expect(h.snippet.length).toBeLessThanOrEqual(40 + 6 + 100 + 6);
  });

  it('keeps `at` right on text whose lower case changes length', async () => {
    const w = await bootLoop();
    const a = await w.session();
    w.store.appendLog(a, { type: 'message', data: { text: 'İİİİ İİİİ target here' } });
    const h = ((await search(w, 'target')).json as Hit[])[0];
    expect(h.snippet.slice(h.at, h.at + 6)).toBe('target');
  });

  it('a deleted chat gives no hits', async () => {
    const w = await bootLoop();
    const a = await w.session();
    w.store.appendLog(a, { type: 'message', data: { text: 'ghost words' } });
    w.store.deleteSession(a);
    expect((await search(w, 'ghost')).json).toEqual([]);
  });

  it('a big log answers fast and never reads whole logs', async () => {
    const w = await bootLoop();
    const a = await w.session();
    const spy = vi.spyOn(w.store, 'readLog');
    for (let i = 0; i < 20_000; i++) w.store.appendLog(a, { type: 'message', data: { text: `row ${i}` } });
    const big = 'x'.repeat(100_000);
    for (let i = 0; i < 2_000; i++) w.store.appendLog(a, { type: 'engine', data: { type: 'tool_result', text: big } });
    w.store.appendLog(a, { type: 'message', data: { text: 'find the zebra' } });
    spy.mockClear();
    const t = Date.now();
    const r = await search(w, 'zebra');
    expect(Date.now() - t).toBeLessThan(1500);
    expect((r.json as Hit[]).length).toBe(1);
    expect(spy).not.toHaveBeenCalled();
  }, 120_000);

  it('answers 404 when the mod is switched off', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'disabled-mods.json'), '["chat-search"]');
    const w = await bootLoop([], { dir });
    expect((await search(w, 'whale')).status).toBe(404);
  });
});
