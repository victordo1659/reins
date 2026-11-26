// W21 T4, the live check of the ChatGPT provider on the owner's own Codex login: a plain turn, a tool turn, a resume after a reload, Stop in the
// middle of a reply, and the model list. Runs only with REINS_LIVE=1 and a Codex login file (CODEX_HOME or ~/.codex/auth.json).
// Not `liveSuite`: that is built for API keys. The shipped manifest is used as it is, with the machine's real CODEX_HOME. The login file is NEVER
// copied: a copy that refreshed would spend the shared refresh token and Codex would then present the old one (spec R1). Reins' own home is a temp folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { makeEngineFrom, probeFrom, startMods } from '../../src/engines.js';
import { startServer } from '../../src/server.js';
import { openStore } from '../../src/store.js';
import { until } from '../helpers.js';
import { cleanup, idleMachine, request, rowsOf, tmpDir } from '../http-helpers.js';
import { MODE } from './live-harness.js';

const SUB = 'chatgpt-sub';
// setup-env.ts points CODEX_HOME at a temp folder for every test, so the real folder is ~/.codex unless REINS_LIVE_CODEX_HOME names another.
const CODEX_HOME = process.env.REINS_LIVE_CODEX_HOME || path.join(os.homedir(), '.codex');
const T = 180_000;

describe.skipIf(MODE !== 'real' || !fs.existsSync(path.join(CODEX_HOME, 'auth.json')))('chatgpt-sub on the real Codex login', () => {
  afterAll(cleanup, T);

  const home = tmpDir();
  const cwd = tmpDir();
  const file = path.join(tmpDir(), 'reins.db');
  const env = { ...process.env, CODEX_HOME, CLAUDE_CONFIG_DIR: tmpDir(), CLAUDE_CODE_OAUTH_TOKEN: '' }; // the real Codex login, never the Claude one
  const open: Array<() => Promise<void>> = [];

  async function boot() {
    const store = openStore(file);
    const mods = await startMods({ dir: home, env });
    const host = { env, home };
    const srv = await startServer({
      store, dir: home, mods, env, machine: idleMachine,
      probe: (provider) => probeFrom(mods, provider, host),
      makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
    });
    const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
    const close = async () => { await srv.close(); await mods.dispose(); store.close(); };
    open.push(close);
    // the turn's own end row, then the session going idle (a message sent before that is queued as a steer card)
    const ended = (id: string, before = 0) => {
      const rows = rowsOf(store, id).filter((r) => r.seq > before);
      const end = rows.findIndex((r) => r.type === 'turn_ended' || r.type === 'turn_failed');
      return end >= 0 && rows.slice(end).some((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle');
    };
    const say = async (id: string, text: string) => {
      const before = store.readLog(id).at(-1)?.seq ?? 0;
      const sent = await api('POST', `/api/sessions/${id}/message`, { text });
      expect(sent.status).toBe(200);
      await until(() => ended(id, before), 120_000).catch((e) => { throw new Error(`${e.message}; rows: ${JSON.stringify(rowsOf(store, id).filter((r) => r.seq > before).map((r) => [r.type, JSON.stringify(r.data).slice(0, 200)]))}`); });
      const rows = rowsOf(store, id).filter((r) => r.seq > before);
      const failed = rows.find((r) => r.type === 'turn_failed');
      expect(failed?.data, 'the turn failed').toBeUndefined();
      return rows;
    };
    const textOf = (rows: ReturnType<typeof rowsOf>) => rows.filter((r) => r.type === 'engine' && (r.data as { type?: string }).type === 'text').map((r) => (r.data as { text: string }).text).join('');
    return { store, api, say, textOf, ended, close, srv };
  }
  afterAll(async () => { for (const c of open.splice(0)) await c().catch(() => undefined); }, T);

  it('a plain turn, a tool turn, and a resume after a reload (reasoning replay)', async () => {
    const a = await boot();
    const made = await a.api('POST', '/api/sessions', { cwd, engine: SUB, effort: 'low' });
    expect(made.status).toBe(200);
    const id = made.json.id as string;
    expect(a.textOf(await a.say(id, 'Reply with the single word PONG and nothing else.'))).toMatch(/PONG/);

    fs.writeFileSync(path.join(cwd, 'note.txt'), 'the marker is MAGENTA-731\n');
    const tool = await a.say(id, 'Use the Read tool on note.txt in this folder and tell me the marker it holds.');
    expect(tool.some((r) => r.type === 'engine' && (r.data as { type?: string; tool?: string }).type === 'tool_call' && (r.data as { tool?: string }).tool === 'Read')).toBe(true);
    expect(a.textOf(tool)).toMatch(/MAGENTA-731/);
    await a.close();
    open.pop();

    // a reload: a new server and new mods on the same home and store; the history (with the thinking proofs the replay keeps) goes back to the wire
    const b = await boot();
    expect(b.textOf(await b.say(id, 'What was the marker in note.txt? Answer with the marker only.'))).toMatch(/MAGENTA-731/);
  }, T);

  it('Stop in the middle of a reply ends it at once', async () => {
    const w = await boot();
    const id = (await w.api('POST', '/api/sessions', { cwd, engine: SUB, effort: 'low' })).json.id as string;
    const before = w.store.readLog(id).at(-1)?.seq ?? 0;
    await w.api('POST', `/api/sessions/${id}/message`, { text: 'Count from 1 to 400, one number per line, and write nothing else.' });
    await until(() => rowsOf(w.store, id).some((r) => r.seq > before && r.type === 'engine' && (r.data as { type?: string }).type === 'text'), 120_000);
    const at = Date.now();
    expect((await w.api('POST', `/api/sessions/${id}/card`, { text: '', kind: 'stop' })).status).toBe(200);
    await until(() => w.ended(id, before), 10_000);
    expect(Date.now() - at).toBeLessThan(10_000);
    expect(rowsOf(w.store, id).filter((r) => r.seq > before && r.type === 'turn_failed')).toEqual([]);
    // and the chat still works after it
    expect(w.textOf(await w.say(id, 'Reply with the single word PONG and nothing else.'))).toMatch(/PONG/);
  }, T);

  it('the model list has the default model', async () => {
    const w = await boot();
    w.store.putSetting('pickerLimit', 20); // the default limit (8) is under the ten curated models, which leaves no room for the live list's others (listModels)
    await w.api('POST', '/api/sessions', { cwd, engine: SUB }); // a session on the provider is what lets Reins ask its live list (spec 3, R1)
    const curated = (JSON.parse(fs.readFileSync(new URL('../../src/mods/chatgpt-sub/mod.json', import.meta.url), 'utf8')) as { models: Array<{ id: string }> }).models.length;
    const sub = async () => ((await w.api('GET', '/api/state')).json as { providers: Array<{ id: string; defaultModel: string; models: Array<{ id: string }> }> }).providers.find((x) => x.id === SUB)!;
    // the live list comes after the curated models: wait until the server has asked it and something is listed beyond them
    let p = await sub();
    for (let i = 0; i < 160 && p.models.length <= curated; i++) { await new Promise((ok) => setTimeout(ok, 500)); p = await sub(); }   // a failed ask is not repeated for a minute
    expect(p.models.map((m) => m.id)).toContain(p.defaultModel);
    expect(p.models.length).toBeGreaterThan(curated);
  }, T);
});
