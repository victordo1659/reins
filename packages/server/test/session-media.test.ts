// W25 task G: attachments through the chat session. A message with media reaches the engine's turn(text, media); one sent while the agent works is a
// steer whose media reach the engine with the cards; the server rebuilds every ref a client names.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Media, OpenOptions } from '@reins/core';
import { put } from '../src/media.js';
import { openSession, type MakeEngine } from '../src/session.js';
import { openStore } from '../src/store.js';
import { recover } from '../src/recover.js';
import { chatMarkdown } from '../src/chat-export.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';
import { usePack } from './pack-helper.js';

usePack();
afterEach(cleanup);
vi.setConfig({ testTimeout: 90_000 });

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smedia-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const shot = (name = 'shot.png'): Media => ({ kind: 'image', mime: 'image/png', name, size: 240 * 1024, sha: 'a'.repeat(64), tokens: 1600 });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);

/** The scripted engine, wrapped to record what its turn() got and the cards the loop took mid-turn. */
function setup(script: TestTurn[] = []) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const turns: Array<{ text: string; media?: Media[] }> = [];
  const midCards: Array<string | { text: string; media: Media[] }> = [];
  const makeEngine: MakeEngine = (e) => {
    const eng = t.makeEngine(e);
    return {
      ...eng,
      open: async (opts: OpenOptions) => {
        const s = await eng.open({ ...opts, ...(opts.pendingCards ? { pendingCards: () => { const c = opts.pendingCards!(); midCards.push(...c); return c; } } : {}) });
        const turn = s.turn.bind(s);
        s.turn = (text, media) => { turns.push({ text, ...(media ? { media } : {}) }); return turn(text, media);};
        return s;
      },
    };
  };
  const row = store.createSession({ id: 's1', cwd: tmp(), engine: 'claude-sub' });
  const s = openSession({ store, makeEngine, dir: tmp() }, row, true);
  const rows = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as any);
  return { store, t, s, turns, midCards, rows };
}

describe('attachments in the chat session', () => {
  it('a plain message with media reaches turn(text, media), and its message row holds the refs', async () => {
    const x = setup([{ text: 'seen' }]);
    expect(x.s.message('what is this', [], undefined, [], [shot()])).toEqual({ ok: true });
    await x.s.idle();
    expect(x.turns).toEqual([{ text: 'what is this', media: [shot()] }]);
    expect(x.rows('message')).toEqual([{ role: 'user', text: 'what is this', media: [shot()], mark: true }]);
  });

  it('a message without media calls turn with the text alone', async () => {
    const x = setup();
    x.s.message('hello');
    await x.s.idle();
    expect(x.turns).toEqual([{ text: 'hello' }]);
  });

  it('media with tags is a 400, and nothing starts', async () => {
    const x = setup();
    const a = x.s.message('go', [{ tag: 'read-only' }], undefined, [], [shot()]);
    expect(a).toMatchObject({ ok: false, code: 400, error: 'Attachments cannot go with tags. Send them in a message of their own.' });
    expect(x.turns).toEqual([]);
  });

  it('a message with media while busy is a steer: the card_queued row has the media and the engine takes them mid-turn', async () => {
    const x = setup([{ tools: [{ tool: 'Read', hold: true }] }]);
    x.s.message('first');
    await until(() => x.t.turns.length === 1);
    expect(x.s.message('and this', [], undefined, [], [shot('late.png')])).toEqual({ ok: true });
    x.t.release();
    await x.s.idle();
    expect(x.rows('card_queued')).toEqual([{ card: 'and this', kind: 'steer', media: [shot('late.png')] }]);
    expect(x.midCards).toEqual([{ text: 'and this', media: [shot('late.png')] }]);
    expect(x.turns).toEqual([{ text: 'first' }]);   // taken mid-turn: not sent again
  });

  it('a steer of media alone that the turn did not take becomes the next turn, with its media', async () => {
    const x = setup([{ hold: true }, { text: 'second' }]);
    x.s.message('first');
    await until(() => x.t.turns.length === 1);
    x.s.message('', [], undefined, [], [shot()]);
    x.t.release();
    await x.s.idle();
    expect(x.turns).toEqual([{ text: 'first' }, { text: '', media: [shot()] }]);
    expect(x.rows('message')[1]).toEqual({ role: 'user', text: '', fromCards: true, media: [shot()] });
  });

  it('a stop drops the queued media into cards_unsent', async () => {
    const x = setup([{ hold: true }, { text: 'never' }]);
    x.s.message('first');
    await until(() => x.t.turns.length === 1);
    x.s.message('later', [], undefined, [], [shot()]);
    x.s.card('halt', 'stop');
    await x.s.idle();
    expect(x.rows('cards_unsent')).toEqual([{ cards: ['later'], media: [shot()] }]);
    expect(x.turns).toEqual([{ text: 'first' }]);
  });
});

describe('recover and export keep the media of a steer', () => {
  it('a steer queued before a crash is cards_unsent with its media, and the export names the file', () => {
    const store = openStore(':memory:');
    store.createSession({ id: 's1', cwd: tmp(), engine: 'claude-sub' });
    store.appendLog('s1', { type: 'card_queued', data: { card: 'look', kind: 'steer', media: [shot()] } });
    recover(store);
    const unsent = store.readLog('s1').filter((r) => r.type === 'cards_unsent').map((r) => r.data);
    expect(unsent).toEqual([{ cards: ['look'], media: [shot()] }]);
    const md = chatMarkdown({ title: 'T', cwd: '/x', rows: store.readLog('s1').concat([{ seq: 99, ts: 0, type: 'message', data: { role: 'user', text: 'hi', media: [shot()] } } as any]) });
    expect(md).toContain('[image shot.png, 240 KB]');
  });
});

describe('the message route', () => {
  it('rebuilds a forged ref from the stored file, and a sha with no file is a 400', async () => {
    const w = await bootLoop([{ text: 'ok' }]);
    const text = await put(w.dir, Readable.from([Buffer.from('plain words')]), 'notes.txt', (s) => s);
    const png = await put(w.dir, Readable.from([PNG]), 'p.png', (s) => s);
    const id = await w.session();
    // The client says it is a huge PNG; the stored bytes are text.
    const forged = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'look', media: [{ sha: text.sha, name: 'x.png', mime: 'image/png', kind: 'image', size: 9e9, tokens: 1 }, { sha: png.sha, name: 'p.png' }] } });
    expect(forged.status).toBe(200);
    await w.settled(id, 1);
    const media = (w.rows(id, 'message')[0]!.data as { media: Media[] }).media;
    expect(media[0]).toMatchObject({ sha: text.sha, mime: 'text/plain', kind: 'file', name: 'x.png', size: 11 });
    expect(media[1]).toMatchObject({ mime: 'image/png', kind: 'image', size: PNG.length });
    const missing = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'x', media: [{ sha: 'b'.repeat(64), name: 'n' }] } });
    expect(missing.status).toBe(400);
    const bad = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'x', media: [{ sha: '../etc/passwd', name: 'n' }] } });
    expect(bad.status).toBe(400);
  });

  it('media alone is a message; no text and no media is not; media with tags is a 400', async () => {
    const w = await bootLoop([{ text: 'ok' }]);
    const png = await put(w.dir, Readable.from([PNG]), 'p.png', (s) => s);
    const id = await w.session();
    expect((await w.api('POST', `/api/sessions/${id}/message`, { body: { media: [] } })).status).toBe(400);
    const tagged = await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'x', tags: [{ tag: 'read-only' }], media: [{ sha: png.sha, name: 'p.png' }] } });
    expect(tagged.status).toBe(400);
    expect(tagged.json.error).toContain('Attachments cannot go with tags');
    expect((await w.api('POST', `/api/sessions/${id}/message`, { body: { media: [{ sha: png.sha, name: 'p.png' }] } })).status).toBe(200);
    await w.settled(id, 1);
  });
});
