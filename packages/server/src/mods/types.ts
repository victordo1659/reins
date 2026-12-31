import type { Accepts, AgentToolSpec, CardType, CondType, Decision, EngineEvent, Media, NodeType, ToolRequest, checkMode, checkSkills, driftFound, globMatcher, isValidGlob, parseCond, policyOf, printCond, reinsStatus, relPath, turnInstr } from '@reins/core';
import type { Readable } from 'node:stream';
import type { Hook } from '../hooks.js';
import type { ModelRequest, Usage, WireEvent } from '../loop/types.js';
import type { Command, Item } from '../palette.js';
import type { KeyStatus } from '../secrets.js';
import type { LogRow } from '../store.js';
import type { UsageCall } from '../usage-types.js';
import type { Registry } from './registry.js';

export type ModSource = 'bundled' | 'user';

/** One thing wrong with one mod, in plain words (spec 5.5). It starts with the mod's id in backticks. */
export type Problem = string;

/**
 * Spec 7.8: the only function that attaches a key. `purpose` is the optional 4th argument: `'models'` (a model list or the probe) may skip
 * the consent question for a keyless provider; the default `'chat'` always asks. A wire passes `'models'` only from `listModels`.
 */
export type SendWithKey = (mod: ProviderManifest, url: string, init: RequestInit, purpose?: 'models' | 'chat') => Promise<Response>;

/** What a protocol is given to make an engine or probe one. Later tasks add `fetch` and `settings`. */
export interface EngineHost {
  model?: string;
  effort?: string;
  onApprove(r: ToolRequest): Promise<Decision>;
  onLive(e: EngineEvent): void;
  /** W55: one model call the engine counted, told right after it, before the turn ends. A throw is ignored. None: nothing is told. */
  onCall?: (c: UsageCall) => void;
  /**
   * W66: the reply's text while the model writes it, in pieces, already redacted (`redactStream`). No text: what was shown is over (its whole text came
   * through `onLive`, or the call failed). Never saved. None: nothing is told.
   */
  onText?: (piece?: string) => void;
  /** The injected env (cli.ts `io.env`), never `process.env` directly (spec S2). */
  env: NodeJS.ProcessEnv;
  /**
   * The env a shell command gets, worked out on EVERY call: `env` without the key names of the providers installed now, every REINS_* var,
   * and every var whose value holds a known secret. None: the loop's shell tool refuses to run.
   */
  shellEnv?: () => NodeJS.ProcessEnv;
  /** The Reins home (`<REINS_HOME>/.reins`). */
  home: string;
  /** The only way a key leaves Reins (spec 7.8). Optional on the type because the CLI protocol never sends; a wire throws a clear error without it. */
  send?: SendWithKey;
  /**
   * The host's sanitizer (the Redactor): a wire runs the whole message of every error it builds through it. With `max` the redacted text is
   * then cut to that length without leaving the start of a known secret (`redactCut`). Without one a wire leaves provider text out of its errors.
   */
  redact?: (text: string, max?: number) => string;
  /**
   * The same redaction of a WHOLE text, without the trim of an ending that could be the start of a key (`redact` always trims it, even when
   * nothing is cut). For a message that is complete: the loop's text, thinking, tool inputs and tool results. None: `redact` is used.
   */
  redactAll?: (text: string) => string;
  /** Whether a text holds a known secret value (raw or JSON-escaped). The shell env drops every variable whose value does. */
  holdsSecret?: (text: string) => boolean;
  /**
   * A new redactor for one stream that arrives in pieces (a `StreamRedactor`): `push` gives the text that is safe to show now (an ending that
   * could be the start of a key is held back), `end` gives what is left. For command output. None: the shell tool refuses to run.
   */
  redactStream?: () => { push(text: string): string; end(): string };
  /** The API agent loop's settings, read on every turn (a getter works). None: the defaults. */
  settings?: { maxCallsPerTurn: number; clearResultsAt?: number; shellWriteGuard?: boolean; windowsShell?: 'powershell' | 'bash'; silenceShowSecs?: number; silenceStopSecs?: number };
  /** W49 T9: gets the rows of a silence or a death of this chat's calls (`watch` rows). None: nothing is said. */
  watch?: (w: import('@reins/core').WatchRow) => void;
  /** Whether the provider's key is set, missing, or not needed. Never the key. None: the loop does not check before a request. */
  key?(p: ProviderManifest): KeyStatus;
  /** The wire calls this for every chunk it receives (`parseSse`'s third argument): the loop's stall timer. The loop sets it per call. */
  heartbeat?: () => void;
  /** Called when a tool the agent asked for is about to be tried, with its raw input (CLI: when the PreToolUse guard allows; loop: after the approval). Asked and located; the tool may still be refused or fail, confirm with its tool_result. Never throws into the engine. None: nothing is called. */
  beforeTool?: (tool: string, input: unknown, id?: string) => void;
  /** What the memory backend adds for this session (the tools the loop offers, 7.2). None: nothing. */
  hostConfig?: (host: string) => Promise<HostConfig | undefined>;
  /**
   * W24 hooks. Asked for each call that passed `prepare`, before the card; a reason blocks the call (the agent reads it as the result); `{ ask }` puts the call to a person (a card no auto-approve answers).
   * None: no hook, no cost. Never throws into the engine; `signal` ends the wait on Stop.
   */
  preTool?: (tool: string, input: unknown, id: string | undefined, signal: AbortSignal) => Promise<string | { ask: string } | undefined>;
  /** W24 hooks. Asked after a call's result, before it is settled; a reason is added to the result. */
  postTool?: (tool: string, input: unknown, output: string, signal: AbortSignal) => Promise<string | undefined>;
  /** Says one thing to the user in the chat (a login refreshed but not saved). None: nothing is said. */
  note?: (text: string) => void;
  /** This chat's background items (the registry bound to its id). Set for a chat's main engine only, never a subagent's. None: no registry. */
  background?: BgChat;
}

/** One call to a model API (spec 3.2). The wire turns the neutral request into its protocol and the stream back into events. */
export interface Wire {
  call(req: ModelRequest, p: ProviderManifest, h: EngineHost, signal: AbortSignal): AsyncIterable<WireEvent>;
  /** Sends the same request again for no reply, so the provider keeps its cached prompt a while longer. Used only for a provider with `keepWarm`. Throws on any failure. */
  warm?(req: ModelRequest, p: ProviderManifest, h: EngineHost, signal: AbortSignal): Promise<Usage>;
  /**
   * THE model-list request of this wire: the manifest to send as (the wire's own key-header default included), the address (its fixed query
   * included) and the headers. `listModels`, Test connection and the sender's keyless exemption all read it, so none of them can drift.
   */
  listRequest?(p: ProviderManifest): { manifest: ProviderManifest; url: string; headers: Record<string, string> };
  /** Ids sorted; undefined on any failure (never throws). */
  listModels?(p: ProviderManifest, h: EngineHost, signal: AbortSignal): Promise<string[] | undefined>;
}

/** What a protocol mod hands over: a wire. Reins owns the history and runs the agent loop; the wire makes one model call. */
export interface Protocol {
  id: string;
  wire: Wire;
  /** Plain words for this protocol's own tools, by tool name: a sentence with {field} holes filled from the input (G12). */
  toolWords?: Record<string, string>;
}

/** What a runner mod registers. `failed` returns [] for "cannot tell", which keeps the whole-check retry. */
export interface Runner {
  failed(output: string): string[];
  one(file: string): string;
  jobs(files: string[]): Array<{ file: string; weight?: number; group?: string }>;
  /** The failing tests of one file. None: `expectFail` entries by test never match. */
  tests?(output: string, file: string): string[];
  /** Group caps this runner proposes. The owner's `jobs.groups` wins. */
  suggests?: Record<string, number>;
}

/** What a memory backend may use of the machine. Nothing else: the mod imports nothing outside its folder. */
export interface MemoryHost {
  /** The scrubbed env for helper processes (no provider keys, no REINS_*), worked out on each call. */
  helperEnv(): NodeJS.ProcessEnv;
  /** The Reins home (`<REINS_HOME>/.reins`). */
  home: string;
  /** The folder of the chats without a project. No git there, and it has a store of its own all the same. */
  plainFolder?: string;
  killTree(pid: number | undefined, env?: NodeJS.ProcessEnv): void;
  /** Runs a Node script with this process's runtime (`proc.ts` `spawnNode`). */
  spawnNode(args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }): import('node:child_process').ChildProcessWithoutNullStreams;
}
export type MemoryFactory = (host: MemoryHost) => MemoryBackend;
/** The session folder, real path. The backend resolves its own store from it. */
export interface MemoryScope { cwd: string }
export interface MemoryItem {
  id: string;
  /** The backend's word for the kind. Served, never listed in app code. */
  kind: string;
  title: string;
  text: string;
  cut?: true;
  /** In this project's own store: may be recalled, edited, hidden. */
  own: boolean;
  /** The backend's name of the store when not `own`. */
  store?: string;
  byReins?: boolean;
  /** Present on `get` only. */
  status?: string; updated?: string; source?: string; agent?: string; runId?: string; session?: string;
  paths?: string[];
  /** The backend's word for "recall leaves this out because the user hid it". */
  hidden?: boolean;
  /** True only for the status `hide(false)` writes. The tidy pass proposes nothing else. */
  live?: boolean;
}
export type MemoryPurpose = 'outcome' | 'note';
export interface MemoryWrite {
  /** The backend picks the kind and the provenance for a purpose. Reins sends `note` only when `can` has 'note'. */
  purpose: MemoryPurpose;
  title: string; text: string; paths?: string[];
  inferred: boolean;
  by: { session: string; agent?: string; runId?: string; workflow?: string };
  /** W6: one live note per key in a store: a write with a key supersedes the backend's own earlier note of that key. 1 to 60 of [a-z0-9-]. */
  key?: string;
}
export type MemoryCan = 'pack' | 'recall' | 'write' | 'edit' | 'hide' | 'feedback' | 'history' | 'note';
export interface MemoryHealth {
  state: 'starting' | 'ready' | 'error' | 'unsupported' | 'stopped';
  /** One line for the user when not ready. */
  words?: string;
  /** Said once: the start that created the store says where. */
  notice?: string;
  version?: string;
  can: MemoryCan[];
  /** Served words: the kinds an edit may pick, and the status words the page shows. */
  kinds: string[];
  statuses: string[];
  /** An opaque key of the store this folder resolves to, served on every answer whatever the state; two folders of one project give the same key. */
  store?: string;
  /** The folder the next start would create for this project; served by `health` without starting anything. Absent: it exists, or none is made. */
  creates?: string;
}
export interface MemorySetting {
  key: string; label: string;
  type: 'boolean' | 'choice' | 'path';
  choices?: Array<{ value: string; label: string }>;
  default: boolean | string;
  words?: string;
  /** Shown only when this other backend setting is set (non-empty, true). */
  shownWith?: string;
}
export interface MemoryAction { id: string; label: string; confirm?: string }
export interface MemoryLimits { maxProjects: number; idleMinutes: number }
/**
 * A login file another app keeps, as a key source (bundled mods only): the file, the env var that moves its folder, the key under which
 * `accessToken`, `refreshToken` and `expiresAt` live, and where an expired token is refreshed.
 */
export interface LoginSpec {
  path: string;
  dirEnv?: string;
  at: string;
  refresh: { url: string; clientId: string };
  /** A login made in Reins (the path is then relative, kept in the Reins folder): where the person is sent, where the page shows the code, what is asked for. */
  authorize?: { url: string; redirect: string; scope: string; query?: Record<string, string>; form?: boolean };
  /** The names of the three fields in the file, when they are not `accessToken`, `refreshToken`, `expiresAt`. With no `expires`, the expiry is the access token's JWT `exp`. */
  names?: { access: string; refresh: string; expires?: string };
}
export interface HostConfig {
  /** Tools the host answers itself through `onAgentTool` (an engine that has no MCP client). */
  tools?: Array<{ name: string; description: string; schema: Record<string, unknown> }>;
  /** Words for the agent's instructions about the tools this config gives. */
  guidance?: string;
  /** Set when the tools are not ready yet and the chat has none to use: the words for a note in the chat (the tools come with the next message). */
  pending?: string;
}
export interface MemoryBackend {
  id: string;
  label: string;
  settings: MemorySetting[];
  /** Words for a refused value, else undefined. */
  check(key: string, value: unknown): string | undefined;
  configure(values: Record<string, unknown>, limits: MemoryLimits): void;
  /** Starts (or reuses) the child of the scope's store and answers the handshake. Never throws. */
  start(scope: MemoryScope, signal: AbortSignal): Promise<MemoryHealth>;
  /** Health without starting anything. */
  health(scope: MemoryScope): Promise<MemoryHealth>;
  stopUnused(openCwds: string[]): Promise<void>;
  stopAll(): Promise<void>;
  pack(scope: MemoryScope, q: { tokens: number }, signal: AbortSignal): Promise<{ text: string; tokens: number; titles: string[] }>;
  recall(scope: MemoryScope, q: { text: string; limit: number }, signal: AbortSignal): Promise<MemoryItem[]>;
  list(scope: MemoryScope, q: { text?: string; kind?: string; hidden?: boolean; byReins?: boolean; limit: number }): Promise<MemoryItem[]>;
  get(scope: MemoryScope, id: string): Promise<(MemoryItem & { history?: Array<{ at: string; text: string }> }) | undefined>;
  write(scope: MemoryScope, w: MemoryWrite): Promise<{ id: string; kind: string; duplicate?: true; replaced?: string } | { skipped: string }>;
  edit(scope: MemoryScope, id: string, patch: { title?: string; text?: string; kind?: string }): Promise<void>;
  hide(scope: MemoryScope, id: string, hidden: boolean): Promise<void>;
  feedback?(scope: MemoryScope, id: string, f: { useful: boolean }): Promise<void>;
  writeTools: string[];
  settingsLines(scope?: MemoryScope): Promise<Array<{ text: string; tone?: 'warn' }>>;
  actions(): MemoryAction[];
  /** `settings`: backend settings the action sets (the service checks and stores them; the page never sees them). */
  act(id: string, scope?: MemoryScope): Promise<{ words: string; lines?: string[]; settings?: Record<string, boolean | string> }>;
  doctor(): Promise<string[]>;
  /** `tools` overrides the backend's own tools setting for this call (a subagent asks for `off`). */
  hostConfig?(host: string, scope: MemoryScope, o?: { tools?: 'core' | 'all' | 'off' }): Promise<HostConfig | undefined>;
  /** Runs one of the tools `hostConfig` listed for an engine with no MCP client, on the store of `scope`. The answer is text (an error too). */
  callTool?(scope: MemoryScope, name: string, input: unknown, signal: AbortSignal): Promise<string>;
  /** The id of the item a `callTool` answer says was saved, if it says so (the change log names it). */
  storedId?(answer: string): string | undefined;
  /** One line for the tool `name` (a bare name, no prefix) of the MCP server `server`. Answers only for a server name this backend's own `hostConfig` registers. */
  toolText?(server: string, name: string): string | undefined;
}
/** What a tool mod's `run` is given: the chat it runs in, and the few things it may use of Reins. */
export interface ToolRunCtx {
  cwd: string;
  sessionId: string;
  /** The chat's provider id (its engine). */
  provider: string;
  /** This chat runs under its own fence (`reins ask --yes`): its tools skip the card, so a tool that makes lasting work must refuse. */
  fenced?: boolean;
  /** The Reins home (`<REINS_HOME>/.reins`). */
  home: string;
  /** Ends on Stop. */
  signal: AbortSignal;
  redact(s: string): string;
  /** Whether a text holds a saved key. */
  has(s: string): boolean;
  /** Keeps bytes as a file the chat can carry (a result's media). */
  putMedia(buf: Buffer, name: string): Promise<Media>;
  /** Whether this chat's model takes a file of this mime in a tool result. */
  accepts(mime: string): boolean;
  /** One setting's value now, or its default. */
  setting(key: string): unknown;
  /** The enabled mods of one data kind (`search`), as the loader checked and kept them. */
  loaded(kind: string): LoadedMod[];
  /** The chat's engine spill folder (`<home>/conversations/<engine session>.out`): Read and Grep open it, the daily sweep clears it. */
  outDir: string;
  /**
   * One question to a cheap model, on a quiet one-off engine of the chat's provider (no rows, no cards). `native: 'search'` adds the provider's own search tool;
   * `raw` is then its result blocks. Its cost counts in the chat's spend. Throws the words of a spent chat cap.
   */
  ask(o: { prompt: string; model?: string; native?: 'search' | 'image'; media?: Media[] }): Promise<{ text: string; costUsd?: number; model: string; raw?: unknown }>;
  /** Adds a paid call's cost to the open turn's spend. `undefined` marks the cost as not known. */
  charge(usd: number | undefined): void;
  /** Throws the words of a spent chat cap, before a paid call. */
  capCheck(): void;
  /** The store file of a media id, or undefined when there is none. */
  mediaPath(sha: string): string | undefined;
  /** This chat's background items (J1's registry). None where the host has no registry. */
  background?: BgChat;
  /** Stops the chat's running turn, as its Stop button does. */
  stopChat(): void;
  /** W66: makes this chat an item to resume later. The turn goes on until the agent ends it. None where the host cannot park. */
  parkChat?(): void;
  /** The seq of the newest user message of this chat that Reins did not write itself (`by: 'reins'`); 0 when none. */
  lastUserSeq(): number;
  /** Runs `fn` when the chat closes or the server stops (free tabs, holds, processes). */
  onClose(fn: () => void): void;
  /** Takes `name` (`computer`) for this chat, shown by the chip and the tray; `stop` ends the work. Another chat holding it refuses with words. Answers the release. */
  hold(name: string, words: string, stop: () => void): () => void;
  /** The key-free env a shell gets (`EngineHost.shellEnv`): the browser and the computer helper start with it. */
  env(): NodeJS.ProcessEnv;
}
/** One chat's view of the background registry (J1 implements it): items are started, listed and stopped by that chat's id. */
export interface BgChat {
  start(o: { kind: 'shell' | 'helpers'; name: string; command?: string; cwd: string; outDir: string; held?: unknown }): { id: string; log: string };
  list(): Array<{ id: string; kind: string; name: string; state: 'running' | 'ended'; startedAt: number; endedAt?: number; exit?: number; why?: string; lastLine: string; log: string }>;
  stop(id: string, by: 'agent' | 'person' | 'close'): boolean;
  /** Sets the last line of a running item that has no output of its own (a helpers set). */
  note(id: string, line: string): void;
}
/** One agent tool a mod brings (`api.registerTool`). Loadable by `reins_find`; in the tool list only when pinned. */
export interface ToolDef {
  spec: AgentToolSpec;
  /** Words that bring the tool up when a message holds one. */
  triggers?: string[];
  run(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string | { text: string; media: Media[]; show?: true }>;
  /** True: the chat shows this tool's media right after the tool bead, not inside its closed body. */
  show?: true;
  /** What the card shows with the call (a screenshot): called when a card is about to be asked. A throw or over 5 s is skipped. */
  preview?(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<{ text?: string; media?: Media[] } | undefined>;
  /** One card per key for the rest of the chat: a yes for `<tool>:<key>` is kept. None: every call asks (unless `spec.readOnly`). */
  askKey?(input: Record<string, unknown>, chat?: { sessionId: string }): string | undefined;
  /** True: this call needs no card (a list). */
  quiet?(input: Record<string, unknown>): boolean;
}
/** A registered tool as the registry holds it: the def, frozen, and the id of the mod that brought it. */
export type RegisteredTool = Readonly<ToolDef> & { readonly mod: string };

/** What a delivery is told about a run (spec D5). `target` is the part after the colon of a `deliver` entry, as written. */
export interface DeliveryJob { id: string; name: string; schedule: string; cwd: string }
export interface DeliveryRun { status: string; text: string; costUsd?: number; sessionId?: string; at: number; endedAt?: number; why?: string; count?: number }
/** A code delivery mod's function (`api.registerDelivery`); its `via` is the mod's own id. A throw or an ended `signal` costs only this delivery. */
export type DeliveryFn = (job: DeliveryJob, run: DeliveryRun, target: string | undefined, signal: AbortSignal) => Promise<void> | void;

/** What the server gives a scheduler: a chat it can start, read, stop and write a note in, and the clock. */
export interface SchedulerHost {
  /** Starts a chat for a job; answers its session id, or the words why not. */
  startChat(job: Record<string, unknown>): Promise<{ sessionId: string } | { error: string }>;
  /** Runs a job's script to its end (`signal` ends its whole tree): what it printed, or why it failed. None: script jobs fail with words. */
  runScript?(s: { file: string; cwd: string; ms: number; signal: AbortSignal }): Promise<{ ok: boolean; text: string; why?: string }>;
  /** The chat's state now: undefined when it is gone. `question` is the open question's kind and first line. */
  /** Is the chat still there? Cheap: reads no log. */
  hasChat?(id: string): boolean;
  chatState(id: string): { status: 'running' | 'idle' | 'waiting'; question?: { kind: string; line: string }; text?: string; costUsd?: number; failed?: boolean; cut?: boolean } | undefined;
  stop(id: string): void;
  /** A run ended: the chat's own approval rule (the job's `autoApprove`) ends with it. */
  release?(id: string): void;
  /** A red row in a chat: something it started failed. */
  watch?(id: string, text: string): void;
  note(id: string, text: string): void;
  /** The Reins home (`<REINS_HOME>/.reins`). */
  dir: string;
  now(): number;
  /** Calls `fn` every `ms` (unref'd); returns what stops it. A test injects its own. */
  every(ms: number, fn: () => void): () => void;
  setting(key: string): unknown;
  /** The loaded mods, for code deliveries. */
  mods?: Mods;
  /** The chat log's redactor. */
  redact?(s: string): string;
  /** The saved-key test (for the save checks of `/api/cron`). */
  has?(s: string): boolean;
  /** Words when the provider, model or effort is unknown, or when `needPrice` and the model has no price. */
  checkModel?(job: { provider?: string; model?: string; effort?: string }, needPrice: boolean): string | undefined;
}
/** What a scheduler factory returns: its tools join the registry like a tool mod's. `api` is what the server routes `/api/cron` to. */
export interface Scheduler {
  tools?: ToolDef[];
  start(): void;
  stop(): void;
  api?: unknown;
}
export type SchedulerFactory = (host: SchedulerHost) => Scheduler;

/** One request to a mod route. */
export interface RouteReq {
  method: string;
  /** After /api/<name>/; '' for none. */
  sub: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}
export interface RouteReply { status: number; body: unknown }
/** One line of a chat that says the searched words. */
export interface TextHit { sessionId: string; seq: number; ts: number; who: 'you' | 'ai'; text: string }
/** What the server gives a route mod. */
export interface RouteHost {
  /** The Reins home. */
  dir: string;
  chat(id: string): { cwd: string; title: string } | undefined;
  /** Newest first, redacted. */
  findText(q: string, limit: number): TextHit[];
  redact(s: string): string;
  /** Whether the text holds a saved key. */
  has(s: string): boolean;
  /** The name of the shell tool a new chat gets now (`PowerShell` or `Bash`). None: the system's own. */
  shellTool?(): string;
}
export type RouteFactory = (host: RouteHost) => (r: RouteReq) => Promise<RouteReply> | RouteReply;
/** What the server keeps for a route: the factory and the mod that holds it. */
export interface RegisteredRoute { mod: string; factory: RouteFactory }
/** W47: what a tool mod hands `registerHook`: the event (a rule can stop a tool call or add words at the start of a chat, nothing else), and the check's factory. */
export type HookEventOfMod = 'PreToolUse' | 'SessionStart' | 'UserPromptSubmit';
export type HookFactory = (host: RouteHost) => NonNullable<Hook['check']>;
/** What the server keeps for an in-process hook: its mod's name and order (the hook list is in mod `order`), the event and the factory. */
export interface RegisteredHook { mod: string; label: string; order: number; event: HookEventOfMod; factory: HookFactory }

export type ChannelStatus = 'idle' | 'running' | 'waiting' | 'closed';
/** One chat as a channel mod sees it. */
export interface ChannelChat {
  id: string; cwd: string; title: string; status: ChannelStatus; updatedAt: number;
  provider: string; model: string; modelLabel?: string; effort?: string; effortLabel?: string;
  /** The current goal ('' none), from the newest `goal` row. */
  goal: string;
  /** spentOf(rows): dollars and whether some spend is unknown. */
  spentUsd: number; spentUnknown: boolean;
  /** A parallel run's own task session, which the app lists under its run and not as a chat. */
  task?: true;
}
export interface ChannelProject { cwd: string; name: string; chats: number; last: number }
/** ok with the seqs of the rows this call caused in the chat (user `message` without `by`, `card_queued`, `answer`), or the route's status and words. */
export type ChannelAck = { ok: true; seqs: number[] } | { ok: false; status: number; error: string };
/** What the server gives a channel mod: the chats as the app has them, through the app's own actions (W39 D1). */
export interface ChannelHost {
  /** The Reins home (`<REINS_HOME>/.reins`). */
  dir: string;
  now(): number;
  /** A key of this mod from the key store (`<mod id>:<name>`), never an env var. */
  key(name: string): string | undefined;
  redact(s: string): string;
  /** The global auto-approve setting (W32). */
  autoApprove(): boolean;
  setting(key: string): unknown;
  /** Newest first. */
  chats(): ChannelChat[];
  /** undefined: the chat is gone. */
  chat(id: string): ChannelChat | undefined;
  /** The chat's logged rows after seq `after`, redacted: what `onRow` gave or would have given. A gone chat has none. */
  rows(id: string, after?: number): LogRow[];
  /** The distinct folders of the known chats, newest first. */
  projects(): ChannelProject[];
  /** A new chat in `cwd`, which must be one of projects(). No auto-approve, no pin. */
  open(cwd: string, title: string): { id: string } | { error: string };
  /** The app's session action, as POST /api/sessions/:id/:action runs it. A spending limit and the answer to a USD card or a bound gate are refused: those are the app's. */
  act(id: string, action: string, body: Record<string, unknown>): Promise<ChannelAck>;
  /** The command mods' commands, in order. */
  commands(): Command[];
  /** The folder's palette items, no tags. */
  items(cwd: string): Item[];
  /** At most 25 for an arg of a chat: 'model', 'effort', and the arg of the `playbook: true` command (the folder's playbooks, value = path); else []. */
  suggest(id: string, arg: string, typed: string): Array<{ label: string; value: string }>;
  /** The open questions of a chat, as the data of their logged `question` rows (with `human`, `detail`). */
  questions(id: string): Array<Record<string, unknown>>;
  putMedia(bytes: Readable, name: string): Promise<{ sha: string; name: string; size: number; mime: string } | { error: string }>;
  readMedia(sha: string): Promise<Buffer>;
  /** A picture, video or sound in the chat's folder, by the path a reply names; stored, so `readMedia` has its bytes. */
  fileMedia(id: string, file: string): Promise<{ sha: string; name: string; size: number; mime: string } | { error: string }>;
  /** A redacted note in a chat. */
  note(id: string, text: string): void;
  /** Calls `fn` with each row of every chat; a throw is dropped. Returns the remover. */
  onRow(fn: (row: LogRow) => void): () => void;
}
/** How a running channel is, in words for its row on the Mods page. */
export interface ChannelState { text: string; tone: 'ok' | 'warn' }
/** What a channel factory returns. `stop` is waited for at most 2 s; `changed` runs after a mod reload; `status` is asked each time the mods are listed (none: nothing to say). */
export interface Channel {
  start(): void;
  stop(): Promise<void>;
  changed?(): void;
  status?(): ChannelState | undefined;
}
export type ChannelFactory = (host: ChannelHost) => Channel;

/**
 * What a code mod's default export (`activate(api)`) is given. It is built for one mod and limited to that mod's `provides`; every function
 * member throws once `activate` has settled. `core` is the curated helpers a block's own code needs later, so it stays callable.
 */
export interface ModApi {
  env: NodeJS.ProcessEnv;
  /** The Reins folder (`~/.reins`), for what a mod keeps between starts (a download). */
  home: string;
  registerProtocol(p: Protocol): () => void;
  /** Block mods: adds a kind of step to core. Its view is the manifest's `view`, read before the code ran. */
  registerBlock(node: NodeType): () => void;
  /** Condition mods: adds a condition atom to core. */
  registerCondition(c: CondType): () => void;
  /** Card mods: adds a card kind to core. */
  registerCard(c: CardType): () => void;
  /** Runner mods: how a failed check is read and its files run alone. Kept under the mod's id. */
  registerRunner(r: Runner): () => void;
  /** Memory mods: the backend factory. Kept under the mod's id. */
  registerMemory(f: MemoryFactory): () => void;
  /** Tool, scheduler and channel mods: one agent tool, named in `provides.tools`. Kept under its name. */
  registerTool(t: ToolDef): () => void;
  /** Tool mods: answers /api/<name>/... for a name in `provides.routes`. Core's own paths win; the token, Host and Origin checks run first. */
  registerRoute(name: string, f: RouteFactory): () => void;
  /** Tool mods: code that checks tool calls before they run (`PreToolUse`) or adds words at the start of a chat (`SessionStart`); the event is in `provides.hooks`. Never another event. */
  registerHook(h: { event: HookEventOfMod; check: HookFactory }): () => void;
  /** Delivery mods with code, and channel mods: where a finished scheduled run goes. Kept under the mod's id, which is its `via`. */
  registerDelivery(f: DeliveryFn): () => void;
  /** Scheduler mods: the factory the server calls once. Kept under the mod's id. */
  registerScheduler(f: SchedulerFactory): () => void;
  /** Channel mods: the factory the server calls once. Kept under the mod's id. */
  registerChannel(f: ChannelFactory): () => void;
  /** Exactly these three, frozen. It grows only by a reviewed edit; never `register`, `NODES`, `CONDS`, `CARDS` or `opOf`. */
  core: { checkMode: typeof checkMode; checkSkills: typeof checkSkills; driftFound: typeof driftFound; globMatcher: typeof globMatcher; isValidGlob: typeof isValidGlob; parseCond: typeof parseCond; policyOf: typeof policyOf; printCond: typeof printCond; reinsStatus: typeof reinsStatus; relPath: typeof relPath; turnInstr: typeof turnInstr };
}

/** What a mod says it brings. The api refuses anything not listed here. Each list is names. */
export interface Provides {
  /** Step mods: the kinds of step. (Was `kinds`; an old file is upgraded on load.) */
  steps?: string[];
  /** Block mods: the instruction names the kinds compile to. */
  ops?: string[];
  /** Block mods: the attributes a kind's body accepts, and the keys its heading owns. */
  attrs?: string[];
  /** Block mods: the run events its `count` and `print` tables and its ops name. */
  events?: string[];
  /** Condition mods: the condition atoms. */
  conditions?: string[];
  /** Card mods: the card kinds. */
  cards?: string[];
  /** Tool mods: the agent tool names. */
  tools?: string[];
  /** Tool mods: the first part of the /api paths the mod answers (`search` for /api/search/...). Never a path core has. */
  routes?: string[];
  /** Tool mods: the events its code hooks (`PreToolUse`, `SessionStart` only). */
  hooks?: string[];
}

/** What a kind's `activate` is given. */
export interface ModHost {
  registry: Registry;
  env: NodeJS.ProcessEnv;
}

export interface Manifest {
  reins: 1;
  id: string;
  kind: string;
  version: string;
  label: string;
  description?: string;
  /** Bundled mods only (a user mod that says it is refused): the mod is part of the default pack, and Customize may copy it. */
  pack?: 'default';
  /** Bundled mods only: the mod cannot be switched off. */
  required?: true;
  /** Bundled mods only: the mod is off until added, and may then cover a bundled mod's tool it lists in `provides.tools`. */
  optIn?: true;
  /** Code mods only: a path inside the mod folder; the file default-exports `activate(api: ModApi): void`. */
  main?: string;
  /** Block, condition and card mods: what the mod brings (see `Provides`). */
  provides?: Provides;
  /** Block, condition and card mods: where the kind or atom sits in core's registry (a finite number). */
  order?: number;
  /** Block mods: the block's view as JSON, checked by the kind before any code runs. */
  view?: Record<string, unknown>;
  /** Data blocks (a block with no `main`): the prompt template, `{attr}` and `{a|b}` filled from the step's attributes. */
  turn?: string;
  /** Data blocks: the status line the step's reply ends with, one line. None: the default. */
  statusLine?: string;
}

export interface ProviderModel {
  id: string;
  label?: string;
  context?: number;
  maxOutput?: number;
  tools?: boolean;
  /** The mimes this model takes, user message and tool result; wins over the provider's and the protocol's. */
  accepts?: Accepts;
  efforts?: string[];
  price?: { input: number; output?: number; cacheRead?: number; cacheWrite?: number };
  body?: Record<string, unknown>;
  /** A short plain line about the model, written by the provider mod. */
  hint?: string;
}

export interface ProviderManifest extends Manifest {
  kind: 'provider';
  /** The wire this provider talks through. A provider with its own `main` may leave it out; the registry copy then names the provider itself. */
  protocol: string;
  baseUrl: string;
  /** The provider new sessions use when the user has not chosen one (`defaultProvider` setting). */
  default?: boolean;
  modelsUrl?: string;
  /** `style`: `bearer`, `header` (the header named in `header`) or `none`. */
  auth?: { style: string; keyEnv: string[]; header?: string; login?: LoginSpec | LoginSpec[]; claimHeaders?: Record<string, string[][]> };
  headers?: Record<string, string>;
  /** Messages wire: sent as the first system block, before Reins' own system text. */
  systemFirst?: string;
  /** Plain file names at the project root the loop reads into its system prompt. Default `["AGENTS.md"]`. */
  instructions?: string[];
  /** Where the model's reasoning text comes in the stream, and whether it is sent back on later assistant messages. */
  reasoning?: { field?: string; echo?: boolean };
  /** True only where the API was probed to accept a tool loop whose older thinking blocks are gone: mid-turn clearing may then drop them. */
  dropOldThinking?: boolean;
  /** For an API that documents a request for 0 tokens and a prompt cache that lives 5 minutes from its last use: the loop keeps the cache alive while a tool works. */
  keepWarm?: boolean;
  /** Deep-merged into every request body, under each model's `body` and the chosen effort's `body`. */
  body?: Record<string, unknown>;
  usage?: { streamOptions?: boolean };
  /** The mimes its models take, unless a model says its own; wins over the protocol's. */
  accepts?: Accepts;
  catalog?: string;
  defaultModel: string;
  price?: { input: number; output: number };
  models: ProviderModel[];
  efforts?: Array<{ id: string; label: string; body?: Record<string, unknown>; hint?: string }>;
  defaultEffort?: string;
  switchPrice?: string;
  /** What the provider bills a cache write at, as a multiple of the catalog's input price. */
  cacheWritePerInput?: number;
  untested?: boolean;
}

export interface ProtocolManifest extends Manifest {
  kind: 'provider';
  /** The mimes this wire can carry. None: text only, media goes as notes. */
  accepts?: Accepts;
}

export interface LoadedMod {
  id: string;
  kind: string;
  source: ModSource;
  dir: string;
  enabled: boolean;
  hasCode: boolean;
  trusted: boolean;
  /** SHA-256 over the folder's files, for a mod with code. The trust prompt shows it. */
  hash?: string;
  replaces?: 'bundled';
  /** The `version` of the built-in this mod replaces (a user copy of a bundled mod). */
  builtinVersion?: string;
  /** The `view` of the built-in this mod replaces: a copy's served view may not say more than it (`copyViewProblem`). */
  builtinView?: unknown;
  /** Part of the default pack (a bundled mod that says so, or the user copy that replaces one). */
  pack?: 'default';
  /** The id cannot be switched off (a bundled mod that says `required`, and the user copy of it). */
  required?: true;
  problems: Problem[];
  manifest?: unknown;
}

/** A kind's own checks, run after the loader's common ones. `ctx.registry` holds the kinds loaded before this one. */
export interface ModKind {
  id: string;
  /** The plain name of the kind, shown as a group in Settings > Add-ons. */
  label: string;
  /** Which group of the Mods page the kind sits in. Required, so a new kind must pick one. */
  group: 'models' | 'tools' | 'skills' | 'playbooks' | 'reins';
  /** The kind's line icon for a mod with no logo: the `d` of one SVG path on a 24 by 24 grid, drawn as a 1.6 stroke. Sent in the list of kinds. */
  glyph?: string;
  validate(raw: Record<string, unknown>, ctx: { id: string; registry: Registry; source?: ModSource; /** The manifest is a bundled mod's, or a user mod that has the id (and kind) of one: a copy of a built-in. */ builtin?: boolean }): Problem[];
  /** Records the mod; returns what undoes it. */
  activate(mod: LoadedMod, host: ModHost): (() => void) | undefined;
  /**
   * Runs for a mod with code that still needs trust, in place of `activate`: records what can be shown without running anything
   * (a block's view). Returns what undoes it.
   */
  preview?(mod: LoadedMod, host: ModHost): (() => void) | undefined;
  /** A mod with no code: what it registers, as a function of its manifest, run through the same api a code mod's `activate` gets. */
  data?(raw: Record<string, unknown>): ((api: ModApi) => void) | undefined;
  /** Kinds whose mods load before this kind's (a provider after protocol). */
  after?: string[];
  /** Order inside the kind: lower loads first, no `rank` is 0, a tie keeps folder order (a provider after the wires it names). */
  rank?(raw: Record<string, unknown>): number;
  /** The ids of other mods this manifest cannot work without (a provider: its protocol), read from data the manifest already holds. */
  requires?(raw: Record<string, unknown>): string[];
  /** The mod's registrations in core take effect when the server starts, not live (block, condition, card). */
  startOnly?: true;
  /** The mod runs a command though its manifest has no `main`: its folder is hashed and needs trust like a code mod, and it is never imported. */
  runs?: true | ((manifest: Record<string, unknown>) => boolean);
  /** The command lines and env names (never values) a `runs` mod would run, one line each, for the trust prompt and the Browse detail. */
  trustLines?(manifest: Record<string, unknown>): string[];
}

export interface LoadOptions {
  bundledDir: string;
  userDir: string;
  home: string;
  /** Ids the user switched off. */
  disabled: Set<string>;
  /** True when the trust record for this id holds this hash. */
  trusted: (id: string, hash: string) => boolean;
  env?: NodeJS.ProcessEnv;
  /** Runs after the folder was hashed and found trusted, before it is copied and its code is imported. */
  beforeActivate?: (mod: LoadedMod) => void;
  /** Tests only: runs after the mods folders were scanned, before any mod is loaded. */
  afterScan?: () => void;
  /**
   * What a `startOnly` kind's mods put in core, by `<kind>:<id>`, kept across loads by the caller (`startMods`). A mod found here is not activated again.
   * None: the mods of this load are undone by its own `dispose()`.
   */
  carry?: Map<string, Carried>;
}

/** One `startOnly` mod as it was when it registered in core, and what undoes that. */
export interface Carried {
  /** The manifest and code hash it registered under: a load that finds another says "applies after a restart". */
  sig: string;
  manifest: Record<string, unknown>;
  source: ModSource;
  dir: string;
  hasCode: boolean;
  hash?: string;
  /** Its registrations in core. */
  undo: Array<() => void>;
}

export interface Mods {
  mods: LoadedMod[];
  registry: Registry;
  /** Trouble with a whole mods folder (it could not be read), as opposed to one mod. */
  problems: Problem[];
  dispose(): void;
  /**
   * Reads the folders again and swaps `mods`, `registry` and `problems` in this same object, so everything holding it sees the new state.
   * A read with trouble in a whole folder keeps the old state; the problems come back. None when the loader was not started by `startMods`.
   */
  reload?(): Promise<Problem[]>;
  /** The hash of the code this process first ran for a mod id. Node cannot unload code, so a different hash waits for a restart. None: not started by `startMods`. */
  codeRan?(id: string): string | undefined;
}
