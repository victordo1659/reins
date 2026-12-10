// The HTTP API and the SSE stream (plan 15d 3b.6 lines 1500-1552, 3b.7 line 1553, 3b.8 HTTP tests).
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createCatalog } from '../src/catalog.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { takeLock } from '../src/lock.js';
import { tagCatalogue } from '../src/tags.js';
import { shellToolName } from '../src/loop/tools.js';
import { FAKE_PROVIDER, until } from './helpers.js';
import { tempHome } from './mods-harness.js';
import { askedQuestion, bootLoop, cleanup, openStream, PROBE, request, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const TURN = { text: 'ONE' };
const GOOD = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';

describe('auth, Host and Origin (3b.6 1514-1521, 1552)', () => {
  it('every /api request needs the bearer token; without it nothing is created', async () => {
    const w = await bootLoop();
    const post = (headers: Record<string, string>) =>
      request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd, engine: FAKE_PROVIDER }, auth: false, headers });
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: `Bearer ${'0'.repeat(64)}` })).status).toBe(401);
    expect((await post({ authorization: w.srv.token })).status).toBe(401);
    expect((await request(w.srv, 'GET', '/api/state', { auth: false })).status).toBe(401);
    expect(w.store.listSessions()).toEqual([]);
    expect((await w.api('GET', '/api/state')).status).toBe(200);
  });

  it('Host must be exactly 127.0.0.1:<port>', async () => {
    const w = await bootLoop();
    const port = w.srv.port;
    for (const host of [`localhost:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `evil.example:${port}`, `127.0.0.1:${port}.evil.example`]) {
      const r = await w.api('GET', '/api/state', { headers: { host } });
      expect(r.status, host).toBe(403);
    }
    expect((await w.api('GET', '/api/state', { headers: { host: `127.0.0.1:${port}` } })).status).toBe(200);
  });

  it('an Origin that is not http://127.0.0.1:<port> is refused; no Origin, or the right one, is fine', async () => {
    const w = await bootLoop();
    const port = w.srv.port;
    const started = w.probes(); // one probe for each installed provider
    for (const origin of ['http://evil.example', `http://localhost:${port}`, `http://127.0.0.1:${port + 1}`, 'null']) {
      const r = await w.api('POST', '/api/state/probe', { headers: { origin } });
      expect(r.status, origin).toBe(403);
    }
    expect(w.probes()).toBe(started); // the refused posts probed nothing
    expect((await w.api('POST', '/api/state/probe', { headers: { origin: `http://127.0.0.1:${port}` } })).status).toBe(200);
    expect((await w.api('GET', '/api/state')).status).toBe(200);
  });

  it('?token= works on /api/stream only', async () => {
    const w = await bootLoop();
    const q = (p: string) => request(w.srv, 'GET', `${p}?token=${w.srv.token}`, { auth: false });
    expect((await q('/api/state')).status).toBe(401);
    expect((await q('/api/palette?cwd=%2F')).status).toBe(401);
    const s = openStream(w.srv);
    const res = await s.ready;
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect((await request(w.srv, 'GET', '/api/stream', { auth: false })).status).toBe(401);
  });

  it('listens on 127.0.0.1 only: the port refuses a connection on the machine\'s other addresses', async () => {
    const w = await bootLoop();
    const other = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
    if (!other) return; // a machine with loopback only has no other address to try
    const outcome = await new Promise<string>((resolve) => {
      const c = net.connect(w.srv.port, other.address);
      c.on('connect', () => { c.destroy(); resolve('connected'); });
      c.on('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'error'));
    });
    expect(outcome).toBe('ECONNREFUSED');
  });

  it('a non-ASCII ?token= with the right character count is 401, and the server stays up', async () => {
    const w = await bootLoop();
    const bad = `${'a'.repeat(63)}é`;
    expect(bad).toHaveLength(w.srv.token.length);
    const r = await request(w.srv, 'GET', `/api/stream?token=${encodeURIComponent(bad)}`, { auth: false });
    expect(r.status).toBe(401);
    expect((await w.api('GET', '/api/state')).status).toBe(200);
  });
});

describe('body cap, errors and headers (3b.6 1520-1521, 1552)', () => {
  it('a body over 1 MB is 413 and does nothing; one just under it goes through', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const big = await w.api('POST', `/api/sessions/${id}/message`, { raw: JSON.stringify({ text: 'x'.repeat(1024 * 1024 + 10) }) });
    expect(big.status).toBe(413);
    expect(big.json.error).toContain('1 MB');
    expect(w.rows(id, 'message')).toEqual([]);
    const under = await w.post(id, 'settings', { title: 'y'.repeat(1024 * 1024 - 100) });
    expect(under.status).toBe(200);
    expect(w.rows(id, 'settings')).toHaveLength(1);
    expect((await w.api('GET', '/api/state')).status).toBe(200);
  });

  it('every response carries Referrer-Policy, and an error is exactly { error } with no stack', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const replies = [
      await w.api('GET', '/api/state'),
      await request(w.srv, 'GET', '/api/state', { auth: false }),
      await w.api('GET', '/nope'),
      await w.api('GET', '/api/nope'),
      await w.api('GET', '/api/state', { headers: { host: 'evil.example' } }),
      await w.api('POST', '/api/sessions', { raw: '{oops' }),
    ];
    for (const r of replies) expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(replies.map((r) => r.status)).toEqual([200, 401, 404, 404, 403, 400]);
    for (const r of replies.slice(1)) {
      expect(Object.keys(r.json)).toEqual(['error']);
      expect(r.json.error).toEqual(expect.any(String));
    }
    w.store.close();
    const broken = await w.api('GET', `/api/sessions/${id}/log`);
    expect(broken.status).toBe(500);
    expect(broken.headers['referrer-policy']).toBe('no-referrer');
    expect(Object.keys(broken.json)).toEqual(['error']);
    expect(broken.json.error).toBe('Internal error.');
    expect(broken.text).not.toMatch(/\n\s+at |\.ts:\d+/);
  });

  it('bad input is 400, an unknown session or route is 404, and nothing is logged for them', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const file = path.join(w.cwd, 'plain.txt');
    fs.writeFileSync(file, 'x');
    const create = (body: unknown) => w.api('POST', '/api/sessions', { body });
    const cases: Array<[string, number, Promise<{ status: number }>]> = [
      ['no cwd', 400, create({ engine: FAKE_PROVIDER })],
      ['relative cwd', 400, create({ cwd: 'rel', engine: FAKE_PROVIDER })],
      ['missing folder', 400, create({ cwd: path.join(w.cwd, 'nope'), engine: FAKE_PROVIDER })],
      ['cwd is a file', 400, create({ cwd: file, engine: FAKE_PROVIDER })],
      ['engine codex', 400, create({ cwd: w.cwd, engine: 'codex' })],
      ['model not a string', 400, create({ cwd: w.cwd, engine: FAKE_PROVIDER, model: 5 })],
      ['array body', 400, w.api('POST', '/api/sessions', { raw: '[]' })],
      ['message without text', 400, w.post(id, 'message', {})],
      ['message with blank text', 400, w.post(id, 'message', { text: '  ' })],
      ['tags not a list', 400, w.post(id, 'message', { text: 'x', tags: 'gate' })],
      ['tag without a name', 400, w.post(id, 'message', { text: 'x', tags: [{ arg: 'a' }] })],
      ['unknown tag', 400, w.post(id, 'message', { text: 'x', tags: [{ tag: 'nope' }] })],
      ['#mode readonly', 400, w.post(id, 'message', { text: 'x', tags: [{ tag: 'mode', arg: 'readonly' }] })],
      ['card kind', 400, w.post(id, 'card', { text: 'a', kind: 'bogus' })],
      ['card without text', 400, w.post(id, 'card', { kind: 'steer' })],
      ['answer with a number', 400, w.post(id, 'answer', { questionId: 1, answer: 'y' })],
      ['settings autoApprove', 400, w.post(id, 'settings', { autoApprove: 'yes' })],
      ['run without a path', 400, w.post(id, 'run', {})],
      ['run with a missing relative path', 400, w.post(id, 'run', { path: 'missing.reins.md' })],
      ['cwd with a NUL byte', 400, create({ cwd: `${w.cwd}\0x`, engine: FAKE_PROVIDER })],
      ['a body that is not JSON', 400, w.api('POST', `/api/sessions/${id}/message`, { raw: '{"text": "x' })],
      ['resume without a runId', 400, w.post(id, 'resume', {})],
      ['resume an unknown run', 409, w.post(id, 'resume', { runId: 'nope' })],
      ['answer an unknown question', 409, w.answer(id, 'nope', 'y')],
      ['unknown session', 404, w.post('nosuch', 'message', { text: 'x' })],
      ['unknown action', 404, w.post(id, 'explode')],
      ['a prototype method as the action', 404, w.post(id, 'constructor')],
      ['GET on a POST route', 404, w.api('GET', `/api/sessions/${id}/message`)],
      ['log after=x', 400, w.api('GET', `/api/sessions/${id}/log?after=x`)],
      ['log after=-1', 400, w.api('GET', `/api/sessions/${id}/log?after=-1`)],
      ['log of an unknown session', 404, w.api('GET', '/api/sessions/nosuch/log')],
    ];
    const replies = await Promise.all(cases.map(([, , p]) => p));
    cases.forEach(([label, want], i) => expect(replies[i]!.status, label).toBe(want));
    expect(w.rows(id, 'message')).toEqual([]);
    expect(w.store.listSessions()).toHaveLength(1);
  });
});

describe('state, probing and sessions (3b.6 1526-1528, 1543)', () => {
  it('/api/state omits engineSessionId and never probes; POST /api/state/probe probes once more', async () => {
    const w = await bootLoop([TURN]);
    const started = w.probes(); // one probe for each installed provider
    expect(started).toBeGreaterThanOrEqual(2);
    const id = await w.session({ model: 'fake-model', title: 't' });
    await w.say(id, 'hello');
    await w.settled(id, 1);
    expect(w.store.getSession(id)!.engineSessionId).toEqual(expect.any(String));
    const s = await w.api('GET', '/api/state');
    const both = [{ id: 'claude-sub', ...PROBE }, { id: FAKE_PROVIDER, ...PROBE }];
    expect(s.json.engines).toEqual(expect.arrayContaining(both));
    expect(s.json.sessions).toEqual([expect.objectContaining({ id, cwd: w.cwd, engine: FAKE_PROVIDER, model: 'fake-model', title: 't', status: 'idle' })]);
    expect(s.json.autoApprove).toBe(false);
    expect(s.text).not.toContain('engineSessionId');
    await w.api('GET', '/api/state');
    await w.api('GET', '/api/state');
    expect(w.probes()).toBe(started);
    const p = await w.api('POST', '/api/state/probe');
    expect(w.probes()).toBe(started * 2);
    expect(p.json.engines).toEqual(expect.arrayContaining(both));
  });

  it('/api/state lists the providers with their models and nothing else of them', async () => {
    const w = await bootLoop();
    const s = await w.api('GET', '/api/state');
    expect(s.json.providers.filter((p: { id: string }) => p.id === FAKE_PROVIDER)).toEqual([{
      id: FAKE_PROVIDER, label: 'Fake', defaultModel: 'fake-model', defaultEffort: '', efforts: [],
      models: [{ id: 'fake-model', label: 'fake-model', price: { input: 1 } }],
      ready: true, words: 'ready',
    }]);
  });

  it('a new session with no model gets its provider default model; a given model is kept', async () => {
    const w = await bootLoop();
    const plain = await w.session({ engine: 'claude-sub' }); // the bundled provider: it lists models and efforts
    expect(w.store.getSession(plain)!.model).toBe('claude-sonnet-5-5');
    const given = await w.session({ engine: 'claude-sub', model: 'claude-opus-5-5' });
    expect(w.store.getSession(given)!.model).toBe('claude-opus-5-5');
  });

  it('the model setting: a string, "" for the default, the current value or a listed id; anything else is 400', async () => {
    const w = await bootLoop();
    const id = await w.session({ engine: 'claude-sub', model: 'sonnet' });
    const stateModel = async () => (await w.api('GET', '/api/state')).json.sessions[0].model;
    const bad = await w.post(id, 'settings', { model: 5 });
    expect([bad.status, bad.json.error]).toEqual([400, 'model must be a string.']);
    const unknown = await w.post(id, 'settings', { model: 'nope' });
    expect([unknown.status, unknown.json.error]).toEqual([400, "Unknown model for this session's provider."]);
    expect((await w.post(id, 'settings', { model: 'sonnet' })).status).toBe(200);
    expect(await stateModel()).toBe('sonnet');
    expect((await w.post(id, 'settings', { model: 'claude-opus-5-5' })).status).toBe(200);
    expect(await stateModel()).toBe('claude-opus-5-5');
    expect((await w.post(id, 'settings', { model: 'sonnet' })).status).toBe(400);
    expect((await w.post(id, 'settings', { model: '' })).status).toBe(200);
    expect(await stateModel()).toBeUndefined();
    expect(w.store.getSession(id)).not.toHaveProperty('model');
  });

  it('a new session with no reasoning gets its provider default level; a given level is kept', async () => {
    const w = await bootLoop();
    expect(w.store.getSession(await w.session({ engine: 'claude-sub' }))!.effort).toBe('medium');
    expect(w.store.getSession(await w.session({ engine: 'claude-sub', effort: 'high' }))!.effort).toBe('high');
  });

  it('the reasoning setting: a listed level is stored; anything else is 400', async () => {
    const w = await bootLoop();
    const id = await w.session({ engine: 'claude-sub' });
    const bad = await w.post(id, 'settings', { effort: 5 });
    expect([bad.status, bad.json.error]).toEqual([400, 'effort must be a string.']);
    const unknown = await w.post(id, 'settings', { effort: 'nope' });
    expect([unknown.status, unknown.json.error]).toEqual([400, 'Unknown reasoning level.']);
    expect((await w.post(id, 'settings', { effort: 'xhigh' })).status).toBe(200);
    expect((await w.api('GET', '/api/state')).json.sessions[0].effort).toBe('xhigh');
  });

  it('a switch over a limit is 200 and a question card with its words; nothing is stored until Switch', async () => {
    const w = await bootLoop([{ text: 'ONE', usage: { input_tokens: 30_000, cache_read_input_tokens: 500, cache_creation_input_tokens: 50, output_tokens: 5 } }], { models: ['claude-sonnet-5-5', 'claude-fable-5-1'] });
    const id = await w.session();
    await w.say(id, 'hello');
    await w.settled(id, 1);
    w.store.putSetting('switchApprovalUsd', 0.01);
    const r = await w.post(id, 'settings', { model: 'claude-fable-5-1' });
    expect(r.status).toBe(200);
    const q = w.store.readLog(id).filter((x) => x.type === 'question').at(-1)!;
    expect((q.data as { detail: string }).detail).toMatch(/^The whole conversation, 30,555 tokens, goes to claude-fable-5-1 as input\. Estimate: about \$0\.04 \(an estimate from the provider's price table\)\.\nAsked because the estimate is at or over the \$0\.01 switch limit\.$/);
    expect(w.store.getSession(id)!.model).toBe('claude-sonnet-5-5');
    const a = await w.post(id, 'answer', { questionId: (q.data as { id: string }).id, answer: 'switch' });
    expect(a.status).toBe(200);
    expect(w.store.getSession(id)!.model).toBe('claude-fable-5-1');
  });
  it('a run file whose model block names a model outside the provider list is 400 with the step named, and nothing is logged', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const file = path.join(w.cwd, 'm.reins.md');
    fs.writeFileSync(file, GOOD.replace('## phase go', '## model nope\n\n## phase go'));
    const before = w.store.readLog(id).length;
    const r = await w.post(id, 'run', { path: file });
    expect([r.status, r.json.error]).toEqual([400, "Unknown model nope in step `model-1`: it is not in this session's provider list."]);
    expect(w.store.readLog(id)).toHaveLength(before);
  });

  it('POST compress: 409 before a message; then 200 and a compacted row, costing the compaction only; the next reply costs its own', async () => {
    const use = { input_tokens: 1000, output_tokens: 100 };
    // The loop keeps the last 25,000 tokens whole, so there is something to compact only from the third long message on.
    const w = await bootLoop([{ text: 'ONE', usage: use }, { text: 'ONE', usage: use }, { text: 'ONE', usage: use }, { text: 'A SUMMARY', usage: { input_tokens: 400, output_tokens: 50 } }, { text: 'ONE', usage: use }]);
    const id = await w.session();
    const early = await w.post(id, 'compress');
    expect(early.status).toBe(409);
    expect(early.json.error).toBe('Nothing to compress yet: send a message first.');
    await w.say(id, 'hello ' + 'a'.repeat(60_000)); // the kept tail is up to 25,000 tokens (100,000 characters)
    await w.settled(id, 1);
    await w.say(id, 'and more ' + 'b'.repeat(60_000));
    await w.settled(id, 2);
    await w.say(id, 'and more ' + 'c'.repeat(60_000));
    await w.settled(id, 3);
    expect((await w.post(id, 'compress')).status).toBe(200);
    await w.settled(id, 4);
    expect(w.fake.requests).toHaveLength(4); // three replies and the summary call
    await w.say(id, 'again');
    await w.settled(id, 5);
    const cost = w.rows(id, 'turn_ended').map((r) => (r.data as { cost: number }).cost);
    expect(cost[3]).toBeGreaterThan(0);
    expect(cost[3]).not.toBeCloseTo(cost[0]!, 9); // the compaction's own call, not a turn again
    expect(cost[4]).toBeCloseTo(cost[0]!, 9); // the same recorded turn: only its own cost
  });
  describe('the model catalog (4b)', () => {
    const catalogFile = () => {
      const file = path.join(tmpDir(), 'cache.json');
      const m = (name: string, date: string, context: number) => ({ name, release_date: date, tool_call: true, limit: { context }, cost: { input: 1, output: 5 } });
      fs.writeFileSync(file, JSON.stringify({ anthropic: { models: {
        'claude-fable-5-1': m('Claude Fable 5.1', '2026-09-01', 1_000_000), 'claude-extra-9': m('Extra 9', '2026-10-01', 500_000),
      } } }));
      return file;
    };

    it('the state carries each model\'s window and the catalog extras', async () => {
      const w = await bootLoop([], { catalog: createCatalog({ file: catalogFile() }), catalogKey: 'anthropic', models: ['claude-opus-5-5', 'claude-fable-5-1'] });
      const models = (await w.api('GET', '/api/state')).json.providers.find((p: { id: string }) => p.id === FAKE_PROVIDER).models;
      expect(models).toEqual([
        { id: 'claude-opus-5-5', label: 'claude-opus-5-5', price: { input: 1 } },
        { id: 'claude-fable-5-1', label: 'claude-fable-5-1', window: 1_000_000, price: { input: 1 }, released: '2026-09-01' },
        { id: 'claude-extra-9', label: 'Extra 9', window: 500_000, price: { input: 1, output: 5 }, released: '2026-10-01' },
      ]);
    });

    it('a catalog-only id is accepted by settings; a made-up one is still 400', async () => {
      const w = await bootLoop([], { catalog: createCatalog({ file: catalogFile() }), catalogKey: 'anthropic', models: ['claude-opus-5-5', 'claude-fable-5-1'] });
      const id = await w.session();
      expect((await w.post(id, 'settings', { model: 'claude-extra-9' })).status).toBe(200);
      expect((await w.post(id, 'settings', { model: 'made-up' })).status).toBe(400);
    });

    it('a catalog price drives the estimate and says so', async () => {
      const w = await bootLoop([{ text: 'ONE', usage: { input_tokens: 30_000, cache_read_input_tokens: 500, cache_creation_input_tokens: 50, output_tokens: 5 } }], { catalog: createCatalog({ file: catalogFile() }), catalogKey: 'anthropic', models: ['claude-opus-5-5', 'claude-fable-5-1'] });
      const id = await w.session();
      await w.say(id, 'hello');
      await w.settled(id, 1);
      w.store.putSetting('switchApprovalUsd', 0.03);
      const r = await w.post(id, 'settings', { model: 'claude-extra-9' });
      expect(r.status).toBe(200);
      const q = w.store.readLog(id).filter((x) => x.type === 'question').at(-1)!;
      expect((q.data as { detail: string }).detail).toMatch(/30,555 tokens, goes to Extra 9 as input\. Estimate: about \$0\.04 \(an estimate from catalog prices, 1-hour cache write\)/);
    });

    it('the server refreshes the catalog at start and closes it with itself', async () => {
      const calls: string[] = [];
      const catalog = { models: () => [], refresh: async () => { calls.push('refresh'); }, close: () => { calls.push('close'); } };
      const w = await bootLoop([], { catalog });
      expect(calls).toEqual(['refresh']);
      await w.srv.close();
      expect(calls).toEqual(['refresh', 'close']);
    });

    it('a server booted without a catalog never calls fetch', async () => {
      const spy = vi.fn();
      vi.stubGlobal('fetch', spy);
      try {
        const w = await bootLoop();
        expect((await w.api('GET', '/api/state')).status).toBe(200);
        expect(spy.mock.calls.filter(([url]) => !String(url).startsWith(w.fake.url))).toEqual([]); // only the test provider's own list, nothing of a catalog
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it('a probe that throws becomes an installed:false entry instead of stopping the server', async () => {
    const w = await bootLoop([], { probe: async () => { throw new Error('no probe here'); } });
    const s = await w.api('GET', '/api/state');
    expect(s.json.engines).toEqual(expect.arrayContaining(['claude-sub', FAKE_PROVIDER].map((id) => expect.objectContaining({ id, installed: false, problems: [expect.stringContaining('no probe here')] }))));
  });

  it('a second answer to the same question is 409, and the first one still decides', async () => {
    const w = await bootLoop([{ tools: [{ name: shellToolName(process.platform), input: { command: "node -e \"require('fs').writeFileSync('note.txt','x')\"" } }] }]);
    const id = await w.session();
    expect((await w.say(id, 'write it')).status).toBe(200);
    const q = await askedQuestion(w.store, id, 'tool');
    expect((await w.answer(id, q.id, 'y')).status).toBe(200);
    const again = await w.answer(id, q.id, 'n');
    expect(again.status).toBe(409);
    expect(again.json.error).toEqual(expect.any(String));
    await w.settled(id, 1);
    expect(fs.existsSync(path.join(w.cwd, 'note.txt'))).toBe(true); // the first answer (allow) decided
  }, 20_000);

  it('/close ends the engine, keeps the history, and the next message reopens the same conversation', async () => {
    const w = await bootLoop([{ text: 'one back' }, { text: 'two back' }]);
    const id = await w.session();
    await w.say(id, 'one');
    await w.settled(id, 1);
    const sid = w.store.getSession(id)!.engineSessionId;
    expect((await w.post(id, 'close')).status).toBe(200);
    expect((await w.api('GET', '/api/state')).json.sessions[0].status).toBe('closed');
    await w.say(id, 'two');
    await w.settled(id, 2);
    expect(w.store.getSession(id)!.engineSessionId).toBe(sid);
    const last = JSON.stringify(w.fake.requests.at(-1)!.body);
    expect(last).toContain('one back'); // the earlier turn went with the second request
    expect((await w.api('GET', '/api/state')).json.sessions[0].status).toBe('idle');
  }, 20_000);
});

describe('the SSE stream (3b.6 1539, 1553)', () => {
  it('marks the replay boundary after all history and before live rows, without logging a control row', async () => {
    const w = await bootLoop();
    const id = await w.session();
    w.store.appendLog(id, { type: 'note', data: { text: 'history' } });
    const count = w.store.readLog(id).length;
    const s = openStream(w.srv);
    await until(() => s.events.length > 0);
    expect(s.events).toEqual([{ event: 'replay_done', rows: count }]);
    expect(s.rows).toEqual(w.store.readLog(id));
    const live = await w.session();
    await until(() => s.rows.some((r) => r.sessionId === live));
    expect(s.events).toHaveLength(1);
    expect(s.rows.slice(count).every((r) => r.sessionId === live)).toBe(true);
    expect(w.store.readLog(id)).toHaveLength(count);
  });
  it('replays from after=<session>:<seq>, follows live, replays an unknown session from 0, and delivers new sessions', async () => {
    const w = await bootLoop([TURN, TURN]);
    const id = await w.session();
    await w.say(id, 'hello');
    await w.settled(id, 1);
    const all = w.store.readLog(id);

    const a = openStream(w.srv, { after: `${id}:${all.length - 2}` });
    await until(() => a.rows.length >= 2);
    expect(a.rows.slice(0, 2)).toEqual(all.slice(-2));

    const b = openStream(w.srv);
    await until(() => b.rows.length >= all.length);
    expect(b.rows.slice(0, all.length)).toEqual(all);

    const c = openStream(w.srv, { after: 'nosuch:5,garbage,x:y' });
    await until(() => c.rows.length >= all.length);
    expect(c.rows.slice(0, all.length)).toEqual(all);

    await w.say(id, 'again');
    await until(() => a.rows.some((r) => r.type === 'turn_ended' && r.seq > all.length));
    const id2 = await w.session();
    await until(() => a.rows.some((r) => r.sessionId === id2 && r.type === 'session_created'));
    const seqs = a.rows.filter((r) => r.sessionId === id).map((r) => r.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    expect(new Set(seqs).size).toBe(seqs.length);
  }, 20_000);

  it('sends a ": heartbeat" comment every heartbeatMs', async () => {
    const w = await bootLoop([], { heartbeatMs: 30 });
    const s = openStream(w.srv);
    await s.ready;
    await until(() => s.comments.length >= 2);
    expect(s.comments[0]).toBe(': heartbeat');
  });

  it('GET /api/sessions/:id/log returns { rows } after a seq', async () => {
    const w = await bootLoop([TURN]);
    const id = await w.session();
    await w.say(id, 'hi');
    await w.settled(id, 1);
    const all = w.store.readLog(id);
    expect((await w.api('GET', `/api/sessions/${id}/log`)).json).toEqual({ rows: all });
    expect((await w.api('GET', `/api/sessions/${id}/log?after=2`)).json).toEqual({ rows: all.slice(2) });
    expect((await w.api('GET', `/api/sessions/${id}/log?after=9999`)).json).toEqual({ rows: [] });
  });
});

describe('workflows, tags and the lock (3b.5 1485, 3b.6 1498, 3b.3 1554)', () => {
  it('lists project and personal workflows with diagnostics, and serves the tags in the palette', async () => {
    const w = await bootLoop();
    const proj = path.join(w.cwd, '.reins', 'workflows');
    const mine = path.join(w.dir, 'workflows');
    fs.mkdirSync(proj, { recursive: true });
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(proj, 'good.reins.md'), GOOD);
    fs.writeFileSync(path.join(proj, 'bad.reins.md'), '---\nreins: 1\nname: t\n---\n\n## frobnicate\n> x\n');
    fs.writeFileSync(path.join(proj, 'notes.txt'), 'ignored');
    fs.writeFileSync(path.join(mine, 'mine.reins.md'), GOOD);
    const r = await w.api('GET', `/api/workflows?cwd=${encodeURIComponent(w.cwd)}`);
    expect(r.status).toBe(200);
    const list = r.json.workflows as Array<{ path: string; name: string; scope: string; diagnostics: Array<{ severity: string }> }>;
    expect(list.map((x) => [x.name, x.scope])).toEqual([['bad', 'project'], ['good', 'project'], ['mine', 'user']]);
    expect(list[0]!.path).toBe(path.join(proj, 'bad.reins.md'));
    expect(list[0]!.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    expect(list[1]!.diagnostics.some((d) => d.severity === 'error')).toBe(false);
    expect((await w.api('GET', '/api/workflows')).status).toBe(400);
    expect((await w.api('GET', '/api/workflows?cwd=rel')).status).toBe(400);
    const none = await w.api('GET', `/api/workflows?cwd=${encodeURIComponent(path.join(w.cwd, 'empty'))}`);
    expect(none.json.workflows.map((x: { name: string }) => x.name)).toEqual(['mine']);

    const t = await w.api('GET', `/api/palette?cwd=${encodeURIComponent(w.cwd)}`);
    const tagItems = t.json.items.filter((x: { chip?: string }) => x.chip === 'tags');
    expect(tagItems.map((x: { name: string }) => x.name)).toEqual(tagCatalogue().map((x) => x.name));
    expect(tagItems.map((x: { name: string }) => x.name)).toEqual(expect.arrayContaining(['gate', 'repeat', 'verify', 'guard', 'read-only']));
    expect((await w.api('GET', '/api/tags')).status).toBe(404);
  });

  it('start runs recover on the log it finds: the open question is closed and the session is idle again', async () => {
    const dir = tmpDir();
    const store = openStore(':memory:');
    store.createSession({ id: 's1', cwd: dir, engine: 'claude-sub' });
    store.appendLog('s1', { type: 'question', data: { id: 'q', kind: 'tool', prompt: 'p' } });
    store.appendLog('s1', { type: 'status', data: { status: 'waiting' } });
    const srv = await startServer({ store, dir, probe: async () => PROBE, makeEngine: () => { throw new Error('never opened'); } });
    expect(store.readLog('s1').map((r) => r.type)).toEqual(['question', 'status', 'question_closed', 'status']);
    expect((await request(srv, 'GET', '/api/state')).json.sessions[0].status).toBe('idle');
    await srv.close();
    store.close();
  });

  it('a second instance is refused before recover writes anything, and it does not release the first one\'s lock', async () => {
    const dir = tmpDir();
    const store = openStore(':memory:');
    store.createSession({ id: 's1', cwd: dir, engine: 'claude-sub' });
    store.appendLog('s1', { type: 'question', data: { id: 'q', kind: 'tool', prompt: 'p' } });
    const lockFile = path.join(dir, 'serve.lock');
    expect(takeLock(lockFile, { pid: process.pid, port: 4242, token: 'tok' })).toEqual({ ok: true });
    const err: any = await startServer({
      store, dir, lockFile, probe: async () => PROBE,
      makeEngine: () => { throw new Error('never opened'); },
    }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.running).toEqual({ pid: process.pid, port: 4242, token: 'tok' });
    expect(store.readLog('s1').map((r) => r.type)).toEqual(['question']);
    expect(fs.existsSync(lockFile)).toBe(true);
    store.close();
  });
});

describe('the server names no provider: the default, an unknown one, one probe each', () => {
  // A second provider, `loopy`, on the bundled protocol, in the Reins folder's mods.
  const withLoopy = async (setting?: string) => {
    const home = tempHome();
    home.writeMod('loopy', { reins: 1, id: 'loopy', kind: 'provider', version: '1.0.0', label: 'Loopy', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:1', defaultModel: 'lm', models: [{ id: 'lm' }], defaultEffort: 'e1', efforts: [{ id: 'e1', label: 'E1' }] });
    const store = openStore(':memory:');
    if (setting !== undefined) store.putSetting('defaultProvider', setting);
    const probed: string[] = [];
    const srv = await startServer({ store, dir: home.home, probe: async (id) => { probed.push(id); return PROBE; }, makeEngine: () => { throw new Error('never opened'); } });
    // A folder of its own: the Reins folder itself is not a session folder (p29a A10).
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-proj-'));
    const create = (body: Record<string, unknown>) => request(srv, 'POST', '/api/sessions', { body: { cwd: proj, ...body } });
    return { srv, store, probed, create, done: async () => { await srv.close(); store.close(); home.cleanup(); fs.rmSync(proj, { recursive: true, force: true }); } };
  };

  it('a request with no engine uses the provider whose manifest says default', async () => {
    const x = await withLoopy();
    const r = await x.create({});
    expect(r.status).toBe(200);
    expect(r.json.engine).toBe('claude-sub'); // D4: the default stays the default with no login; nothing is passed over for a missing key
    await x.done();
  });

  it('a request with no engine uses the defaultProvider setting when that provider is installed', async () => {
    const x = await withLoopy('loopy');
    const r = await x.create({});
    expect(r.json).toMatchObject({ engine: 'loopy', model: 'lm', effort: 'e1' });
    await x.done();
  });

  it('a defaultProvider setting that names nothing installed falls back to the manifest default', async () => {
    const x = await withLoopy('gone');
    expect((await x.create({})).json.engine).toBe('claude-sub');
    await x.done();
  });

  it('an engine that is not installed is a 400 with the words, and no session is made', async () => {
    const x = await withLoopy();
    const r = await x.create({ engine: 'x' });
    expect(r.status).toBe(400);
    expect(r.json).toEqual({ error: 'No provider `x` is installed.' });
    expect((await x.create({ engine: 5 })).status).toBe(400);
    expect(x.store.listSessions()).toEqual([]);
    await x.done();
  });

  it('start probes each installed provider exactly once, and /api/state lists a result for each', async () => {
    const x = await withLoopy();
    expect(x.probed).toEqual(expect.arrayContaining(['claude-sub', 'loopy']));
    expect(new Set(x.probed).size).toBe(x.probed.length); // once each
    const s = await request(x.srv, 'GET', '/api/state');
    expect(s.json.engines.map((e: { id: string }) => e.id).sort()).toEqual([...x.probed].sort());
    await x.done();
  });
});
