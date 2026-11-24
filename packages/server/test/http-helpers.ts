// Shared by server.test.ts and exit.test.ts: a real server over real HTTP, with fake-claude as the engine.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { EngineProbe } from '@reins/core';
import type { Catalog } from '../src/catalog.js';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import type { Question } from '../src/drive.js';
import { BUNDLED_MODS, makeEngineFrom, startMods } from '../src/engines.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import type { Mods } from '../src/mods/types.js';
import { startServer, type Server, type ServerOptions } from '../src/server.js';
import { setKey, type Redactor } from '../src/secrets.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_CLAUDE, FAKE_PROVIDER, fakeSetup, repliesOf, until, type FakeTurn, type LoopTurn } from './helpers.js';

const undo: Array<() => unknown> = [];
/** Call from `afterEach`: closes streams, servers and stores, then removes the temp folders. */
export async function cleanup() {
  for (const f of undo.splice(0).reverse()) await f();
}

// On Windows a just-exited child can hold its folder for a moment; a leftover temp folder is harmless, a failed test is not.
function rmTemp(d: string) {
  try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS temp cleaner */ }
}

export function tmpDir(): string {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-http-')));
  undo.push(() => rmTemp(d));
  return d;
}

export const PROBE: EngineProbe = {
  installed: true, version: '2.1.281', loggedIn: true,
  capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [],
};

export interface Res { status: number; headers: http.IncomingHttpHeaders; json: any; text: string }
export interface ReqOptions { body?: unknown; raw?: string; headers?: Record<string, string>; auth?: boolean }

export function request(srv: { port: number; token: string }, method: 'GET' | 'POST' | 'PUT', url: string, o: ReqOptions = {}): Promise<Res> {
  const payload = o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: srv.port, path: url, method, agent: false,
      headers: {
        ...(o.auth === false ? {} : { authorization: `Bearer ${srv.token}` }),
        ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}),
        ...(o.headers ?? {}),
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => {
        let json: unknown;
        try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json, text });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

/** An SSE client: `rows` are the `data:` lines, `comments` the `:` lines. `after` is the raw query value. */
export function openStream(srv: { port: number; token: string }, o: { after?: string } = {}) {
  const rows: LogRow[] = [];
  const comments: string[] = [];
  const events: Array<{ event: string; rows: number }> = [];
  let buf = '';
  const query = `token=${srv.token}${o.after !== undefined ? `&after=${encodeURIComponent(o.after)}` : ''}`;
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: `/api/stream?${query}`, agent: false });
  req.on('error', () => {});
  const ready = new Promise<http.IncomingMessage>((resolve) => {
    req.on('response', (res) => {
      res.setEncoding('utf8');
      res.on('error', () => {});
      res.on('data', (d: string) => {
        buf += d;
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (block.startsWith('data: ')) rows.push(JSON.parse(block.slice(6)));
          else if (block.startsWith(':')) comments.push(block);
          else if (block.startsWith('event: ')) events.push({ event: block.split('\n')[0]!.slice(7), rows: rows.length });
        }
      });
      resolve(res);
    });
  });
  req.end();
  const close = () => req.destroy();
  undo.push(close);
  return { ready, rows, comments, events, close };
}

export const rowsOf = (store: Store, id: string, type?: string): LogRow[] => store.readLog(id).filter((r) => !type || r.type === type);

export function openQuestions(rows: LogRow[]): Question[] {
  return rows.filter((r) => r.type === 'question').map((r) => r.data as Question)
    .filter((q) => !rows.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as { questionId: string }).questionId === q.id));
}

/** Waits for a question of `kind` (any kind if omitted) that is still open, and returns it. */
export async function askedQuestion(store: Store, id: string, kind?: Question['kind'], ms = 10_000): Promise<Question> {
  await until(() => openQuestions(store.readLog(id)).some((q) => !kind || q.kind === kind), ms);
  return openQuestions(store.readLog(id)).find((q) => !kind || q.kind === kind)!;
}

type Fake = ReturnType<typeof fakeSetup>;
export interface BootOptions {
  delayMs?: number;
  heartbeatMs?: number;
  probe?: () => Promise<EngineProbe>;
  store?: Store;                                  // a restart test passes a file store, and the fake it already has
  dir?: string;
  fake?: Fake;
  catalog?: Catalog;                              // the model catalog; none = the provider file's list only, no network
  redactor?: Redactor;                            // secrets to hide (secrets.test.ts); none = nothing is hidden
  env?: NodeJS.ProcessEnv;                        // the env workflow commands start from (secrets.test.ts); none = this process's
  machine?: ServerOptions['machine'];             // what the job queue reads of the machine; none = idleMachine
  mods?: ServerOptions['mods'];                   // loaded mods (`toyRunnerMods`); none = the bundled ones, loaded by the server
  memory?: ServerOptions['memory'];               // the memory backend (a fake's factory); none = memory off
}

const TOY_RUNNER = `export default function (api) { api.registerRunner({
  failed: (out) => out.split('\\n').filter((l) => l.startsWith('TOY-FAIL ')).map((l) => l.slice(9).trim()),
  one: (file) => 'node one.mjs ' + file,
  jobs: (files) => files.map((file) => ({ file })),
}); }\n`;

/** The bundled mods plus a user mod `toy-runner`: `failed` reads `TOY-FAIL <file>` lines, `one` runs `node one.mjs <file>` in the toy repo. The caller disposes. */
export async function toyRunnerMods(dir: string): Promise<Mods> {
  const home = path.join(dir, 'toy-home');
  const mod = path.join(home, 'mods', 'toy-runner');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-runner', kind: 'runner', version: '1.0.0', label: 'Toy runner', main: 'index.js' }));
  fs.writeFileSync(path.join(mod, 'index.js'), TOY_RUNNER);
  return loadMods({ bundledDir: BUNDLED_MODS, userDir: path.join(home, 'mods'), home, disabled: new Set(), trusted: () => true, env: {} });
}

/** The user mod toy-runner (see toyRunnerMods), written into the Reins home dir and trusted there, for a bootLoop that loads its own mods from the home. */
export function toyRunnerInHome(dir: string): void {
  const mod = path.join(dir, 'mods', 'toy-runner');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-runner', kind: 'runner', version: '1.0.0', label: 'Toy runner', main: 'index.js' }));
  fs.writeFileSync(path.join(mod, 'index.js'), TOY_RUNNER);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-runner': hashFiles(readFolder(mod, 'toy-runner')) }));
}

/** An idle, large machine: a test through `boot` never reads the real one. */
export const idleMachine: NonNullable<ServerOptions['machine']> = {
  read: () => ({ cores: 64, ramGb: 256, freeGb: 256, busyCores: 0, apps: [], caseless: false }),
};

/** A server on a free port. Sessions run in `cwd` (the fake's temp folder); the fake's log and script sit in `fake.base`, outside it. */
export async function boot(turns: FakeTurn[] = [], o: BootOptions = {}) {
  const fake = o.fake ?? fakeSetup(turns, o.delayMs);
  const dir = o.dir ?? tmpDir();
  const store = o.store ?? openStore(':memory:');
  store.putSetting('defaultProvider', 'claude-code'); // a choice, so the default never moves under the old tests
  if (!o.fake) undo.push(() => rmTemp(fake.base));
  undo.push(() => { try { store.close(); } catch { /* closed by the test */ } });
  let probes = 0;
  const srv: Server = await startServer({
    store, dir,
    probe: o.probe ?? (async () => { probes++; return PROBE; }),
    ...(o.heartbeatMs ? { heartbeatMs: o.heartbeatMs } : {}),
    ...(o.catalog ? { catalog: o.catalog } : {}),
    ...(o.redactor ? { redactor: o.redactor } : {}),
    env: o.env ?? { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' }, // never the real login file or token of the machine running the tests
    ...(o.mods ? { mods: o.mods } : {}),
    ...(o.memory ? { memory: o.memory } : {}),
    machine: o.machine ?? idleMachine,
    makeEngine: ({ model, effort, onApprove, onLive, beforeTool }) =>
      claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(beforeTool ? { beforeTool } : {}), onApprove, onLive }),
  });
  undo.push(() => srv.close());
  undo.push(() => srv.close());
  return { srv, store, dir, cwd: fake.dir, fake, probes: () => probes, ...worldApi(srv, store, fake.dir, 'claude-code') };
}
export type World = Awaited<ReturnType<typeof boot>>;

/** What a test calls on a running server: raw requests, and the session, message, card, answer and log helpers. */
function worldApi(srv: Server, store: Store, cwd: string, engine: string) {
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, r: ReqOptions = {}) => request(srv, method, url, r);
  return {
    api,
    async session(extra: Record<string, unknown> = {}): Promise<string> {
      const r = await api('POST', '/api/sessions', { body: { cwd, engine, ...extra } });
      if (r.status !== 200) throw new Error(`POST /api/sessions: ${r.status} ${r.text}`);
      return r.json.id as string;
    },
    say: (id: string, text: string, tags?: unknown) => api('POST', `/api/sessions/${id}/message`, { body: { text, ...(tags ? { tags } : {}) } }),
    card: (id: string, text: string, kind: string) => api('POST', `/api/sessions/${id}/card`, { body: { text, kind } }),
    answer: (id: string, questionId: string, answer: string) => api('POST', `/api/sessions/${id}/answer`, { body: { questionId, answer } }),
    post: (id: string, action: string, body: unknown = {}) => api('POST', `/api/sessions/${id}/${action}`, { body }),
    rows: (id: string, type?: string) => rowsOf(store, id, type),
    // `n` turns have ended and the session is back to idle: the last row is `status idle`, which is logged after `turn_ended`.
    settled: (id: string, n: number) => until(() => {
      const last = store.readLog(id).at(-1);
      return rowsOf(store, id, 'turn_ended').length >= n && last?.type === 'status' && (last.data as { status?: string }).status === 'idle';
    }),
  };
}

export interface LoopBootOptions extends Pick<BootOptions, 'heartbeatMs' | 'store' | 'dir' | 'catalog' | 'redactor' | 'machine' | 'memory'> {
  /** The fake Messages server a restart test already has. */
  provider?: Awaited<ReturnType<typeof startFakeProvider>>;
  /** The models the test provider lists (the first is its default). */
  models?: string[];
  /** The automatic memory lanes (job notes, workflow suggestions) are on. */
  autoMemory?: boolean;
  /** A probe of the server's own (default: counts its calls in `probes()` and answers `PROBE`). */
  probe?: () => Promise<EngineProbe>;
  /** The catalog key the test provider's manifest names, so a model catalog adds its models to the list. */
  catalogKey?: string;
}

/**
 * A server on a free port whose sessions run the real loop, on the real Messages wire, against the fake Messages server: the test provider
 * (`FAKE_PROVIDER`) is a user mod in the temp home, with a key and its consent, and the default. `fake` is that server (`fake.requests` is what it saw).
 */
export async function bootLoop(turns: LoopTurn[] = [], o: LoopBootOptions = {}) {
  const dir = o.dir ?? tmpDir();   // the Reins home
  const cwd = tmpDir();            // the folder sessions work in
  const store = o.store ?? openStore(':memory:');
  undo.push(() => { try { store.close(); } catch { /* closed by the test */ } });
  const fake = o.provider ?? await startFakeProvider();
  if (!o.provider) undo.push(() => fake.close());
  for (const t of turns) fake.push(...repliesOf(t));
  const models = o.models ?? ['fake-model'];
  const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 };
  const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    ...(o.catalogKey ? { catalog: o.catalogKey, cacheWritePerInput: 1.25 } : {}), // the catalog price needs the cache write multiple to be used
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] },
    defaultModel: models[0], models: models.map((id) => ({ id, context: 200_000, maxOutput: 8_000, price })),
  }));
  setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
  store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
  store.putSetting('defaultProvider', FAKE_PROVIDER);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' }; // never the real login file or token of the machine running the tests
  const mods = await startMods({ dir, env: {} });
  undo.push(() => mods.dispose());
  const host = { env, home: dir };
  let probes = 0;
  const srv = await startServer({
    store, dir, mods, env,
    probe: o.probe ?? (async () => { probes++; return PROBE; }), // a real probe would spend a queued reply
    makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
    ...(o.heartbeatMs ? { heartbeatMs: o.heartbeatMs } : {}),
    ...(o.catalog ? { catalog: o.catalog } : {}),
    ...(o.redactor ? { redactor: o.redactor } : {}),
    ...(o.memory ? { memory: o.memory } : {}),
    ...(o.autoMemory ? { autoMemory: true } : {}),
    machine: o.machine ?? idleMachine,
  });
  undo.push(() => srv.close());
  return { srv, store, dir, cwd, fake, probes: () => probes, ...worldApi(srv, store, cwd, FAKE_PROVIDER) };
}
export type LoopWorld = Awaited<ReturnType<typeof bootLoop>>;
