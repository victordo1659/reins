// W39 T8: what the chats say back, against a scripted ChannelHost, a fake clock and the fake Discord on 127.0.0.1.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { LogRow } from '../src/store.js';
import type { ChannelChat, ChannelHost } from '../src/mods/types.js';
import { makeDiscord } from '../src/mods/discord/bridge.js';
import { Links } from '../src/mods/discord/links.js';
import { makeOutbound } from '../src/mods/discord/outbound.js';
import { createSender } from '../src/mods/discord/rest.js';
import { startFakeDiscord, type FakeDiscord, type RestRequest } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });

const CH = '300000000000000003';
const T1 = '310000000000000001';
const T2 = '310000000000000002';
const KEY = 'sk-SECRET0123456789abcdef';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) await s();
  await cleanup();
});

function clock() {
  let t = 1_000_000;
  const q: Array<{ at: number; fn: () => void }> = [];
  return {
    now: () => t,
    after: (ms: number, fn: () => void) => {
      const e = { at: t + ms, fn };
      q.push(e);
      return () => { const i = q.indexOf(e); if (i >= 0) q.splice(i, 1); };
    },
    /** Runs what is due within `ms`, in order; `settle` after each. */
    async advance(ms: number, settle: () => Promise<void>) {
      const end = t + ms;
      for (;;) {
        await settle();
        const e = q.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!e) break;
        q.splice(q.indexOf(e), 1);
        t = e.at;
        e.fn();
      }
      t = end;
    },
  };
}

function scripted(dir: string) {
  const logs = new Map<string, LogRow[]>();
  const subs = new Set<(row: LogRow) => void>();
  const chats = new Map<string, ChannelChat>();
  const open = new Map<string, Array<Record<string, unknown>>>();
  const media = new Map<string, Buffer>();
  const s = { logs, chats, open, media, auto: false, showReasoning: false, statusReactions: true, notes: [] as Array<[string, string]> };
  const chat = (id: string, over: Partial<ChannelChat> = {}) => {
    const c: ChannelChat = { id, cwd: 'E:\\proj', title: `Title ${id}`, status: 'idle', updatedAt: 0, provider: 'fake', model: 'm1', goal: '', spentUsd: 0, spentUnknown: false, ...chats.get(id), ...over };
    chats.set(id, c);
    return c;
  };
  const log = (id: string, type: string, data: Record<string, unknown>): number => {
    const rows = logs.get(id) ?? [];
    logs.set(id, rows);
    const row: LogRow = { sessionId: id, seq: rows.length + 1, ts: 0, type, data };
    rows.push(row);
    for (const f of subs) f(row);
    return row.seq;
  };
  const host: ChannelHost = {
    setting: (key) => key === 'discord.showReasoning' ? s.showReasoning : key === 'discord.statusReactions' ? s.statusReactions : undefined,
    dir, now: Date.now,
    key: (name) => (name === 'DISCORD_BOT_TOKEN' ? 'tok.token' : undefined),
    redact: (x) => x.split(KEY).join('[hidden]'),
    autoApprove: () => s.auto,
    chats: () => [...chats.values()],
    chat: (id) => chats.get(id),
    rows: (id, after = 0) => (logs.get(id) ?? []).filter((r) => r.seq > after),
    projects: () => [], open: () => ({ error: 'no' }),
    act: async (id, _action, body) => ({ ok: true, seqs: [log(id, 'message', { role: 'user', text: body.text as string })] }),
    commands: () => [], items: () => [], suggest: () => [],
    questions: (id) => open.get(id) ?? [],
    putMedia: async () => ({ error: 'no' }),
    readMedia: async (sha) => media.get(sha)!,
    fileMedia: async (_id, file) => (media.has(file) ? { sha: file, name: path.basename(file), size: media.get(file)!.length, mime: 'image/png' } : { error: 'This file is not there.' }),
    note: (id, text) => { s.notes.push([id, text]); log(id, 'note', { text }); },
    onRow: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };
  return { ...s, s, host, chat, log, subs };
}

async function setup(o: { threads?: string[]; bind?: boolean; before?: (h: ReturnType<typeof scripted>) => void } = {}) {
  const dir = tmpDir();
  const h = scripted(dir);
  const fd = await startFakeDiscord();
  stops.push(() => fd.stop());
  const time = clock();
  // a request on its way counts too: on a slow machine it reaches the fake later than one 40 ms look
  let flying = 0;
  const counted: typeof fetch = async (...a) => { flying++; try { return await fetch(...a); } finally { flying--; } };
  const settle = async () => {
    let n = -1;
    while (n !== fd.requests.length || flying) { n = fd.requests.length; await sleep(40); }
  };
  const folder = path.join(dir, 'discord');
  const threads = o.threads ?? [T1];
  const chatOf = (thread: string) => `c${thread.slice(-1)}`;
  const forbidden: Array<[string, number | undefined]> = [];
  const drops: string[] = [];
  const make = () => {
    const links = Links.load(folder);
    const sender = createSender({
      token: 'tok.token', api: fd.apiUrl, fetch: counted, redact: h.host.redact, after: async () => {},
      onDrop: (w) => drops.push(w), onFatal: () => {}, onForbidden: (c, code) => forbidden.push([c, code]),
    });
    const out = makeOutbound({ host: h.host, sender, links, save: () => links.save(), now: time.now, after: time.after });
    const off = h.host.onRow(out.onRow);
    const stop = async () => { off(); out.stop(); await sender.stop(); };
    stops.push(stop);
    return { links, sender, out, stop };
  };
  const first = make();
  first.links.link(CH, 'E:\\proj');
  for (const t of threads) h.chat(chatOf(t));
  o.before?.(h);
  if (o.bind !== false) for (const t of threads) { first.links.bind(t, chatOf(t), CH); first.out.bound(t); }
  first.links.save();

  const posted = (to = T1) => fd.requests.filter((r) => r.method === 'POST' && r.path === `/channels/${to}/messages`);
  const edits = (to = T1) => fd.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith(`/channels/${to}/messages/`));
  const idOf = (r: RestRequest) => String(1001 + fd.requests.indexOf(r));
  const isModelLine = (c: unknown) => String(c).startsWith('Model: ');
  const contentOf = (r: RestRequest) => String((r.body.payload ?? r.body).content);
  /** The thread as it reads now, model line left out. */
  const read = (to = T1) => posted(to)
    .filter((r) => !isModelLine(contentOf(r)))
    .map((r) => String(edits(to).filter((e) => e.path.endsWith(`/${idOf(r)}`)).at(-1)?.body.content ?? contentOf(r)));
  const run = (ms = 0) => time.advance(ms, settle);
  await run();
  return { ...h, fd, run, settle, make, posted, edits, read, contentOf, forbidden, drops, folder, ...first };
}

const user = (text: string, over: Record<string, unknown> = {}) => ({ role: 'user', text, ...over });
const eng = (type: string, over: Record<string, unknown>) => ({ type, ...over });

describe('the mirror (D7)', () => {
  it('an app message and steer show; what Discord sent does not', async () => {
    const w = await setup();
    w.log('c1', 'message', user('from the app'));
    w.out.fromDiscord('c1', [w.log('c1', 'message', user('from discord'))]);
    w.log('c1', 'card_queued', { card: 'hurry' });
    await w.run();
    expect(w.read()).toEqual(['App: from the app', 'App (steer): hurry']);
  });

  it('an app card sent while idle shows; the merge of a Discord steer does not', async () => {
    const w = await setup();
    w.log('c1', 'message', user('idle card', { fromCards: true }));
    w.out.fromDiscord('c1', [w.log('c1', 'card_queued', { card: 'steer' })]);
    w.log('c1', 'turn_ended', { text: '' });                                  // the real order: the turn ends, then the merge
    w.log('c1', 'message', user('steer', { fromCards: true }));
    w.log('c1', 'status', { status: 'idle' });
    w.log('c1', 'message', user('another card', { fromCards: true }));
    await w.run();
    expect(w.read()).toEqual(['App: idle card', 'App: another card']);
  });

  it('two rounds and a tool call are one message, edited at most once per 1.5 s; thinking never shows', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('thinking', { text: 'SECRET THOUGHT' }));
    w.log('c1', 'engine', eng('text', { text: 'first' }));
    await w.run();
    w.log('c1', 'engine', eng('tool_call', { tool: 'Bash', plain: 'Run the tests' }));
    w.log('c1', 'engine', eng('tool_result', { text: 'RAW OUTPUT' }));
    await w.run(1000);
    expect(w.edits()).toEqual([]);                                            // still inside the 1.5 s
    w.log('c1', 'engine', eng('text', { text: 'second' }));
    w.log('c1', 'status', { status: 'idle' });
    await w.run(500);
    expect(w.read()).toEqual(['first\n-# 🔧 Worked: 1 command\nsecond']);
    expect(w.edits()).toHaveLength(1);
    expect(w.fd.requests.map((r) => r.raw).join()).not.toMatch(/SECRET THOUGHT|RAW OUTPUT/);
  });

  it('posts thinking only when Discord reasoning is enabled', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('thinking', { text: 'hidden' }));
    await w.run();
    expect(w.read()).toEqual([]);

    w.s.showReasoning = true;
    w.log('c1', 'engine', eng('thinking', { text: 'first\n\nsecond' }));
    await w.run();
    expect(w.read()).toEqual(['-# 💭 first\n-# 💭 second']);
  });

  it('5,000 characters become three messages cut at line ends', async () => {
    const w = await setup();
    const line = 'x'.repeat(99);
    w.log('c1', 'engine', eng('text', { text: Array(50).fill(line).join('\n') }));
    await w.run();
    const parts = w.read();
    expect(parts).toHaveLength(3);
    for (const p of parts) { expect(p.length).toBeLessThanOrEqual(1900); expect(p.split('\n').every((l) => l === line)).toBe(true); }
  });

  it('400 tool calls in a row are one line in one message (W67)', async () => {
    const w = await setup();
    for (let i = 0; i < 400; i++) { w.log('c1', 'engine', eng('tool_call', { tool: 'Bash', plain: `Run ${i}` })); if (i % 40 === 0) await w.run(2000); }
    w.log('c1', 'engine', eng('text', { text: 'THE REPLY' }));
    await w.run(5000);
    expect(w.read()).toEqual(['-# 🔧 Worked: 400 commands\nTHE REPLY']);
  });

  it('a turn with hundreds of lines still shows its reply, in order, and nothing is cut', async () => {
    const w = await setup();
    for (let i = 0; i < 400; i++) { w.log('c1', 'engine', eng('text', { text: `Run ${i} ${'x'.repeat(90)}` })); if (i % 40 === 0) await w.run(2000); }
    w.log('c1', 'engine', eng('text', { text: 'THE REPLY' }));
    await w.run(5000);
    const all = w.read().join('\n');
    expect([...all.matchAll(/Run (\d+) /g)].map((m) => Number(m[1]))).toEqual([...Array(400).keys()]);
    expect(all.endsWith('THE REPLY')).toBe(true);
    expect(all).not.toContain('The rest is in the Reins app.');
    expect(w.drops).toEqual([]);
  });

  it('the reply to a steer goes below it, from the app and from Discord', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('text', { text: 'before' }));
    await w.run(2000);
    w.log('c1', 'card_queued', { card: 'done yet?' });
    w.log('c1', 'engine', eng('text', { text: 'yes' }));
    await w.run(2000);
    w.out.fromDiscord('c1', [w.log('c1', 'card_queued', { card: 'sure?' })]);
    w.log('c1', 'engine', eng('text', { text: 'very' }));
    await w.run(2000);
    expect(w.read()).toEqual(['before', 'App (steer): done yet?', 'yes', 'very']);
  });

  it('turn_ended speaks only when no text came; a failure is redacted and cut; a wake shows its line, then its reply', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('text', { text: 'said' }));
    w.log('c1', 'turn_ended', { text: 'said' });
    w.log('c1', 'status', { status: 'idle' });
    w.log('c1', 'turn_ended', { text: 'only at the end' });
    w.log('c1', 'status', { status: 'idle' });
    w.log('c1', 'turn_failed', { error: `bad ${KEY} ${'e'.repeat(400)}` });
    w.log('c1', 'message', user('job b1 ended\nmore', { by: 'reins' }));
    w.log('c1', 'engine', eng('text', { text: 'woken reply' }));
    await w.run();
    const [a, b, failed, ...rest] = w.read();
    expect([a, b]).toEqual(['said', 'only at the end']);
    expect(failed).toMatch(/^The turn failed: bad \[hidden\] e+$/);
    expect(failed!.length).toBe('The turn failed: '.length + 300);
    expect(rest).toEqual(['Reins woke this chat: job b1 ended', 'woken reply']);
  });

  it('a note the bridge wrote itself is not posted back', async () => {
    const w = await setup();
    w.log('c1', 'note', { text: 'A reply could not be sent to Discord (400). It is in this chat.' });
    w.log('c1', 'note', { text: 'Model set to m2.' });
    await w.run();
    expect(w.read()).toEqual(['-# Note: Model set to m2.']);
  });
});

describe('cards (D8)', () => {
  const q = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: 'tool', prompt: 'Bash', plain: 'Run ls', ...over });
  const ask = (w: Awaited<ReturnType<typeof setup>>, question: Record<string, unknown>) => {
    w.open.set('c1', [question]);
    w.log('c1', 'question', question);
  };

  it('a question answered in the same call posts nothing', async () => {
    const w = await setup();
    ask(w, q('aaaaaaaaaaaa'));
    w.open.set('c1', []);
    w.log('c1', 'answer', { questionId: 'aaaaaaaaaaaa', answer: 'y' });
    await w.run();
    expect(w.read()).toEqual([]);
    expect(w.edits().filter((e) => e.body.components)).toEqual([]);
  });

  it('a held question is a card; the answer edits it with who answered and drops the buttons', async () => {
    const w = await setup();
    const ids = ['aaaaaaaaaaa1', 'aaaaaaaaaaa2', 'aaaaaaaaaaa3'];
    for (const id of ids) { ask(w, q(id)); await w.run(); }
    expect(w.posted().filter((r) => r.body.components)).toHaveLength(3);
    w.log('c1', 'answer', { questionId: ids[0], answer: 'y' });
    w.out.fromDiscord('c1', [w.log('c1', 'answer', { questionId: ids[1], answer: 'n' })]);
    w.log('c1', 'answer', { questionId: ids[2], answer: 'y', by: 'auto' });
    await w.run();
    expect(w.read().map((c) => c.split('\n').at(-1))).toEqual(['Answered in the app: Allow', 'Answered in Discord: Deny', 'Answered automatically: Allow']);
    expect(w.edits().filter((e) => e.body.components).map((e) => e.body.components)).toEqual([[], [], []]);
  });

  it('a long card keeps its code block closed when it is asked and when it is answered', async () => {
    const w = await setup();
    const fences = (s: string) => s.match(/^```/gm)?.length ?? 0;
    // 1,200 of words and 600 of detail; and words that grow when Discord's marks are escaped
    const long = [q('aaaaaaaaaaa1', { kind: 'trust', prompt: 'p'.repeat(1200), detail: 'd'.repeat(600) }), q('aaaaaaaaaaa2', { plain: '_'.repeat(700), detail: 'd'.repeat(600) })];
    for (const c of long) { ask(w, c); await w.run(); }
    for (const c of w.read()) { expect(c.length).toBeLessThanOrEqual(1900); expect(fences(c)).toBe(2); }
    for (const c of long) w.log('c1', 'answer', { questionId: c.id, answer: 'y' });
    await w.run();
    expect(w.read()).toHaveLength(2);
    for (const c of w.read()) {
      expect(c.length).toBeLessThanOrEqual(1900);
      expect(fences(c)).toBe(2);
      expect(c).toMatch(/d\n```\nAnswered in the app: \w+$/);
    }
  });

  it('a spending limit is one app-only line; open cards are posted when a thread is bound again', async () => {
    const w = await setup();
    ask(w, q('bbbbbbbbbbbb', { kind: 'usd', prompt: 'raise' }));
    await w.run();
    expect(w.read()).toEqual(['Reins is waiting for an answer in the app: a spending limit.']);
    await w.stop();
    const again = w.make();
    again.out.bound(T1);
    await w.run();
    expect(w.read()).toHaveLength(2);
  });
});

describe('model announcements, goals and errors', () => {
  it('posts one model line before the first reply in a new thread', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('text', { text: 'First reply' }));
    await w.run();
    expect(w.posted().map(w.contentOf)).toEqual(['Model: m1', 'First reply']);
    expect(w.edits()).toEqual([]);
  });

  it('posts the model line once: later model and effort changes have the server notes', async () => {
    const w = await setup();
    w.chat('c1', { model: 'fake:m2' });
    w.log('c1', 'settings', { model: 'fake:m2' });
    await w.run();
    w.chat('c1', { effort: 'hi', effortLabel: 'High' });
    w.log('c1', 'settings', { effort: 'hi' });
    w.log('c1', 'settings', { effort: 'hi' });
    await w.run(10_000);
    expect(w.posted().map(w.contentOf)).toEqual(['Model: m1']);
    expect(w.edits()).toEqual([]);
  });

  it('keeps goal notes and leaves the model line alone on unrelated changes', async () => {
    const w = await setup({ threads: [T1, T2] });
    w.chat('c1', { goal: 'ship it' });
    w.log('c1', 'goal', { text: 'ship it' });
    w.chat('c1', { goal: '', spentUsd: 1, status: 'running', title: 'Renamed' });
    w.log('c1', 'goal', { text: '' });
    w.log('c1', 'settings', { title: 'Renamed' });
    w.log('c1', 'status', { status: 'running' });
    w.s.auto = true;
    w.log('elsewhere', 'settings', { autoApprove: true });
    await w.run(10_000);
    expect(w.posted().map(w.contentOf)).toEqual(['Model: m1', 'Goal set: ship it', 'Goal cleared.']);
    expect(w.posted(T2).map(w.contentOf)).toEqual(['Model: m1']);
    expect([...w.edits(), ...w.edits(T2)]).toEqual([]);
  });

  it('10008 on the live message posts the rest as a new one', async () => {
    const w = await setup();
    w.log('c1', 'engine', eng('text', { text: 'one' }));
    await w.run();
    w.fd.route('PATCH', `/channels/${T1}/messages/${String(1001 + w.fd.requests.indexOf(w.posted().at(-1)!))}`, { status: 404, code: 10008 });
    w.log('c1', 'engine', eng('text', { text: 'two' }));
    await w.run(1500);
    expect(w.posted().at(-1)!.body.content).toBe('one\ntwo');
  });
});

describe('files (D10)', () => {
  it('app images and shown tool media upload; one too big, or refused with 413, is a line', async () => {
    const w = await setup();
    w.media.set('s1', Buffer.from('abc'));
    w.media.set('s2', Buffer.from('de'));
    w.log('c1', 'message', user('', { media: [{ sha: 's1', name: 'a.png', size: 3 }] }));
    w.log('c1', 'engine', eng('tool_result', { show: true, media: [{ sha: 's2', name: 'b.png', size: 2 }] }));
    w.log('c1', 'engine', eng('tool_result', { media: [{ sha: 's2', name: 'hidden.png', size: 2 }] }));
    w.log('c1', 'engine', eng('tool_result', { show: true, media: [{ sha: 's9', name: 'huge.bin', size: 21 * 1024 * 1024 }] }));
    await w.run();
    expect(w.posted().flatMap((r) => r.body.files ?? [])).toEqual([{ name: 'a.png', size: 3 }, { name: 'b.png', size: 2 }]);
    expect(w.read()).toContain('The file huge.bin (21.0 MB) is too big for Discord. It is in the Reins app.');
    w.fd.route('POST', `/channels/${T1}/messages`, { status: 413 }, {});
    w.log('c1', 'engine', eng('tool_result', { show: true, media: [{ sha: 's1', name: 'c.png', size: 3 }] }));
    await w.run();
    expect(w.read()).toContain('The file c.png (0.0 MB) is too big for Discord. It is in the Reins app.');
  });

  it('a playbook that waits for an OK: the words, then the pictures, then the buttons', async () => {
    const w = await setup();
    w.media.set('jobs/day.jpg', Buffer.from('abc'));
    w.media.set('jobs/night.jpg', Buffer.from('abcd'));
    const about = 'Is this look OK?\n![day](jobs/day.jpg)\n![night](jobs/night.jpg)';
    const gate = { id: 'abababababab', kind: 'gate', prompt: 'approve / changes <note> / stop', about };
    const before = w.posted().length;
    w.log('c1', 'engine', eng('text', { text: about }));
    w.open.set('c1', [gate]);
    w.log('c1', 'question', gate);
    await w.run();
    await w.run();
    const sent = w.posted().slice(before).map((r) => (r.body.files ? 'file' : r.body.components ? 'buttons' : 'words'));
    expect(sent).toEqual(['words', 'file', 'file', 'buttons']);
    expect(w.read().at(-1)).toBe('Reins asks: is what is shown above OK?');
  });

  it('a picture the reply names by path uploads; one that is not there is said; code and web pictures are left alone', async () => {
    const w = await setup();
    w.media.set('jobs/look.jpg', Buffer.from('abc'));
    w.log('c1', 'engine', eng('text', { text: 'Look:\n![the look](jobs/look.jpg)\n![x](nope.png) `![c](code.png)` ![w](https://a.b/c.png)' }));
    await w.run();
    await w.run();
    expect(w.posted().flatMap((r) => r.body.files ?? [])).toEqual([{ name: 'look.jpg', size: 3 }]);
    expect(w.read()).toContain('The file nope.png could not be sent. This file is not there.');
    expect(w.read()).not.toContain('The file code.png');
    expect(w.read()).not.toContain('The file https');
  });

  it('a file that cannot be read is said in the thread', async () => {
    const w = await setup();
    w.host.readMedia = async () => { throw new Error('gone'); };
    w.log('c1', 'engine', eng('tool_result', { show: true, media: [{ sha: 's1', name: 'a.png', size: 3 }] }));
    await w.run();
    await w.run();
    expect(w.read()).toContain('The file a.png could not be sent.');
  });

  it('a key is masked in every POST, PATCH and file name', async () => {
    const w = await setup({ before: (h) => { h.chat('c1', { title: `t ${KEY}`, goal: KEY }); } });
    w.media.set('s1', Buffer.from('abc'));
    w.log('c1', 'message', user(`m ${KEY}`, { media: [{ sha: 's1', name: `${KEY}.png`, size: 3 }] }));
    w.log('c1', 'engine', eng('text', { text: `a ${KEY}` }));
    await w.run();
    w.log('c1', 'engine', eng('text', { text: `b ${KEY}` }));
    w.log('c1', 'settings', { title: `n ${KEY}` });
    const question = { id: 'cccccccccccc', kind: 'tool', prompt: `p ${KEY}`, detail: KEY };
    w.open.set('c1', [question]);
    w.log('c1', 'question', question);
    await w.run(1500);
    w.log('c1', 'answer', { questionId: 'cccccccccccc', answer: `y ${KEY}` });
    await w.run(20_000);
    expect(w.fd.requests.filter((r) => r.method === 'PATCH').length).toBeGreaterThan(1);
    for (const r of w.fd.requests) expect(r.raw).not.toContain(KEY);
  });
});

describe('status reactions', () => {
  const path = (emoji: string, channel = T1, message = '100') => `/channels/${channel}/messages/${message}/reactions/${encodeURIComponent(emoji)}/@me`;
  const requests = (w: Awaited<ReturnType<typeof setup>>) => w.fd.requests
    .filter((r) => r.path.includes('/reactions/')).map((r) => `${r.method} ${decodeURIComponent(r.path.split('/').at(-2)!)}`);
  const allow = (w: Awaited<ReturnType<typeof setup>>, channel = T1, message = '100') => {
    for (const emoji of ['👀', '🧠', '🔧', '✋', '✅', '❌']) {
      w.fd.route('PUT', path(emoji, channel, message), { status: 204 });
      w.fd.route('DELETE', path(emoji, channel, message), { status: 204 });
    }
  };

  it('replaces the status at most every 1.5 s and sends the latest pending state', async () => {
    const w = await setup();
    allow(w, CH);
    w.out.received(T1, 'c1', CH, '100');
    w.log('c1', 'status', { status: 'running' });
    w.log('c1', 'engine', eng('thinking', {}));
    await w.run(1499);
    expect(requests(w)).toEqual(['PUT 👀']);
    await w.run(1);
    expect(requests(w)).toEqual(['PUT 👀', 'DELETE 👀', 'PUT 🧠']);
    w.log('c1', 'engine', eng('tool_call', {}));
    await w.run(1500);
    expect(requests(w).slice(-2)).toEqual(['DELETE 🧠', 'PUT 🔧']);
    w.log('c1', 'status', { status: 'waiting' });
    await w.run(1500);
    expect(requests(w).slice(-2)).toEqual(['DELETE 🔧', 'PUT ✋']);
    w.log('c1', 'engine', eng('thinking', {}));
    w.log('c1', 'turn_ended', { text: 'Done' });
    await w.run(1500);
    expect(requests(w)).toEqual(['PUT 👀', 'DELETE 👀', 'PUT 🧠', 'DELETE 🧠', 'PUT 🔧', 'DELETE 🔧', 'PUT ✋', 'DELETE ✋', 'PUT ✅']);
    expect(w.fd.requests.filter((r) => r.path.includes('/reactions/')).every((r) => r.path.startsWith(`/channels/${CH}/messages/100/`))).toBe(true);
  });

  it('tracks the newest batched message through failure and keeps a refused reaction quiet', async () => {
    const w = await setup();
    w.fd.route('PUT', path('👀'), { status: 403, code: 50013 });
    allow(w, T1, '101');
    w.out.received(T1, 'c1', T1, '100');
    w.chat('c1', { status: 'running' });
    w.log('c1', 'status', { status: 'running' });
    await w.run();
    w.out.received(T1, 'c1', T1, '101');
    w.log('c1', 'engine', eng('thinking', {}));
    w.log('c1', 'engine', eng('text', { text: 'Still replying' }));
    await w.run(1500);
    expect(requests(w)).toEqual(['PUT 👀', 'PUT 👀']);
    expect(w.read()).toContain('Still replying');
    w.log('c1', 'turn_failed', { error: 'Stopped' });
    w.log('c1', 'turn_ended', { text: '', cost: 1 });
    await w.run();
    expect(requests(w)).toEqual(['PUT 👀', 'PUT 👀', 'DELETE 👀', 'PUT ❌']);
    expect(w.forbidden).toEqual([]);
    expect(w.drops).toEqual([]);
  });

  it('a review or learn cost row (by) is not the turn end: no succeeded reaction', async () => {
    const w = await setup();
    allow(w);
    w.out.received(T1, 'c1', T1, '100');
    w.log('c1', 'turn_ended', { text: '', by: 'review', cost: 0.1 });
    w.log('c1', 'turn_ended', { text: '', by: 'learn', cost: 0.1 });
    await w.run(1500);
    expect(requests(w).filter((r) => r.includes('✅'))).toEqual([]);
  });

  it('reads the setting again before sending a pending change', async () => {
    const w = await setup();
    allow(w);
    w.s.statusReactions = false;
    w.out.received(T1, 'c1', T1, '99');
    w.log('c1', 'turn_ended', {});
    await w.run(1500);
    expect(requests(w)).toEqual([]);
    w.s.statusReactions = true;
    w.out.received(T1, 'c1', T1, '100');
    w.log('c1', 'turn_ended', {});
    await w.run();
    w.s.statusReactions = false;
    await w.run(1500);
    expect(requests(w)).toEqual(['PUT 👀']);
  });
});

describe('typing', () => {
  const typings = (w: Awaited<ReturnType<typeof setup>>) => w.fd.requestsFor('POST', /\/typing$/).length;

  it('is on while the chat runs, again every 8 s, and stops when it is not running', async () => {
    const w = await setup();
    for (const status of ['idle', 'waiting', 'closed'] as const) {
      w.chat('c1', { status: 'running' });
      w.log('c1', 'status', { status: 'running' });
      const k = typings(w);
      await w.run();
      expect(typings(w)).toBe(k + 1);
      await w.run(16_000);
      expect(typings(w)).toBe(k + 3);
      w.chat('c1', { status });
      w.log('c1', 'status', { status });
      await w.run(20_000);
      expect(typings(w)).toBe(k + 3);
    }
  });

  it('a failure says nothing and blocks nothing', async () => {
    const w = await setup();
    w.fd.route('POST', `/channels/${T1}/typing`, { status: 403, code: 50013 });
    w.chat('c1', { status: 'running' });
    w.log('c1', 'status', { status: 'running' });
    await w.run();
    w.log('c1', 'message', user('still here'));
    await w.run();
    expect(w.read()).toEqual(['App: still here']);
    expect(w.forbidden).toEqual([]);
    expect(w.drops).toEqual([]);
  });
});

describe('history of a newly bound thread', () => {
  const past = (h: ReturnType<typeof scripted>, pairs: number) => {
    for (let i = 1; i <= pairs; i++) {
      h.log('c1', 'message', user(`q${i}`));
      h.log('c1', 'engine', eng('thinking', { text: 'THOUGHT' }));
      h.log('c1', 'engine', eng('tool_call', { tool: 'Bash' }));
      h.log('c1', 'engine', eng('tool_result', { text: 'RAW' }));
      h.log('c1', 'engine', eng('text', { text: `a${i}` }));
      h.log('c1', 'turn_ended', { text: `a${i}` });
    }
  };

  it('posts the last pairs that fit in 10 messages, then the model line; no thinking, no tools', async () => {
    const w = await setup({ before: (h) => past(h, 12) });
    const bodies = w.posted().map(w.contentOf);
    expect(bodies.slice(0, -1)).toEqual([8, 9, 10, 11, 12].flatMap((i) => [`App: q${i}`, `a${i}`]));
    expect(bodies.at(-1)).toBe('Model: m1');
    expect(w.links.bindingOf(T1)!.seq).toBe(72);
    w.log('c1', 'message', user('new'));
    await w.run();
    expect(w.read().at(-1)).toBe('App: new');
    expect(w.read()).toHaveLength(11);
  });

  it('one long reply is cut to 1,900 per message and 10 messages', async () => {
    const w = await setup({ before: (h) => { h.log('c1', 'message', user('q')); h.log('c1', 'turn_ended', { text: Array(300).fill('y'.repeat(99)).join('\n') }); } });
    const parts = w.read();
    expect(parts).toHaveLength(10);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(1900);
  });
});

describe('catching up after being offline', () => {
  it('mirrors the rows after the saved seq, once', async () => {
    const w = await setup();
    w.log('c1', 'message', user('seen'));
    await w.run();
    await w.stop();
    w.log('c1', 'message', user('while off'));
    w.log('c1', 'engine', eng('text', { text: 'reply while off' }));
    w.log('c1', 'status', { status: 'idle' });
    const again = w.make();
    expect(again.links.bindingOf(T1)!.seq).toBe(1);
    w.log('c1', 'note', { text: 'before the thread is checked' });             // read from the log, not mirrored early
    again.out.bound(T1);
    await w.run(20_000);
    again.out.bound(T1);
    await w.run(20_000);
    expect(w.read()).toEqual(['App: seen', 'App: while off', 'reply while off', '-# Note: before the thread is checked']);
  });

  it('over 30 rows: one line for the earlier ones, then the last 30', async () => {
    const w = await setup();
    await w.stop();
    for (let i = 1; i <= 40; i++) w.log('c1', 'goal', { text: `g${i}` });
    w.make().out.bound(T1);
    await w.run();
    const got = w.read();
    expect(got[0]).toBe('Earlier activity is in the Reins app.');
    expect(got.slice(1)).toEqual(Array.from({ length: 30 }, (_, i) => `Goal set: g${i + 11}`));
  });

  it('two threads of 30 rows each lose none to the send queue', async () => {
    const w = await setup({ threads: [T1, T2] });
    await w.stop();
    for (const c of ['c1', 'c2']) for (let i = 0; i < 30; i++) w.log(c, 'goal', { text: `g${i}` });
    const again = w.make();
    again.out.bound(T1);
    again.out.bound(T2);
    await w.run();
    for (const t of [T1, T2]) expect(w.read(t)).toHaveLength(30);
    expect(w.drops.filter((d) => d.startsWith('A reply'))).toEqual([]);
  });
});

describe('through the bridge', () => {
  const GUILD = '200000000000000002';
  const BOT = '100000000000000001';

  async function live() {
    const dir = tmpDir();
    const folder = path.join(dir, 'discord');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ bot: BOT, guild: GUILD, users: ['400000000000000004'] }));
    fs.writeFileSync(path.join(folder, 'links.json'), JSON.stringify({ v: 1, channels: { [CH]: { cwd: 'E:\\proj' } }, threads: { [T1]: { chat: 'c1', channel: CH }, [T2]: { chat: 'c2', channel: CH } } }));
    const h = scripted(dir);
    h.chat('c1');
    h.chat('c2');
    const fd: FakeDiscord = await startFakeDiscord({ user: { id: BOT } });
    fd.channel(CH, { type: 0, guild_id: GUILD, permission_overwrites: [{ id: GUILD, type: 0, deny: '1024' }] });
    stops.push(() => fd.stop());
    const ch = makeDiscord(h.host, { gateway: fd.gatewayUrl, api: fd.apiUrl, wait: async () => {}, rand: () => 0 });
    stops.push(() => ch.stop());
    ch.start();
    const posts = (to: string) => fd.requestsFor('POST', new RegExp(`^/channels/${to}/messages$`)).map((r) => String(r.body.content));
    await until(() => posts(T1).length > 0 && posts(T2).length > 0, 8000);   // both model lines: bound at READY
    return { ...h, fd, ch, posts };
  }

  it('rows reach their thread; 50001 blocks one thread with one note; 10003 unbinds; stop unsubscribes', async () => {
    const w = await live();
    w.log('c1', 'message', user('hello'));
    await until(() => w.posts(T1).includes('App: hello'), 8000);
    w.fd.route('POST', `/channels/${T1}/messages`, { status: 403, code: 50001 });
    w.log('c1', 'message', user('refused'));
    await until(() => w.s.notes.length === 1, 8000);
    w.log('c1', 'message', user('dropped'));
    w.log('c2', 'message', user('other thread'));
    await until(() => w.posts(T2).includes('App: other thread'), 8000);
    await sleep(100);
    expect(w.s.notes).toHaveLength(1);
    expect(w.posts(T1)).not.toContain('App: dropped');
    w.fd.route('POST', `/channels/${T2}/messages`, { status: 404, code: 10003 });
    w.log('c2', 'message', user('gone'));
    await until(() => w.subs.size > 0 && w.posts(T2).includes('App: gone'), 8000);
    await sleep(100);
    const k = w.fd.requests.length;
    w.log('c2', 'message', user('unbound'));
    await sleep(100);
    expect(w.fd.requests.length).toBe(k);
    const subscribed = w.subs.size;
    await w.ch.stop();
    expect(w.subs.size).toBe(subscribed - 2); // outbound's and the app-chat watcher's; the interaction side keeps its own until the server drops it
  });
});
