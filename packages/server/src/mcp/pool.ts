import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { lastLine, WATCH, type Media } from '@reins/core';
import { killTree, spawnHeld } from '../proc.js';
import { openClient, ToolError, type Answer, type Block, type Client, type Tool } from './client.js';
import { httpPipes } from './http.js';

// One process per MCP server per open folder (W24 2.3). The pool takes the enabled, trusted servers as input (`sync`) and reads no registry:
// the caller turns mod manifests into `McpServer` and keys into `deps.key`. Chats in one folder share a process.
// Not one process for all folders: a server runs in the chat's folder, and one that works on files would work in the wrong project. What keeps the count
// low is sleep (W67): a command server whose tool list is cached starts only when one of its tools is loaded or called.
export interface McpServer {
  id: string;
  label: string;
  /** One line, run by the shell in the folder, under the holder. Exactly one of `command` and `url`. */
  command?: string;
  /** An MCP server over HTTP (W34 D3). */
  url?: string;
  transport?: 'http' | 'sse';
  /** As written, with `${VAR}` holes: they are filled when a connection opens and the filled values are never kept here (this object is JSON-ed into the fingerprint and the cache key). */
  headers?: Record<string, string>;
  /** Plain values; the key variables come from `deps.key`. */
  env?: Record<string, string>;
  /** Names of the variables the stored keys go in. */
  keys?: string[];
  /** Seconds, for the start and for each call. None: no timer. */
  timeout?: number;
  /** Only these tools are offered (the user's own cap). */
  tools?: string[];
  /** Words in a user message that suggest this server's tools (W26 3.7); passed on to each Offered. */
  triggers?: string[];
}
export interface PoolDeps {
  /** The children's base env (`shellEnvFrom(...)`): no key, no REINS_* var. Asked at each start. */
  env: () => NodeJS.ProcessEnv;
  /** The stored key of `<id>:<VAR>`; none or empty means missing. */
  key: (id: string, name: string) => string | undefined;
  /** Hides known keys in words and answers that go to the model or a row. */
  redact?: (s: string) => string;
  /** Stores the bytes of an image, sound or file an answer carries and returns its ref (the server's media store). */
  putMedia: (buf: Buffer, name: string) => Promise<Media>;
  /** Tests only: how a command is started. */
  spawn?: typeof spawnHeld;
  /** Where each server's last tool list is kept (<id>.json). None: no cache. */
  cacheDir?: string;
  /** W58: a server that was ready stopped with no call open (a death under a call is told by the call). Never for a `url` server: a session that ends is normal there. */
  onDied?: (cwd: string, id: string, words: string, last: string) => void;
}
/** A tool as the agent sees it. */
export interface Offered { name: string; server: string; tool: string; description: string; inputSchema: Record<string, unknown>; triggers?: string[] }
/** What a folder offers now, with no waiting: the ready servers' tools, words for failed ones, labels of those still starting. */
/** startingIds are the ids of starting, same order. cached are the last-run tools of the starting and the sleeping servers: to find; `one` or `call` wakes a sleeping one. */
export interface Seen { tools: Offered[]; notes: string[]; starting: string[]; startingIds?: string[]; cached?: Offered[] }
export interface NotOffered { tool: string; why: string }
export interface McpStatus {
  /** `waiting`: nothing started yet (it starts when a chat needs it). */
  state: 'running' | 'failed' | 'needs-key' | 'waiting';
  words?: string;
  /** W58: a `failed` one that had been running: it stopped, it did not fail to start. */
  ran?: boolean;
  tools: number;
  /** The names of the offered tools, as the server lists them. */
  names: string[];
  offered: number;
  /** About how many tokens the offered tools add to every request. */
  tokens: number;
  notOffered: NotOffered[];
}

/** `asleep`: no process; its tools are listed from the cache. */
type State = 'asleep' | 'starting' | 'ready' | 'failed' | 'needs-key';
interface Slot {
  server: McpServer;
  cwd: string;
  /** What the process was started from: a changed one is stopped on `sync`. */
  fp: string;
  state: State;
  words?: string;
  ac: AbortController;
  child?: ReturnType<typeof spawnHeld>['child'];
  link?: ReturnType<typeof spawnHeld>['link'];
  /** The connection of a `url` server: it plays the child's pipes. */
  io?: ReturnType<typeof httpPipes>;
  client?: Client;
  exited?: Promise<void>;
  starting?: Promise<void>;
  stopping: boolean;
  offered: Offered[];
  notOffered: NotOffered[];
  tokens: number;
  /** The list of its last run, while it sleeps or starts. */
  cached?: Offered[];
  /** W58: it got ready once. A failed slot with `ran` starts again at the next use. */
  ran?: boolean;
  /** This slot replaces one that ran: a call waits for it, and the first result says so. */
  again?: boolean;
  /** The first result after a restart still has to say it. ponytail: one chat of the folder hears it (the first to call); per chat when it matters. */
  tell?: boolean;
  /** A call already told of the death. */
  told?: boolean;
}

const STOP_WAIT_MS = 3000;
/** How long the pipes of a server that has exited may stay open (its last lines are still read). */
const PIPES_MS = 1000;
// ponytail: one start bound for every server; a setting if users need another
const START_SECS = 60;
// The same memory bound as the client's (`client.ts` MAX_LINE).
const HTTP_MAX_LINE = 256 * 1024 * 1024;
// As the memory server: the third death in 10 minutes ends the restarts; the count is over a sliding window, so later it starts again.
const DEATHS = 3;
const DEATH_MS = 10 * 60_000;
const GAVE_UP = `Reins does not start it again for now: it stopped ${DEATHS} times in 10 minutes.`;
const NAME_OK = /^[A-Za-z0-9_-]{1,64}$/;

export const toolName = (server: string, tool: string) => `mcp__${server}__${tool}`;

/** `WATCH.died` with a full stop, also after a last line that has none, so a sentence can follow. */
const stopped = (what: string, last: string): string => WATCH.died(what, last).replace(/([^.!?])$/, '$1.');

const nameOf = (b: Block) => {
  const r = b.resource;
  const tail = (r?.uri ?? '').split(/[\\/]/).pop();
  return tail || `${b.type}.${(b.mimeType ?? r?.mimeType ?? '').split('/')[1]?.split(/[;+]/)[0] || 'bin'}`;
};

/** An answer in parts: the text blocks (and a resource's text, and a link's uri) joined; else `structuredContent`. An image, sound or resource blob is stored through `put` and comes back as media. */
export async function answerParts(a: Answer, put: (buf: Buffer, name: string) => Promise<Media>): Promise<{ text: string; media: Media[] }> {
  const lines: string[] = [];
  const media: Media[] = [];
  for (const b of a.content ?? []) {
    if (b.type === 'text' && typeof b.text === 'string') lines.push(b.text);
    else if ((b.type === 'image' || b.type === 'audio') && typeof b.data === 'string') media.push(await put(Buffer.from(b.data, 'base64'), nameOf(b)));
    else if (b.type === 'resource' && typeof b.resource?.text === 'string') lines.push(b.resource.text);
    else if (b.type === 'resource' && typeof b.resource?.blob === 'string') media.push(await put(Buffer.from(b.resource.blob, 'base64'), nameOf(b)));
    else if (b.type === 'resource_link' && typeof b.uri === 'string') lines.push(b.uri);
  }
  const out = lines.length || a.structuredContent === undefined ? lines.join('\n') : JSON.stringify(a.structuredContent);
  return { text: a.isError ? `The tool reported an error: ${out}` : out, media };
}

export function createMcpPool(deps: PoolDeps) {
  const redact = deps.redact ?? ((s: string) => s);
  const launch = deps.spawn ?? spawnHeld;
  let servers: McpServer[] = [];
  const slots = new Map<string, Slot>();
  const keyOf = (cwd: string, id: string) => `${id}\0${cwd}`;
  /** When each server of a folder died, within the window. A `url` server is never counted: a session that ends is normal there. */
  const deaths = new Map<string, number[]>();
  const recent = (s: Slot): number => (deaths.get(keyOf(s.cwd, s.server.id)) ?? []).filter((t) => Date.now() - t < DEATH_MS).length;
  const gaveUp = (s: Slot): boolean => recent(s) >= DEATHS;
  /** What a failed slot says about itself: it gave up, or it did not start. */
  const whyDown = (s: Slot): string => (gaveUp(s) ? `MCP server ${s.server.label} stopped. ${GAVE_UP}` : `MCP server ${s.server.label} did not start: ${s.words}.`);
  const keysOf = (s: McpServer) => (s.keys ?? []).map((v) => ({ v, value: deps.key(s.id, v) }));
  const fingerprint = (s: McpServer) => JSON.stringify([s, keysOf(s).map((k) => k.value ?? '')]);
  const said = (e: unknown) => {
    const tail = (e as { stderrTail?: string }).stderrTail;
    const line = tail?.split('\n').map((l) => l.trim()).find(Boolean);
    return redact((line ?? ((e as { message?: string }).message ?? String(e))).split('\n')[0]!.slice(0, 300).replace(/\.$/, ''));
  };

  /** Ends stdin, waits, kills the holder's tree after 3 s. Resolves once the process has closed. */
  async function kill(s: Slot): Promise<void> {
    s.stopping = true;
    s.ac.abort(new Error('The server was stopped.'));
    const { child, exited } = s;
    if (s.io) { s.io.kill(); return; }
    if (!child || !exited) return;
    try { if (s.client) s.client.close(); else child.stdin.end(); } catch { /* already closed */ }
    const t = setTimeout(() => killTree(child.pid, deps.env()), STOP_WAIT_MS);
    try { await exited; } finally { clearTimeout(t); s.link?.destroy(); }
  }
  function fail(s: Slot, words: string): void {
    if (s.stopping) return;
    s.state = 'failed';
    s.words = words;
    s.client = undefined;
    s.cached = undefined;
    if (!s.ran) dropCache(s);   // a server that ran keeps its list: the next start shows it
    s.offered = [];
    s.notOffered = [];
    void kill(s);
    // A restart that did not get ready: one row. Its new slot has no `ran`, so nothing tries it again.
    if (s.again && !s.ran) deps.onDied?.(s.cwd, s.server.id, `MCP server ${s.server.label} could not be started again: ${words}. Its tools are not in this chat.`, '');
  }
  async function halt(s: Slot): Promise<void> {
    if (slots.get(keyOf(s.cwd, s.server.id)) === s) slots.delete(keyOf(s.cwd, s.server.id));
    await kill(s);
  }

  function offerOf(s: Slot, tools: Tool[]): { offered: Offered[]; notOffered: NotOffered[] } {
    const only = s.server.tools;
    const offered: Offered[] = [];
    const notOffered: NotOffered[] = [];
    for (const t of tools) {
      const name = toolName(s.server.id, t.name);
      if (only && !only.includes(t.name)) notOffered.push({ tool: t.name, why: 'not in your list' });
      else if (name.length > 64) notOffered.push({ tool: t.name, why: 'name too long' });
      else if (!NAME_OK.test(name)) notOffered.push({ tool: t.name, why: 'name has characters a model cannot take' });
      else if (t.inputSchema?.type !== 'object') notOffered.push({ tool: t.name, why: 'input is not an object' });
      else offered.push({ name, server: s.server.id, tool: t.name, description: typeof t.description === 'string' ? t.description : '', inputSchema: t.inputSchema, ...(s.server.triggers && { triggers: s.server.triggers }) });
    }
    return { offered, notOffered };
  }
  function offer(s: Slot, tools: Tool[]): void {
    const { offered, notOffered } = offerOf(s, tools);
    s.offered = offered;
    s.notOffered = notOffered;
    s.tokens = Math.ceil(JSON.stringify(offered.map((o) => ({ name: o.name, description: o.description, input_schema: o.inputSchema }))).length / 4);
  }

  // The tool-list cache (W27 2.2). Best effort: a read or write that fails is no cache. The key holds the server's config and the names of its keys, never a key value.
  const cacheFile = (s: Slot) => (deps.cacheDir ? path.join(deps.cacheDir, `${encodeURIComponent(s.server.id)}.json`) : undefined);
  const cacheKey = (s: McpServer) => createHash('sha256').update(JSON.stringify([s, s.keys ?? []])).digest('hex');
  function dropCache(s: Slot): void {
    const f = cacheFile(s);
    if (f) fs.rmSync(f, { force: true });
  }
  function writeCache(s: Slot, tools: Tool[]): void {
    const f = cacheFile(s);
    if (!f) return;
    try {
      const text = JSON.stringify({ key: cacheKey(s.server), tools: JSON.parse(JSON.stringify(tools, (_k, v) => (typeof v === 'string' ? redact(v) : v))) });
      if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text) return;
      fs.mkdirSync(deps.cacheDir!, { recursive: true });
      fs.writeFileSync(f, text);
    } catch { /* no cache this time */ }
  }
  function readCache(s: Slot): void {
    const f = cacheFile(s);
    if (!f) return;
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8')) as { key?: string; tools?: Tool[] };
      if (c.key === cacheKey(s.server) && Array.isArray(c.tools)) s.cached = offerOf(s, c.tools).offered;
    } catch { /* missing or broken: ignored, replaced at the next ready */ }
  }

  /** The files of servers no longer on are deleted. */
  function dropStale(next: McpServer[]): void {
    if (!deps.cacheDir) return;
    const on = new Set(next.map((x) => `${encodeURIComponent(x.id)}.json`));
    try { for (const n of fs.readdirSync(deps.cacheDir)) if (n.endsWith('.json') && !on.has(n)) fs.rmSync(path.join(deps.cacheDir, n), { force: true }); } catch { /* no folder yet */ }
  }

  async function handshake(s: Slot): Promise<void> {
    const { label, timeout = START_SECS } = s.server;
    const timer = setTimeout(() => s.ac.abort(new Error(`no answer within ${timeout} s`)), timeout * 1000);
    try {
      const client = await openClient((s.io ?? s.child)!, s.ac.signal, { stopped: `MCP server ${label} stopped while answering.`, refused: `MCP server ${label} refused the request.` });
      if (s.stopping) return;
      s.client = client;
      offer(s, client.tools);
      writeCache(s, client.tools);
      s.state = 'ready';
      s.ran = true;
      s.tell = s.again;
      void client.exited.then(() => {
        if (s.state !== 'ready' || s.stopping) return;
        if (!s.server.url) deaths.set(keyOf(s.cwd, s.server.id), [...(deaths.get(keyOf(s.cwd, s.server.id)) ?? []).filter((t) => Date.now() - t < DEATH_MS), Date.now()]);
        fail(s, said({ message: 'The server stopped.', stderrTail: client.stderrTail }));
        // A call that was open has run its `catch` by now (the client rejects it before `exited` resolves) and marked the slot.
        if (s.told || s.server.url) return;
        const last = redact(lastLine(client.stderrTail));
        deps.onDied?.(s.cwd, s.server.id, `${stopped(`MCP server ${label}`, last)} ${gaveUp(s) ? GAVE_UP : 'Reins starts it again with the next message.'}`, last);
      });
    } catch (e) {
      fail(s, said(e));
    } finally {
      clearTimeout(timer);
    }
  }

  function begin(cwd: string, server: McpServer, awake: boolean): Slot {
    const missing = keysOf(server).filter((k) => !k.value).map((k) => k.v);
    const s: Slot = { server, cwd, fp: fingerprint(server), state: 'starting', ac: new AbortController(), stopping: false, offered: [], notOffered: [], tokens: 0 };
    slots.set(keyOf(cwd, server.id), s);
    if (missing.length) {
      s.state = 'needs-key';
      s.words = `MCP server ${server.label} needs its key ${missing.join(', ')}, so its tools are not in this chat. Add it in Mods.`;
      return s;
    }
    readCache(s);
    // ponytail: a tool the server gained since its last run is not found until something wakes it; start one with an old list now and then if that bites
    if (!awake && !server.url && s.cached?.length) { s.state = 'asleep'; return s; }
    try {
      if (server.url) {
        // The filled headers live in this call only: never on `server`, the slot, a row or the cache.
        const vals = new Map(keysOf(server).map((k) => [k.v, k.value!]));
        const headers = Object.fromEntries(Object.entries(server.headers ?? {}).map(([n, v]) => [n, v.replace(/\$\{(\w+)\}/g, (m, name: string) => vals.get(name) ?? m)]));
        const io = httpPipes({ url: server.url, ...(server.transport ? { transport: server.transport } : {}), headers, signal: s.ac.signal, maxLine: HTTP_MAX_LINE, label: server.label });
        s.io = io;
        s.exited = new Promise<void>((ok) => io.on('close', ok));
        s.starting = handshake(s);
        return s;
      }
      const env = { ...deps.env(), ...server.env, ...Object.fromEntries(keysOf(server).map((k) => [k.v, k.value!])) };
      const { child, link } = launch(server.command!, { cwd, env });
      s.child = child;
      s.link = link;
      s.exited = new Promise<void>((ok) => { child.once('close', ok); child.once('error', (e) => { fail(s, said(e)); ok(); }); });
      // `close` waits for the pipes, and a process the dead server left behind can hold them for ever: the open call and a stop would wait with it.
      child.once('exit', () => {
        const t = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); link.destroy(); }, PIPES_MS);
        child.once('close', () => clearTimeout(t));
      });
      s.starting = handshake(s);
    } catch (e) {
      fail(s, said(e));
    }
    return s;
  }

  /** Starts what is missing in the folder; a failed start is tried again only with `retry` (a chat opening, not every turn). A `url` server is tried again every time: a session that ended is normal for HTTP. `wake` is the server needed now: it does not sleep. */
  function ensure(cwd: string, retry: boolean, wake?: string): void {
    for (const server of servers) {
      const old = slots.get(keyOf(cwd, server.id));
      const now = server.id === wake;
      if (old && !(now && old.state === 'asleep') && !((retry || server.url || old.ran) && old.state === 'failed') && !(old.state === 'needs-key' && keysOf(server).every((k) => k.value))) continue;
      if (old?.state === 'failed' && gaveUp(old)) continue;
      if (old) void halt(old);
      // The new slot has no `ran` until it is ready, so a server that cannot start is not tried each turn.
      const s = begin(cwd, server, now || !!old?.ran);
      if (old?.ran && !server.url) s.again = true;
    }
  }
  const inFolder = (cwd: string) => servers.flatMap((sv) => slots.get(keyOf(cwd, sv.id)) ?? []);
  const seen = (mine: Slot[]): Seen => {
    const wait = mine.filter((s) => s.state === 'starting');
    const cached = mine.filter((s) => s.state === 'starting' || s.state === 'asleep').flatMap((s) => s.cached ?? []);
    return {
      tools: mine.filter((s) => s.state === 'ready').flatMap((s) => s.offered),
      notes: mine.flatMap((s) => (s.state === 'needs-key' ? [s.words!] : s.state === 'failed' ? [`${whyDown(s)} Its tools are not in this chat.`] : [])),
      starting: wait.map((s) => s.server.label),
      startingIds: wait.map((s) => s.server.id),
      ...(cached.length ? { cached } : {}),
    };
  };
  /** Waits for these starts; Stop (the signal) ends the wait early. */
  const settle = (mine: Slot[], signal: AbortSignal): Promise<void> => {
    const wait = mine.filter((s) => s.state === 'starting').map((s) => s.starting!);
    if (!wait.length) return Promise.resolve();
    return new Promise<void>((ok) => {
      if (signal.aborted) return ok();
      signal.addEventListener('abort', () => ok(), { once: true });
      void Promise.all(wait).then(() => ok());
    });
  };

  return {
    /** The servers that are on and trusted now. A removed, switched off or changed one (key included) is stopped; the rest are left. */
    async sync(next: McpServer[]): Promise<void> {
      servers = next;
      const stops: Promise<void>[] = [];
      for (const s of [...slots.values()]) {
        const now = next.find((x) => x.id === s.server.id);
        // A server switched off or changed starts with a clean count.
        if (!now || fingerprint(now) !== s.fp) { deaths.delete(keyOf(s.cwd, s.server.id)); stops.push(halt(s)); }
      }
      await Promise.all(stops);
      dropStale(next);
    },
    /** A chat opened in the folder: start every server that cannot sleep, so the start overlaps the typing. */
    open: (cwd: string): void => ensure(cwd, true),
    /** The labels of the servers in the folder that are still starting. */
    starting: (cwd: string): string[] => inFolder(cwd).filter((s) => s.state === 'starting').map((s) => s.server.label),
    /** What is ready now, with no waiting (it still starts a server switched on since the chat opened). */
    tools(cwd: string): Seen {
      ensure(cwd, false);
      return seen(inFolder(cwd));
    },
    /** Wakes one server if it sleeps and waits for it alone; Stop ends the wait. Never throws. */
    async one(cwd: string, serverId: string, signal: AbortSignal): Promise<Seen> {
      ensure(cwd, false, serverId);
      const mine = inFolder(cwd).filter((s) => s.server.id === serverId);
      await settle(mine, signal);
      return seen(mine);
    },
    /** One tool call, as the model named it. Returns the text and the media; an error throws. */
    async call(cwd: string, name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string; media: Media[] }> {
      // W58: a server that ran and died is started again, and only such a restart is waited for: one that hangs at its first start answers "not available" at once.
      const mineOf = inFolder(cwd).filter((x) => name.startsWith(toolName(x.server.id, '')));
      // A sleeping one is woken and waited for (a pinned tool is called with no load before it).
      const asleep = mineOf.find((x) => x.state === 'asleep' && x.cached?.some((o) => o.name === name));
      if (asleep) {
        ensure(cwd, false, asleep.server.id);
        await settle(inFolder(cwd).filter((x) => x.server.id === asleep.server.id), signal);
      } else if (mineOf.some((x) => x.again || (x.ran && x.state === 'failed'))) {
        ensure(cwd, false);
        await settle(inFolder(cwd).filter((x) => x.again && name.startsWith(toolName(x.server.id, ''))), signal);
      }
      const s = inFolder(cwd).find((x) => x.state === 'ready' && x.offered.some((o) => o.name === name));
      const tool = s?.offered.find((o) => o.name === name);
      if (!s || !tool) {
        const down = inFolder(cwd).find((x) => x.state === 'failed' && name.startsWith(toolName(x.server.id, '')));
        throw new Error(`The MCP tool ${name} is not available.${down ? ` ${whyDown(down)}` : ''}`);
      }
      const { label, timeout } = s.server;
      const ac = new AbortController();
      const stop = () => ac.abort(signal.reason);
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      const timer = timeout ? setTimeout(() => ac.abort(new Error(`MCP server ${label} did not answer within ${timeout} s.`)), timeout * 1000) : undefined;
      try {
        const { text, media } = await answerParts(await s.client!.call(tool.tool, input, ac.signal), deps.putMedia);
        const first = s.tell ? `[Reins: MCP server ${label} had stopped and was started again. What it held in memory is gone.]\n` : '';
        s.tell = false;
        return { text: first + redact(text), media };
      } catch (e) {
        // W49 T9: the server's process closed under this call (the client's stop error carries its stderr): say what died and its last line, once, for the row and the result.
        if (e instanceof ToolError && 'stderrTail' in e) {
          s.told = true;
          const what = `MCP server ${label}`;
          const last = redact(lastLine((e as { stderrTail?: string }).stderrTail));
          // This death is not counted yet (`exited` resolves after this), so the third one is two counted and this.
          const over = !s.server.url && recent(s) >= DEATHS - 1;
          throw Object.assign(new Error(over ? `${stopped(what, last)} ${GAVE_UP}` : WATCH.died(what, last)), { died: { what, ...(last ? { last } : {}) } });
        }
        throw e;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    },
    /** What a tool does, for its row and card. */
    describe: (name: string): string | undefined => [...slots.values()].flatMap((s) => [...s.offered, ...(s.cached ?? [])]).find((o) => o.name === name)?.description || undefined,
    /** The state of one server over every folder. */
    status(id: string): McpStatus {
      const server = servers.find((x) => x.id === id);
      const mine = [...slots.values()].filter((s) => s.server.id === id);
      const ready = mine.find((s) => s.state === 'ready');
      const base = { tools: 0, names: [] as string[], offered: 0, tokens: 0, notOffered: [] as NotOffered[] };
      if (server && keysOf(server).some((k) => !k.value)) return { ...base, state: 'needs-key' };
      if (ready) return { state: 'running', tools: ready.offered.length + ready.notOffered.length, names: ready.offered.map((o) => o.tool), offered: ready.offered.length, tokens: ready.tokens, notOffered: ready.notOffered };
      const failed = mine.find((s) => s.state === 'failed');
      if (failed) return { ...base, state: 'failed', words: failed.words, ...(failed.ran ? { ran: true } : {}) };
      return { ...base, state: 'waiting' };
    },
    /** No open chat is in the folder: stop its servers. */
    async release(cwd: string): Promise<void> {
      await Promise.all([...slots.values()].filter((s) => s.cwd === cwd).map(halt));
    },
    /** The server's close: resolves only after every process has exited. */
    async stopAll(): Promise<void> {
      servers = [];
      await Promise.all([...slots.values()].map(halt));
    },
  };
}
