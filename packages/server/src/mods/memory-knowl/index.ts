// The Knowl memory backend (W3). One `knowl serve` child per project store, kept in a small pool; the typed calls live in client.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { exec, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { HostConfig, MemoryAction, MemoryBackend, MemoryCan, MemoryHealth, MemoryHost, MemoryItem, MemoryLimits, MemorySetting, MemoryScope, ModApi } from '../types.js';
import { STORED, callText, context, enumOf, feedback as sendFeedback, openClient, query, queryOne, store, timeline, ToolError, update, type Client, type QueryRow } from './client.js';

const NEED_GIT = 'Memory needs a git repository here.';
const OTHER_STORE = "This note is in another store; Reins edits only this project's notes.";
const HANDSHAKE_MS = 30_000;
/** The first search's wait while starting (it sets up the search model); within the handshake's 30 s. */
const WARM_MS = 20_000;
/** The text of that first search (tests' fake Knowl answers it apart). */
export const WARM_QUERY = 'warm up';
const STOP_WAIT_MS = 3000;
const WINDOW_MS = 10 * 60_000;
/** The wait after the first and the second failure inside the window; the third needs Restart. */
const BACKOFF_MS = [1000, 5000];
const SEEN_MAX = 5000;
const CLI_MS = 60_000;
const SHELL_MS = 15_000;
const LICENSE_MAX = 64 * 1024;
/** The kind a run note is filed under; a Knowl whose live enum lacks it cannot take run notes. */
const OUTCOME_KIND = 'state';
/** The kind a note is filed under; a Knowl whose live enum lacks it cannot take notes. */
const NOTE_KIND = 'fact';
const NO_PROJECT ='Pick a project first.';
const NONE = { text: '', tokens: 0, titles: [] as string[] };
type Tools = 'all' | 'off';
const DEFAULTS = { program: '', tools: 'all' as Tools, embeddings: false };
const SETTINGS: MemorySetting[] = [
  { key: 'program', label: 'Knowl program', type: 'path', default: '', words: 'The path of an installed Knowl (its dist/index.js). Empty: the copy that comes with Reins.' },
  { key: 'tools', label: 'Knowl tools for the agent', type: 'choice', default: 'all', choices: [{ value: 'all', label: 'All tools' }, { value: 'off', label: 'Off' }], words: 'Which Knowl tools Claude can call. Off: none.' },
  { key: 'embeddings', label: 'Search model download', type: 'boolean', default: false, shownWith: 'program', words: 'Let your Knowl download its search model (about 53 MB from huggingface.co).' },
];
const ACTIONS: MemoryAction[] = [
  { id: 'check', label: 'Check' },
  { id: 'backup', label: 'Back up' },
  { id: 'restart', label: 'Restart' },
  { id: 'find', label: 'Find my installed Knowl' },
  { id: 'bundled', label: 'Use the bundled Knowl' },
  { id: 'license', label: 'Show the license' },
];

/** W49: Knowl's own description of a tool goes to the agent cut to this many characters (every message carries it). */
const AGENT_DESC_MAX = 400;
type AgentWords = { text: string; fields: Record<string, string> };
/**
 * W60: one Knowl tool as the agent gets it. With words (agent-words.json): our description, and our words for each field they list
 * (a field they lack keeps Knowl's). Type, choices, limits and required are always the live ones. The live schema is not changed: `checkCall` reads it.
 */
export function forAgent(tool: { name: string; description?: string; inputSchema?: unknown }, words?: AgentWords): { name: string; description: string; schema: Record<string, unknown> } {
  const { name } = tool;
  const inputSchema = tool.inputSchema as Record<string, unknown>;
  if (!words) return { name, description: (tool.description ?? '').slice(0, AGENT_DESC_MAX), schema: inputSchema };
  const schema = structuredClone(inputSchema);
  const props = schema?.properties as Record<string, { description?: string }> | undefined;
  for (const [field, text] of Object.entries(words.fields)) {
    const p = props?.[field];
    if (p) p.description = text;
  }
  return { name, description: words.text, schema };
}
interface Mod { knowl: { range: string; need: string[]; agent: string[]; use: { feedback?: string; history?: string }; write: string[] } }
type Found = { root: string; key: string } | { words: string };
/** The one `knowl serve` every project shares; each call names its project (`__projectRoot`). */
/** Its own abort signal: a call with no signal of its own waits on it, so only stopping the process cancels such a call, never one project's start-up timer. */
interface Hub { child: ChildProcessWithoutNullStreams; exited: Promise<void>; opening: Promise<Client>; gone: boolean; ac: AbortController }
interface Slot {
  root: string; key: string; scaffold: boolean;
  state: MemoryHealth['state']; words?: string; version?: string;
  can: MemoryCan[]; kinds: string[]; statuses: string[];
  /** This project's view of the shared server: every call names the project. */
  client?: Client; hub?: Hub;
  starting?: Promise<MemoryHealth>;
  stopping: boolean;
  idle?: ReturnType<typeof setTimeout>;
  used: number;
  failures: number[]; retryAt: number;
  notice?: string;
}

const parts = (v: string): number[] => v.split('-')[0]!.split('.').map((n) => parseInt(n, 10) || 0);
function cmp(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d; }
  return 0;
}
/** `range` is space separated comparisons of `x.y.z`: `>=5.28.1 <6.0.0`. */
function inRange(v: string, range: string): boolean {
  return range.split(/\s+/).filter(Boolean).every((t) => {
    const m = /^(>=|<=|>|<|=)?(.+)$/.exec(t)!;
    const c = cmp(v, m[2]!);
    if (m[1] === '>=') return c >= 0;
    if (m[1] === '>') return c > 0;
    if (m[1] === '<=') return c <= 0;
    if (m[1] === '<') return c < 0;
    return c === 0;
  });
}
/** Where `npm i -g` puts Knowl: the npm prefix when npm set one, else npm's default for this platform. */
export function globalKnowl(env: NodeJS.ProcessEnv, platform = process.platform, execPath = process.execPath): string {
  const win = platform === 'win32';
  const prefix = env.npm_config_prefix || (win ? path.join(env.APPDATA ?? '', 'npm') : path.dirname(path.dirname(execPath)));
  return path.join(prefix, win ? '' : 'lib', 'node_modules', '@dat999zx', 'knowl', 'dist', 'index.js');
}
const said = (e: unknown): string => String(e instanceof Error ? e.message : e).split('\n')[0]!.slice(0, 200);
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };
const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const has = (p: string): boolean => fs.existsSync(p);
function up(from: string, test: (dir: string) => boolean): string | undefined {
  let d = from;
  for (;;) {
    if (test(d)) return d;
    const p = path.dirname(d);
    if (p === d) return undefined;
    d = p;
  }
}
/** The main checkout of a folder holding a `.git` entry: itself, unless `.git` is the file of a linked worktree. */
function mainCheckout(dir: string): string {
  try {
    const g = path.join(dir, '.git');
    if (fs.statSync(g).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
      if (m) {
        const gitDir = path.resolve(dir, m[1]!.trim());
        const common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
        if (path.basename(common) === '.git') return real(path.dirname(common));
      }
    }
  } catch { /* not a linked worktree */ }
  return dir;
}
/** A row with no `namespace` is the project's own ONLY because client.query() sends explain:true (single store) and scope:'local' (this repo, no linked peers).
 *  With a workspace active an own row also carries `repo` (this repo's name), so a `repo` key says nothing: the scope is what keeps peers out (probed on 5.28.1, see the REAL test 9). */
const isOwn = (r: QueryRow): boolean => r.namespace === undefined || r.namespace === 'project';
/** Reins marks its own notes with the tag and the source `reins` (byReins, edit and hide rules); a write the agent makes must not carry them. */
function asAgent(input: Record<string, unknown>): Record<string, unknown> {
  const o = { ...input };
  if (Array.isArray(o.tags)) o.tags = o.tags.filter((t) => t !== 'reins');
  if (o.source === 'reins') o.source = 'agent';
  return o;
}
const lineOf = (s: string): string => s.split('\n')[0]!.trim().slice(0, 160);
const pkgVersion = (entry: string): string | undefined => {
  try { return String(JSON.parse(fs.readFileSync(path.join(path.dirname(entry), '..', 'package.json'), 'utf8')).version); } catch { return undefined; }
};
/** Runs in `cwd` (the Reins home): on Windows cmd looks in the current folder first, so the folder Reins was started from must never be it. */
const shell = (line: string, env: NodeJS.ProcessEnv, cwd: string): Promise<{ ok: boolean; out: string }> => new Promise((ok) => {
  try { fs.mkdirSync(cwd, { recursive: true }); } catch { /* exec reports a folder it cannot use */ }
  exec(line, { env, cwd, timeout: SHELL_MS, windowsHide: true }, (err, out) => ok({ ok: !err, out: String(out).trim() }));
});

function itemOf(r: QueryRow, own: boolean): MemoryItem {
  return {
    id: r.id, kind: r.category, title: r.title, text: r.content,
    ...(r.truncated ? { cut: true as const } : {}),
    own,
    ...(own ? {} : { store: r.namespace ?? 'another store' }),
    ...(r.tags?.includes('reins') ? { byReins: true } : {}),
    ...(r.affectedPaths?.length ? { paths: r.affectedPaths } : {}),
  };
}

/** How long one call can hold up the next one of its project. */
const TURN_MS = 30_000;
/**
 * One call at a time for each key. Knowl closes a project's database when any call for it ends, also under a call that still runs: that one then fails
 * with "The client is closed" and a save is lost. A caller that stops waiting gets its error at once; the next call still waits for Knowl's answer
 * (Knowl goes on with a cancelled call), at most `ms`. A call nobody waits for any more when its turn comes is not sent.
 */
export function oneAtATime(ms = TURN_MS): <T>(key: string, send: () => Promise<T>, signal?: AbortSignal) => Promise<T> {
  const last = new Map<string, Promise<void>>();
  return <T>(key: string, send: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const why = (): Error => (signal!.reason instanceof Error ? signal!.reason : new Error('Cancelled.'));
    const before = last.get(key) ?? Promise.resolve();
    const answer = before.then(() => { if (signal?.aborted) throw why(); return send(); });
    last.set(key, before.then(() => new Promise<void>((free) => {
      const t = setTimeout(free, ms);
      const done = () => { clearTimeout(t); free(); };
      answer.then(done, done);
    })));
    if (!signal) return answer;
    return new Promise<T>((ok, no) => {
      const stop = () => no(why());
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      answer.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
    });
  };
}

export function knowlBackend(host: MemoryHost): MemoryBackend {
  const inTurn = oneAtATime();
  const pool = new Map<string, Slot>();
  let hub: Hub | undefined;
  const found = new Map<string, Found>();
  const seen = new Map<string, Set<string>>();
  let limits: MemoryLimits = { maxProjects: 4, idleMinutes: 30 };
  let entry: string | undefined;
  let mod: Mod | undefined;
  let values: typeof DEFAULTS = { ...DEFAULTS };
  const guardFile = path.join(host.home, 'memory-knowl.json');

  const modJson = (): Mod => (mod ??= JSON.parse(fs.readFileSync(new URL('./mod.json', import.meta.url), 'utf8')) as Mod);
  // Tool words (8.1): the data file answers before any start; the first line of each `tools/list` description fills in after one.
  let words: Record<string, string> | undefined;
  const described = new Map<string, string>();
  const wordsFile = (): Record<string, string> => {
    if (!words) {
      try { words = JSON.parse(fs.readFileSync(new URL('./tool-words.json', import.meta.url), 'utf8')) as Record<string, string>; } catch { words = {}; }
    }
    return words;
  };
  /** The bundled Knowl, or the user's global one when that is newer and in the range this mod accepts: updating Knowl needs no Reins release. */
  const entryPath = (): string => {
    if (entry) return entry;
    if (values.program) return (entry = values.program);
    const bundled = path.join(path.dirname(createRequire(import.meta.url).resolve('@dat999zx/knowl/package.json')), 'dist', 'index.js');
    const installed = globalKnowl(host.helperEnv());
    const [b, i] = [pkgVersion(bundled), has(installed) ? pkgVersion(installed) : undefined];
    return (entry = i && b && inRange(i, modJson().knowl.range) && cmp(i, b) > 0 ? installed : bundled);
  };
  /** The environment of every Knowl process: no update check, no model download unless the user's own Knowl may fetch one. */
  const knowlEnv = (): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...host.helperEnv(), KNOWL_NO_UPDATE_CHECK: '1', KNOWL_SKIP_MODEL_DOWNLOAD: '1' };
    if (values.program && values.embeddings) delete env.KNOWL_SKIP_MODEL_DOWNLOAD;
    return env;
  };
  /** A maintenance command (never `serve`): runs the program, ends its stdin, collects the text, 60 s cap. */
  /** `out` is what a person reads (stdout and stderr together); `stdout` alone is what a program parses, so a warning cannot break it. */
  const cli = (args: string[], cwd: string): Promise<{ code: number | null; out: string; stdout: string }> => new Promise((ok) => {
    let out = '';
    let stdout = '';
    let child: ChildProcessWithoutNullStreams;
    try { fs.mkdirSync(cwd, { recursive: true }); child = host.spawnNode([entryPath(), ...args], { cwd, env: knowlEnv() }); } catch (e) { return ok({ code: null, out: said(e), stdout: '' }); }
    const t = setTimeout(() => host.killTree(child.pid, host.helperEnv()), CLI_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => { if (out.length < 256 * 1024) { out += d; stdout += d; } });
    child.stderr.on('data', (d: string) => { if (out.length < 256 * 1024) out += d; });
    child.stdin.on('error', () => { /* a dead child is reported by close */ });
    child.once('error', (e) => { clearTimeout(t); ok({ code: null, out: said(e), stdout: '' }); });
    child.once('close', (code) => { clearTimeout(t); ok({ code, out, stdout }); });
    child.stdin.end();
  });
  /** The data files of this mod (tool names, guidance), read once. */
  const files = new Map<string, string>();
  const dataFile = (name: string): string => {
    let v = files.get(name);
    if (v === undefined) { v = fs.readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'); files.set(name, v); }
    return v;
  };
  const usedLine = (): string => {
    const e = entryPath();
    const v = pkgVersion(e) ?? 'of an unknown version';
    if (values.program) return `Knowl used by Reins: installed ${v} at ${e}`;
    return e === globalKnowl(host.helperEnv()) ? `Knowl used by Reins: your installed ${v}, newer than the bundled one` : `Knowl used by Reins: bundled ${v}`;
  };
  const onPath = async (): Promise<string | undefined> => {
    const r = await shell('knowl --version', host.helperEnv(), host.home);
    return r.ok ? /\d+\.\d+\.\d+\S*/.exec(r.out)?.[0] : undefined;
  };
  const rootOf = (scope: MemoryScope): string | undefined => { const r = resolve(scope.cwd); return 'root' in r ? r.root : undefined; };
  const guard = (): Record<string, string> => {
    try { const v = JSON.parse(fs.readFileSync(guardFile, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  };

  /** Steps 1 to 3 of the store root; cached per folder until Restart. */
  function resolve(cwd: string): Found {
    const hit = found.get(cwd);
    if (hit) return hit;
    const env = host.helperEnv();
    const start = real(cwd);
    const configured = (d: string) => has(path.join(d, '.knowl', 'config.json'));
    const git = up(start, (d) => has(path.join(d, '.git')));
    const main = git ? mainCheckout(git) : undefined;
    let root = up(start, configured);
    if (!root && git && main !== git) root = up(main!, configured);
    if (!root && main && env.KNOWL_DISABLE_SERVE_AUTO_INIT !== '1' && !has(path.join(main, '.knowl', 'skill-trust.json'))) root = main;
    // Its own store, looked at last so it wins: the walk up from it ends at the person's own ~/.knowl, which is no project.
    if (host.plainFolder && fold(start) === fold(real(host.plainFolder))) root = start;
    let r: Found = { words: NEED_GIT };
    if (root) {
      const home = real(env.KNOWL_HOME ?? path.join(env.HOME ?? env.USERPROFILE ?? os.homedir(), '.knowl'));
      if (fold(real(path.join(root, '.knowl'))) !== fold(home)) r = { root, key: fold(root) };
    }
    found.set(cwd, r);
    return r;
  }
  const ownFile = (key: string): string => path.join(host.home, 'memory-knowl', 'own', createHash('sha256').update(key).digest('hex').slice(0, 16) + '.json');
  const seenOf = (key: string): Set<string> => {
    let s = seen.get(key);
    if (!s) {
      s = new Set();
      try {
        const v = JSON.parse(fs.readFileSync(ownFile(key), 'utf8'));
        if (Array.isArray(v)) for (const id of v) if (typeof id === 'string') s.add(id);
      } catch { /* no file, or one that does not parse: empty */ }
      seen.set(key, s);
    }
    return s;
  };
  /** The ids of one call; the file is written once, and only when one of them is new to the set. */
  const remember = (key: string, ids: string[]): void => {
    const s = seenOf(key);
    let fresh = false;
    for (const id of ids) {
      if (!s.delete(id)) fresh = true;
      s.add(id);
      if (s.size > SEEN_MAX) s.delete(s.values().next().value as string);
    }
    if (!fresh) return;
    try {
      const file = ownFile(key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify([...s]));
      fs.renameSync(`${file}.tmp`, file);
    } catch { /* the set stays in memory */ }
  };

  const view = (s: Slot): MemoryHealth => ({
    state: s.state,
    ...(s.words ? { words: s.words } : {}),
    ...(s.version ? { version: s.version } : {}),
    can: s.can, kinds: s.kinds, statuses: s.statuses,
  });
  const bare = (state: MemoryHealth['state'], words?: string): MemoryHealth => ({ state, ...(words ? { words } : {}), can: [], kinds: [], statuses: [] });

  /** Ends the shared server's stdin, waits for it, kills its tree after 3 s. Resolves only once it has closed. */
  async function stopHub(): Promise<void> {
    const h = hub;
    hub = undefined;
    if (!h || h.gone) return;
    h.ac.abort(new Error('Memory stopped.'));
    try { h.child.stdin.end(); } catch { /* already closed */ }
    const t = setTimeout(() => host.killTree(h.child.pid, host.helperEnv()), STOP_WAIT_MS);
    try { await h.exited; } finally { clearTimeout(t); }
  }
  /** The shared server, started once: from the Knowl home, which is never a project, so it serves only the projects calls name. */
  function hubClient(): Hub {
    if (!hub) {
      const env = knowlEnv();
      const cwd = real(env.KNOWL_HOME ?? path.join(env.HOME ?? env.USERPROFILE ?? os.homedir(), '.knowl'));
      fs.mkdirSync(cwd, { recursive: true });
      const child = host.spawnNode([entryPath(), 'serve', '--host', 'reins'], { cwd, env });
      const h: Hub = { child, gone: false, exited: undefined!, opening: undefined!, ac: new AbortController() };
      h.exited = new Promise<void>((ok) => {
        child.once('close', () => { h.gone = true; ok(); });
        child.once('error', () => { h.gone = true; ok(); });
      });
      h.opening = openClient(child, h.ac.signal);
      h.opening.catch(() => { if (hub === h) void stopHub(); });
      void h.exited.then(() => {
        if (hub === h) hub = undefined;
        for (const s of pool.values()) if (s.hub === h && s.state === 'ready' && !s.stopping) fail(s, 'Memory stopped.');
      });
      hub = h;
    }
    return hub;
  }
  /** A deliberate stop: the slot leaves the pool and is not a failure. The shared server stops with the last project that uses it. */
  async function halt(s: Slot): Promise<void> {
    s.stopping = true;
    clearTimeout(s.idle);
    if (pool.get(s.key) === s) pool.delete(s.key);
    s.state = 'stopped';
    if (![...pool.values()].some((o) => o.state === 'starting' || o.state === 'ready')) await stopHub();
  }
  function fail(s: Slot, words: string): void {
    if (s.stopping) return;
    const at = Date.now();
    s.state = 'error';
    s.client = undefined;
    s.failures = [...s.failures.filter((t) => at - t < WINDOW_MS), at];
    const wait = BACKOFF_MS[s.failures.length - 1];
    s.retryAt = wait === undefined ? Infinity : at + wait;
    s.words = wait === undefined ? `${words} Memory starts again only when you choose Restart.` : words;
    clearTimeout(s.idle);
  }
  function touch(s: Slot): void {
    s.used = Date.now();
    clearTimeout(s.idle);
    s.idle = setTimeout(() => { void halt(s); }, limits.idleMinutes * 60_000);
    s.idle.unref?.();
  }

  async function handshake(s: Slot): Promise<MemoryHealth> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('Memory did not start within 30 seconds.')), HANDSHAKE_MS);
    try {
      const h = hubClient();
      s.hub = h;
      const shared = await Promise.race([h.opening, new Promise<never>((_, no) => ac.signal.addEventListener('abort', () => no(ac.signal.reason), { once: true }))]);
      if (s.stopping) return bare('stopped');
      const client: Client = { ...shared, call: (name, input, signal) => inTurn(s.key, () => shared.call(name, { ...input, __projectRoot: s.root }), signal), close: () => {} };
      const { range, need, use } = modJson().knowl;
      const names = new Set(client.tools.map((t) => t.name));
      for (const t of client.tools) { const line = typeof t.description === 'string' ? t.description.split('\n')[0]!.trim().slice(0, 300) : ''; if (line) described.set(t.name, line); }
      const v = client.serverVersion;
      const refuse = (words: string): MemoryHealth => {
        s.state = 'unsupported';
        s.words = words;
        s.version = v;
        return view(s);
      };
      if (!inRange(v, range)) return refuse(`Memory is off: this Knowl (${v}) is not a version Reins can use. Reins needs a Knowl in ${range}.`);
      const lacks = need.find((n) => !names.has(n));
      if (lacks) return refuse(`Memory is off: this Knowl (${v}) lacks ${lacks}. Reins needs a Knowl in ${range}.`);
      const record = guard();
      const last = record[s.key];
      if (last && cmp(v, last) < 0) return refuse(`This project's memory was last opened by Knowl ${last}; the Knowl Reins uses (${v}) is older. Choose your installed Knowl in Settings or update Reins.`);
      if (!last || cmp(v, last) > 0) {
        try { fs.mkdirSync(host.home, { recursive: true }); fs.writeFileSync(guardFile, JSON.stringify({ ...record, [s.key]: v }, null, 2)); } catch { /* the guard is best effort */ }
      }
      s.client = client;
      s.version = v;
      s.kinds = enumOf(client.tools, 'knowl_store', 'category');
      s.can = ['pack', 'recall', 'write', 'edit', 'hide', ...(use.feedback && names.has(use.feedback) ? ['feedback' as const] : []), ...(use.history && names.has(use.history) ? ['history' as const] : []), ...(s.kinds.includes(NOTE_KIND) ? ['note' as const] : [])];
      s.statuses = enumOf(client.tools, 'knowl_update', 'status');
      // The first search sets up Knowl's search model (a one-time copy of about 50 MB, 8 to 12 s measured on a fresh home).
      // Do it here, while the slot says starting, so the first reply's recall is not the one that pays for it and runs out of time.
      try { await query(client, { query: WARM_QUERY, limit: 1 }, AbortSignal.timeout(WARM_MS)); } catch { /* best effort: a reply's recall still works, only slower */ }
      if (s.stopping) return bare('stopped');
      if (h.gone) { fail(s, 'Memory stopped while answering.'); return view(s); }
      s.state = 'ready';
      s.words = undefined;
      if (s.scaffold) s.notice = `Memory started a store in ${path.join(s.root, '.knowl')} for this project.`;
      touch(s);
      return view(s);
    } catch (e) {
      if (s.stopping) return bare('stopped');
      fail(s, said(e));
      return view(s);
    } finally {
      clearTimeout(timer);
    }
  }

  function open(r: { root: string; key: string }, failures: number[]): Slot {
    const s: Slot = { root: r.root, key: r.key, scaffold: !has(path.join(r.root, '.knowl', 'config.json')), state: 'starting', can: [], kinds: [], statuses: [], stopping: false, used: Date.now(), failures, retryAt: 0 };
    pool.set(r.key, s);
    // Knowl starts a store by itself only in a git repository; an empty config is all it needs elsewhere (its `init` would write AGENTS.md and more there).
    // In a git repository Knowl writes its .gitignore last, so git sees the new store as changes for a moment and a merge of a parallel run is refused: the ignore file goes in first.
    if (s.scaffold) {
      const [name, text] = has(path.join(r.root, '.git')) ? ['.gitignore', '*\n'] : ['config.json', '{}\n'];
      try {
        fs.mkdirSync(path.join(r.root, '.knowl'), { recursive: true });
        fs.writeFileSync(path.join(r.root, '.knowl', name!), text!, { flag: 'wx' });
      } catch { /* there already, or the first call says that there is no store */ }
    }
    s.starting = handshake(s);
    const live = [...pool.values()].filter((o) => o.state === 'starting' || o.state === 'ready');
    while (live.length > limits.maxProjects) {
      const old = live.filter((o) => o !== s).sort((a, b) => a.used - b.used)[0];
      if (!old) break;
      live.splice(live.indexOf(old), 1);
      void halt(old);
    }
    return s;
  }

  const waitOn = (s: Slot, signal: AbortSignal): Promise<MemoryHealth> => new Promise((ok) => {
    const early = () => ok(view(s));
    if (signal.aborted) return early();
    signal.addEventListener('abort', early, { once: true });
    void s.starting!.then((h) => { signal.removeEventListener('abort', early); ok(h); });
  });
  /** The handshake's answer; the one-time notice goes out with the first ready answer. */
  function handOut(s: Slot, h: MemoryHealth): MemoryHealth {
    if (h.state !== 'ready' || !s.notice) return h;
    const notice = s.notice;
    s.notice = undefined;
    return { ...h, notice };
  }

  async function start(scope: MemoryScope, signal: AbortSignal): Promise<MemoryHealth> {
    try {
      const r = resolve(scope.cwd);
      if ('words' in r) return bare('unsupported', r.words);
      const s = pool.get(r.key);
      if (s?.state === 'ready') { touch(s); return handOut(s, view(s)); }
      if (s?.state === 'starting') return handOut(s, await waitOn(s, signal));
      if (s?.state === 'unsupported') return view(s);
      if (s?.state === 'error' && Date.now() < s.retryAt) return view(s);
      const n = open(r, s?.failures ?? []);
      return handOut(n, await waitOn(n, signal));
    } catch (e) {
      return bare('error', said(e));
    }
  }
  /** The backup files this run has named: one still being written is not on the disk yet. */
  const backups = new Set<string>();
  /** The last tool list `hostConfig` gave per folder, for a turn that starts while Knowl is still starting. */
  const lastHost = new Map<string, HostConfig>();
  /** W67: the same list on disk, so the first turn after a restart has the tools too (`callTool` waits for the start). Only for the Knowl version it came from. */
  const hostFile = path.join(host.home, 'memory-knowl', 'host-tools.json');
  const savedHost = (): HostConfig | undefined => {
    try {
      const v = JSON.parse(fs.readFileSync(hostFile, 'utf8'));
      return v.version && v.version === pkgVersion(entryPath()) && Array.isArray(v.tools) && v.tools.length ? { tools: v.tools, guidance: dataFile('guidance.md').trim() } : undefined;
    } catch { return undefined; }
  };
  const saveHost = (tools: HostConfig['tools']): void => {
    try {
      fs.mkdirSync(path.dirname(hostFile), { recursive: true });
      fs.writeFileSync(`${hostFile}.tmp`, JSON.stringify({ version: pkgVersion(entryPath()), tools }));
      fs.renameSync(`${hostFile}.tmp`, hostFile);
    } catch { /* the next start waits as before */ }
  };
  /** How long a first turn with no last list waits for Knowl (the same bound as the skill index), and what the chat is told if it is still not ready. */
  const HOST_WAIT_MS = 1500;
  const PENDING_NOTE = 'Memory is still starting. Its tools come with your next message.';
  /** A ready client for a call, starting the child when needed. */
  async function ready(scope: MemoryScope, signal?: AbortSignal): Promise<{ s: Slot; c: Client }> {
    const h = await start(scope, signal ?? new AbortController().signal);
    const r = resolve(scope.cwd);
    const s = 'key' in r ? pool.get(r.key) : undefined;
    if (h.state !== 'ready' || !s?.client) throw new Error(h.words ?? 'Memory is not ready.');
    touch(s);
    return { s, c: s.client };
  }
  const ownIds = (s: Slot, rows: QueryRow[]): MemoryItem[] => {
    remember(s.key, rows.filter(isOwn).map((r) => r.id));
    return rows.map((r) => itemOf(r, isOwn(r)));
  };
  const mustBeOwn = (s: Slot, id: string): void => { if (!seenOf(s.key).has(id)) throw new Error(OTHER_STORE); };

  return {
    id: 'memory-knowl',
    label: 'Knowl',
    settings: SETTINGS,
    check(key, value) {
      if (key !== 'program' || value === '') return undefined;
      if (typeof value !== 'string') return 'The program takes a path.';
      if (value.length > 400) return 'The program path is longer than 400 characters.';
      if ([...value].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) || /["%$`]/.test(value)) return 'The program path holds a character that is not allowed.';
      if (!path.isAbsolute(value)) return 'The program path must be a full path.';
      if (!has(value)) return 'There is no file at that path.';
      let name: unknown;
      try { name = JSON.parse(fs.readFileSync(path.join(path.dirname(value), '..', 'package.json'), 'utf8')).name; } catch { /* no package.json beside it */ }
      return name === '@dat999zx/knowl' ? undefined : 'That is not the dist/index.js of an installed Knowl.';
    },
    configure(v, l) {
      limits = l;
      const next = { program: typeof v.program === 'string' ? v.program : '', tools: (v.tools === 'off' ? 'off' : 'all') as Tools, embeddings: v.embeddings === true };
      const moved = next.program !== values.program || next.embeddings !== values.embeddings;
      values = next;
      if (!moved) return;
      entry = undefined;
      for (const s of [...pool.values()]) void halt(s);
      void stopHub();
    },
    start,
    async health(scope) {
      const r = resolve(scope.cwd);
      if ('words' in r) return bare('unsupported', r.words);
      const s = pool.get(r.key);
      // G15: no config yet means a start would create the store; said here, so nothing has to start to find out.
      const creates = has(path.join(r.root, '.knowl', 'config.json')) ? undefined : path.join(r.root, '.knowl');
      return { ...(s ? view(s) : bare('stopped')), store: r.key, ...(creates ? { creates } : {}) };
    },
    toolText(server, name) {
      if (server && server !== 'knowl') return undefined;   // '': any server, only the tool's name is known
      const words = wordsFile();
      return Object.hasOwn(words, name) ? words[name] : described.get(name);
    },
    async stopUnused(openCwds) {
      const keep = new Set(openCwds.map((c) => resolve(c)).flatMap((r) => ('key' in r ? [r.key] : [])));
      await Promise.all([...pool.values()].filter((s) => !keep.has(s.key)).map((s) => halt(s)));
    },
    async stopAll() {
      await Promise.all([...pool.values()].map((s) => halt(s)));
      await stopHub();
    },
    async pack(scope, q, signal) {
      if (q.tokens < 100) return { ...NONE };
      const { c } = await ready(scope, signal);
      const items = (await context(c, Math.min(4000, Math.floor(q.tokens)), signal)).sections.flatMap((s) => s.items);
      const text = items.map((i) => `- [${i.category}] ${i.title}: ${lineOf(i.content)}`).join('\n');
      return { text, tokens: Math.ceil(text.length / 4), titles: items.map((i) => i.title) };
    },
    async recall(scope, q, signal) {
      const { s, c } = await ready(scope, signal);
      const rows = await query(c, { query: q.text.slice(0, 500), limit: Math.min(25, 3 * q.limit) }, signal);
      return ownIds(s, rows.filter(isOwn)).slice(0, q.limit);
    },
    async list(scope, q) {
      const { s, c } = await ready(scope);
      const ask = (status?: string) => query(c, { ...(q.text ? { query: q.text.slice(0, 500) } : {}), ...(q.kind ? { category: q.kind } : {}), ...(q.byReins ? { tags: ['reins'] } : {}), ...(status ? { status } : {}), limit: Math.min(25, q.limit) });
      let rows = await ask();
      const hidden = new Set<string>();
      if (q.hidden) {
        const ids = new Set(rows.map((r) => r.id));
        const more = (await ask('archived')).filter((r) => !ids.has(r.id));
        for (const r of more) hidden.add(r.id);
        rows = [...rows, ...more];
      }
      if (q.kind) rows = rows.filter((r) => r.category === q.kind);   // Knowl asks again without the category when it finds none
      return ownIds(s, rows).map((i) => (hidden.has(i.id) ? { ...i, status: 'archived', hidden: true } : { ...i, status: 'active' }));
    },
    async get(scope, id) {
      const { s, c } = await ready(scope);
      let full;
      try { full = await queryOne(c, id); } catch (e) {
        if (e instanceof ToolError && /^No knowledge item/.test(e.message)) return undefined;
        throw e;
      }
      if (!full) return undefined;
      const runTag = full.tags?.find((t) => t.startsWith('run:'));
      const sessionTag = full.tags?.find((t) => t.startsWith('session:'));
      const agentTag = full.tags?.find((t) => t.startsWith('agent:'));
      const item: MemoryItem & { history?: Array<{ at: string; text: string }> } = {
        ...itemOf(full, seenOf(s.key).has(id)),
        status: full.status,
        hidden: full.status === 'archived', live: full.status === 'active',
        ...(full.updatedAt ? { updated: full.updatedAt } : {}),
        ...(full.source ? { source: full.source } : {}),
        ...(runTag ? { runId: runTag.slice(4) } : {}),
        ...(sessionTag ? { session: sessionTag.slice(8) } : {}),
        ...(agentTag ? { agent: agentTag.slice(6) } : {}),
      };
      if (s.can.includes('history')) item.history = (await timeline(c, id)).entries;
      return item;
    },
    async write(scope, w) {
      const { s, c } = await ready(scope);
      if (w.purpose === 'note') {
        if (!s.kinds.includes(NOTE_KIND)) return { skipped: 'This Knowl has no kind for notes.' };
        const earlier = w.key ? (await query(c, { tags: ['reins', `key:${w.key}`], limit: 1 })).find(isOwn) : undefined;
        const n = await store(c, {
          category: NOTE_KIND, title: w.title, content: w.text,
          tags: ['reins', `session:${w.by.session}`, ...(w.by.agent ? [`agent:${w.by.agent.slice(0, 80)}`] : []), ...(w.key ? [`key:${w.key}`] : [])],
          source: 'reins', provenance: w.inferred ? 'inferred' : 'user_stated', local: true,
          ...(w.paths?.length ? { affectedPaths: w.paths } : {}),
          ...(w.key ? { conflictKey: `reins/${w.key}`, conflictExclusive: true } : {}),
          ...(earlier ? { supersedes: earlier.id } : {}),
        });
        if ('conflict' in n) return { skipped: 'Memory refused this note.' };
        remember(s.key, [n.id]);
        return { id: n.id, kind: NOTE_KIND, ...(n.duplicate ? { duplicate: true as const } : {}), ...(earlier ? { replaced: earlier.id } : {}) };
      }
      if (w.purpose !== 'outcome') return { skipped: 'This memory does not take that kind of note.' };
      if (!s.kinds.includes(OUTCOME_KIND)) return { skipped: 'This Knowl has no kind for run notes.' };
      const name = w.key ?? w.by.workflow;
      const before = (await query(c, { tags: ['reins', w.key ? `key:${w.key}` : `playbook:${name}`], limit: 1 })).find(isOwn);
      const r = await store(c, {
        category: OUTCOME_KIND, title: w.title, content: w.text,
        tags: ['reins', ...(w.by.runId ? [`run:${w.by.runId}`] : []), `session:${w.by.session}`, ...(w.by.agent ? [`agent:${w.by.agent.slice(0, 80)}`] : []), ...(w.by.workflow ? [`playbook:${w.by.workflow}`] : []), ...(w.key ? [`key:${w.key}`] : [])],
        source: 'reins', provenance: w.inferred ? 'inferred' : 'observed',
        conflictKey: `reins/${name}`, conflictExclusive: true, local: true,   // local: a run note holds task and files; in a cloud-connected repo it must not be staged for the team
        ...(w.paths?.length ? { affectedPaths: w.paths } : {}),
        ...(before ? { supersedes: before.id } : {}),
      });
      if ('conflict' in r) return { skipped: 'Another run of this playbook wrote its note first.' };
      remember(s.key, [r.id]);
      return { id: r.id, kind: OUTCOME_KIND, ...(r.duplicate ? { duplicate: true as const } : {}), ...(w.key && before ? { replaced: before.id } : {}) };
    },
    async edit(scope, id, patch) {
      const { s, c } = await ready(scope);
      mustBeOwn(s, id);
      await update(c, { id, ...(patch.title !== undefined ? { title: patch.title } : {}), ...(patch.text !== undefined ? { content: patch.text } : {}), ...(patch.kind !== undefined ? { category: patch.kind } : {}) });
    },
    async hide(scope, id, hidden) {
      const { s, c } = await ready(scope);
      mustBeOwn(s, id);
      await update(c, { id, status: hidden ? 'archived' : 'active' });
    },
    async feedback(scope, id, f) {
      const { s, c } = await ready(scope);
      if (!s.can.includes('feedback')) throw new Error('This Knowl cannot take feedback.');
      mustBeOwn(s, id);
      await sendFeedback(c, id, f.useful);
    },
    get writeTools() {
      try { return modJson().knowl.write; } catch { return []; }
    },
    async settingsLines() {
      const lines: Array<{ text: string; tone?: 'warn' }> = [{ text: usedLine() }];
      // The Knowl calls are independent: run them together, so a cold start stays under the route's time limit.
      const there = await onPath();
      if (there) lines.push({ text: `Knowl on your PATH: ${there} (used by your project's own hooks)` });
      const hold = values.program ? " and turn Memory off in Settings (Reins' own Knowl process holds the same files; it is stopped while Memory is off)" : '';
      lines.push({ text: `To update your own Knowl: close the apps that use it${hold}, then run \`npm i -g @dat999zx/knowl\`. Reins accepts ${modJson().knowl.range}.` });
      lines.push({ text: 'Knowl is open source under Apache-2.0.' });
      return lines;
    },
    async hostConfig(h, scope, o): Promise<HostConfig | undefined> {
      if (h === 'reins') {
        // An engine with no MCP client gets the agent tools through Reins' own client (no second process); `callTool` runs them.
        if ((o?.tools ?? values.tools) === 'off') return undefined;
        // A turn does not wait long on a starting Knowl: with a last list for this folder it gets that and the start goes on in the background; with none it waits up to 1.5 s, then says so.
        const r = resolve(scope.cwd);
        const key = 'key' in r ? r.key : undefined;
        let slot = key ? pool.get(key) : undefined;
        if (slot?.state !== 'ready' || !slot.client) {
          const last = key ? lastHost.get(key) ?? savedHost() : undefined;
          const stop = new AbortController();
          const timer = setTimeout(() => stop.abort(), last ? 0 : HOST_WAIT_MS);
          await start(scope, stop.signal).catch(() => undefined);
          clearTimeout(timer);
          slot = key ? pool.get(key) : undefined;
          // A slot that failed says why; only one still on its way is "still starting".
          if (slot?.state !== 'ready' || !slot.client) return last ?? (key ? { pending: (slot?.state === 'error' || slot?.state === 'unsupported' ? slot.words : undefined) ?? PENDING_NOTE } : undefined);
        }
        touch(slot);
        let words: Record<string, AgentWords | undefined> = {};
        try { words = JSON.parse(dataFile('agent-words.json')) as typeof words; } catch { /* no words: the agent gets Knowl's own */ }
        const tools = modJson().knowl.agent.flatMap((n) => slot.client!.tools.filter((t) => t.name === n).map((t) => forAgent(t, words[n])));
        const cfg = { tools, guidance: dataFile('guidance.md').trim() };
        if (!lastHost.has(key!)) saveHost(tools);
        lastHost.set(key!, cfg);
        return cfg;
      }
      return undefined;
    },
    storedId: (answer: string) => STORED.exec(answer)?.[1],
    async callTool(scope, name, input, signal) {
      if (values.tools === 'off') return 'The Knowl tools are off in Settings.';
      if (!modJson().knowl.agent.includes(name)) return `${name} is not a tool of this chat.`;
      if (!input || typeof input !== 'object' || Array.isArray(input)) return 'The input must be an object.';
      // W58: a call that fails because Knowl is down throws, marked `down`. `callText` answers a death as text, so the slot is looked at after it too.
      // A folder with no git repository has no slot and keeps its text.
      let slot: Slot | undefined;
      const down = () => { if (slot?.state === 'error') throw Object.assign(new Error(slot.words ?? 'Memory stopped.'), { down: true }); };
      let answer: string;
      try {
        const { s, c } = await ready(scope, signal);
        slot = s;
        answer = await callText(c, name, asAgent(input as Record<string, unknown>), signal);
      } catch (e) {
        if (signal.aborted) throw e;
        const r = resolve(scope.cwd);
        slot ??= 'key' in r ? pool.get(r.key) : undefined;
        down();
        return said(e);
      }
      down();
      return answer;
    },
    actions: () => ACTIONS,
    async act(id, scope) {
      if (id === 'license') {
        const file = path.join(path.dirname(entryPath()), '..', 'LICENSE');
        let fd: number | undefined;
        try {
          fd = fs.openSync(file, 'r');
          const buf = Buffer.alloc(LICENSE_MAX + 1);
          let n = 0;
          for (let got = 1; got > 0 && n < buf.length; n += got) got = fs.readSync(fd, buf, n, buf.length - n, null);
          const cut = n > LICENSE_MAX;
          const lines = buf.subarray(0, Math.min(n, LICENSE_MAX)).toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/);
          return { words: 'The license of the Knowl Reins uses.', lines: cut ? [...lines, '(cut at 64 KB)'] : lines };
        } catch {
          return { words: 'This Knowl has no license file to show.' };
        } finally {
          if (fd !== undefined) fs.closeSync(fd);
        }
      }
      if (id === 'bundled') return { words: 'Reins now uses the Knowl that comes with it.', settings: { program: '' } };
      if (id === 'find') {
        const r = await shell('npm root -g', host.helperEnv(), host.home);
        const e = r.ok ? path.join(r.out.split('\n')[0]!.trim(), '@dat999zx', 'knowl', 'dist', 'index.js') : '';
        return e && has(e) ? { words: 'Found your installed Knowl. Paste this path into the Program box and save.', lines: [e] } : { words: 'No installed Knowl was found.' };
      }
      if (id === 'check' || id === 'backup') {
        const root = scope ? rootOf(scope) : undefined;
        if (!root) return { words: scope ? NEED_GIT : NO_PROJECT };
        if (id === 'check') {
          const r = await cli(['doctor'], root);
          const lines = r.out.split(/\r?\n/).map((l) => l.trim().slice(0, 300)).filter(Boolean).slice(0, 60);
          return { words: r.code === 0 ? 'All good.' : 'Knowl found problems in this project.', ...(lines.length ? { lines } : {}) };
        }
        // Two projects can share a folder name: a name that is taken gets a number, so no backup is written over.
        const stem = path.join(host.home, 'memory-backups', `${path.basename(root)}-${new Date().toISOString().slice(0, 10)}`);
        let file = `${stem}.jsonl`;
        for (let n = 2; has(file) || backups.has(file); n++) file = `${stem}-${n}.jsonl`;
        backups.add(file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const r = await cli(['export', file], root);
        return { words: r.code === 0 && has(file) ? `Backed up to ${file}.` : `The backup did not work: ${lineOf(r.out) || 'Knowl made no file.'}` };
      }
      if (id !== 'restart') return { words: 'Memory does not know that action.' };
      found.clear();
      if (!scope) {
        await Promise.all([...pool.values()].map((s) => halt(s)));
        await stopHub();
        return { words: 'Memory will start again on the next turn.' };
      }
      const r = resolve(scope.cwd);
      const old = 'key' in r ? pool.get(r.key) : undefined;
      if (old) await halt(old);
      const h = await start(scope, new AbortController().signal);
      return { words: h.state === 'ready' ? 'Memory restarted.' : (h.words ?? 'Memory could not restart.') };
    },
    async doctor() {
      const lines = [usedLine()];
      const ran = await cli(['--version'], host.home);
      if (ran.code !== 0) lines.push(`Knowl used by Reins did not run: ${lineOf(ran.out) || 'no answer'}`);
      const there = await onPath();
      lines.push(there ? `knowl on your PATH: ${there}` : 'knowl is not on your PATH');
      return lines;
    },
  };
}

export default function activate(api: Pick<ModApi, 'registerMemory'>): void {
  api.registerMemory((host) => knowlBackend(host));
}
