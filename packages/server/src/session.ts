import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  Run, handbackText, parseWorkflow, receipt, showText, validate, watchRow, WATCH,
  type AgentToolSpec, type Decision, type Diagnostic, type Engine, type EngineEvent, type EngineSession, type Media, type OpenOptions, type Policy,
  type Receipt, type WatchRow, type RunEventRecord, type RunOptions, type RunSnapshot, type SubagentOpen, type SubagentOpened, type SwitchOutcome, type ToolRequest, type TurnResult, type Workflow,
} from '@reins/core';
import { askTool, driveRun, parseAnswer, questionId, runOptions, type DriveIo, type ModelJudge, type Question } from './drive.js';
import { WORDS, type Change } from './memory-files.js';
import { noLoneSurrogate } from './cards.js';
import { USD_EPSILON } from './loop/cost.js';
import { STOP_WAIT_MS } from './background.js';
import { spentOf } from './parallel.js';
import { pathOf, put as putMedia } from './media.js';
import { SETTINGS, contextSize, contextWindow, detachedRuns, editCap, modelWithoutWindow, readSetting, stillOverAfterCompaction, switchCheck, type SwitchCheck } from './settings.js';
import { lookOf, slugOf, type AgentStyleData } from './agents.js';
import { editOf } from './edits.js';
import { KEY_IN_IDENTITY, KeyInIdentity, type LogRow, type SessionRow, type Store } from './store.js';
import { KEY_IN_WORKFLOW, StreamRedactor, type Redactor } from './secrets.js';
import { ProviderChanged } from './send.js';
import { JobCancelled } from './job-queue.js';
import { cutsOf, inCut, liveRows } from './live-rows.js';
import { taggedWorkflow, type Tag, type Tagged } from './tags.js';
import { shownStep } from './trackKey.js';
import { loadWorkflow } from './run-cli.js';
import { isUnder } from './loop/paths.js';
import { DENY_CHAT, DENY_AGENT, DENY_OFF, DENY_BRANCH, denyFor, fenceAnswer, fenceTrusts, gitSafe, gitSaveOk, shellOf, shellOk } from './approve-fence.js';
import {
  AGENT_TOOL_SPECS, BUSY_CHAT_WORDS, DIRTY_WORDS, FIXED_TOOLS, HELPERS_LIMITS, forms, NOT_APPROVED_WORDS, NOT_GIT_WORDS, NO_COMMIT_WORDS, SPEND_UNKNOWN_WORDS,
  capWords as moneyWords, checkTasks, contextOf, copyFilesTo, costLine, filesNote, helperPrompt, playbookLookup, roleSpecs, usableSkills, type Playbook,
  STEP_KINDS,
} from './agent-tools.js';
import { roleFor, roleModel, rolesLine, rolesOf, type RoleMap } from './roles.js';
import { Refuse, SOURCES, callOf, countsLine, find, fits, hintOf, items, loadItem, namesBlock, pinOf, resolve, suggest, suggestNote, unloadable, type FindCtx, type Item } from './finder.js';
import { TOOLS } from './loop/tools.js';
import { AGENTS_MAX } from './loop/system.js';
import { forgetSkills, homeSkillDir, readSkill, skillRoom, type Skill } from './skills.js';
import { saveSkill } from './skill-save.js';
import { shaOf, type SkillRow } from './skill-undo.js';
import { appendLine, codeOf, dayCount, listChanges, newId, undoneQuotes, type LearnLine } from './learn-log.js';
import { checkLearnSave, lessonInput, nearSkill, parseActions, parseFlags, passRoom, pickModel, toWriterArgs, type LearnAction } from './learn-pass.js';
import { collect, freeSignals, inUse, type Signal } from './learn-signals.js';
import { failed, learned, newSkill, ruleAdded, ruleChanged, skillFix } from './learn-words.js';
import type { CatalogModel } from './catalog.js';
import { NO_SAVE_WORDS, REVIEW_TOOLS, classifyPrompt, dueOf, growthRefusal, lessonPrompt, reviewPrompt, transcript, type LearnItem } from './review.js';
import { matches, runHooks, tag, type Hook, type HookAnswer, type HookCall } from './hooks.js';
import type { Seen, createMcpPool } from './mcp/pool.js';
import { specFromTasks } from './parallel-plain.js';
import type { BgChat, EngineHost, HostConfig, LoadedMod, RegisteredTool, ToolRunCtx } from './mods/types.js';
import type { ChatCall, Who } from './usage-types.js';
import type { Holds } from './holds.js';
import type { AutoLane } from './growth-types.js';
import type { CheckResult, PointChoice, PointRow, ProjectCheck, RestoreService, Snap } from './safety-types.js';
import { fillTemplate } from './templates.js';
import { mark } from './trace.js';
import { memoryCounts, type MemoryLog, type SessionMemory, type TurnMemory } from './memory.js';
import { parseModel } from './models.js';
import { sharedFallback, type Fallback } from './fallback.js';
import { fallbackWhy, resetMsOf } from './loop/retry.js';
import { callLines, continueText, factsOf, fingerprint, judgeGoal, noteResult, oneLine, stalled, type GoalCall, type GoalPack } from './goal.js';
import { keepList } from './keep.js';
import { filesOverlap } from './job-files.js';
import { missingProviderWords, noKeyWords, providerStatus, resolveSubagent, runChecks, type CheckEnv } from './run-checks.js';
import { commandsOf, hashCommands } from './trust.js';

/** What a run's last model step chose, as the host recorded it: the name the step gave and the label shown. */
interface Chose { model: string; label?: string }
/** The record from a saved run; anything but a name and an optional label (a damaged or older snapshot) reads as none. */
const readChose = (v: unknown): Chose | undefined => {
  if (typeof v !== 'object' || v === null) return undefined;
  const { model, label } = v as { model?: unknown; label?: unknown };
  return typeof model === 'string' && (label === undefined || typeof label === 'string') ? { model, ...(label === undefined ? {} : { label }) } : undefined;
};

export type MakeEngine = (o: {
  /** The id of the provider whose engine this is. */
  provider: string;
  model?: string; effort?: string;
  onApprove: (r: ToolRequest) => Promise<Decision>;
  onLive: (e: EngineEvent) => void;
  /** The API agent loop's settings, read live (a getter); none = the defaults. */
  settings?: { maxCallsPerTurn: number; clearResultsAt?: number; shellWriteGuard?: boolean; windowsShell?: 'powershell' | 'bash'; silenceShowSecs?: number; silenceStopSecs?: number };
  /** W49 T9: the rows of a silence or a death of this chat's calls (`EngineHost.watch`). */
  watch?: (w: WatchRow) => void;
  /** Called just before a tool the agent asked for runs (the engine's `EngineHost.beforeTool`). */
  beforeTool?: (tool: string, input: unknown, id?: string) => void;
  hostConfig?: (host: string) => Promise<HostConfig | undefined>;
  /** W24 hooks (the engine's `EngineHost.preTool` and `postTool`). None: no hook mod is installed. */
  preTool?: NonNullable<EngineHost['preTool']>;
  postTool?: NonNullable<EngineHost['postTool']>;
  /** The background registry bound to this chat (`EngineHost.background`): the main engine only. */
  background?: BgChat;
  /** W55: each call the engine counted (`EngineHost.onCall`). */
  onCall?: NonNullable<EngineHost['onCall']>;
  /** W66: the reply's text while it is written (`EngineHost.onText`): the main engine only. */
  onText?: NonNullable<EngineHost['onText']>;
}) => Engine;
/** What a background review's engine is given instead of a subagent's usual setup: only these tools, answered by `call`, and its own allow list. */
interface ReviewKit {
  specs: AgentToolSpec[];
  call: (name: string, args: unknown) => Promise<string>;
  approve: (r: ToolRequest) => Promise<Decision>;
  preTool: NonNullable<EngineHost['preTool']>;
  hostConfig?: (host: string) => Promise<HostConfig | undefined>;
}
/** The provider's view of a model, for a switch: whether its list has it, its label, and the cost estimate of switching to it at `used` tokens. */
export type DescribeModel = (engine: string, model: string, used: number | undefined) =>
  { listed: boolean; label: string; estimate?: number | undefined; source?: 'table' | 'catalog' };
/** The provider's view of a reasoning level: whether its list has it, and its label. */
export type DescribeEffort = (engine: string, id: string) => { listed: boolean; label: string };
/** Sent in place of the user's text when the model changed in the middle of a turn (D2); the history already has what was done. */
const CONTINUE = '[Reins, not from the user] The model changed because the last one hit a limit. Carry on from where you stopped.';
/** What a switch may carry besides the model: its own note words, the model it fell from (null clears it), and no undo card (`pending: false`). */
type SwitchOpts = { words?: string; fellFrom?: { provider: string; model: string; effort?: string } | null; pending?: false };
export interface SessionDeps {
  store: Store; makeEngine: MakeEngine; dir: string; onRow?: (row: LogRow) => void; describeModel?: DescribeModel; describeEffort?: DescribeEffort;
  /** W55: every model call of every engine this chat opens, with what it was for. None: nothing is counted. */
  onCall?: (c: ChatCall) => void;
  /** W66: a piece of the reply this chat is writing; no piece: it is over. Never saved. */
  onText?: (chat: string, piece?: string) => void;
  /** What workflow commands run with: `shellEnvFrom(...)`, worked out when each command starts; no key and no REINS_* var. None = this process's (tests). */
  env?: () => NodeJS.ProcessEnv;
  /** How long /close and a server stop wait for the work after the stop (default: a little over what the run itself gives a command and a copy's op). Tests only. */
  workerWaitMs?: number;
  /** W40: how long a chat stays quiet before the learn pass reads the rows that wait (default 5 minutes). Tests only. */
  learnIdleMs?: number;
  /** W40: how long one learn call may take (tests). */
  learnTimeoutMs?: number;
  /** `() => kindVersions(mods)`, read when each run starts or resumes (a reload changes it). None = the "saved with other blocks" check is off (tests). */
  kinds?: () => Record<string, string>;
  /** Hides secrets in streamed command output and refuses to save a workflow that holds one. None = nothing is hidden (tests). */
  redactor?: Redactor;
  /** Which providers are installed and what they are (spec 10.2); none = only the session's own provider is known and the checks beyond the model list are skipped. */
  providers?: Pick<CheckEnv, 'installed' | 'facts'>;
  /** The question a provider wants answered before it is sent the user's prompts and key (spec 7.8), if it is not answered yet. */
  consent?: (provider: string) => Consent | undefined;
  /** The origin of the provider's address as installed NOW (undefined: gone, off, or Reins sends nothing to it). A running engine opened for another origin is dropped. */
  origin?: (provider: string) => string | undefined;
  /** The generation of the provider's validated manifest as installed NOW (`generationOf`): an engine opened for another one is dropped, so a changed price, path, header or body is used from the next reply. */
  generation?: (provider: string) => string | undefined;
  /** The session's parallel run, if any (M5): its writes stay in its folder, and no new model call starts once the run's USD cap is reached. approve: the run's auto-approve mode (M7); none = every question is a card. */
  parallel?: { fenced(sessionId: string): boolean; capWords(sessionId: string): string | undefined; approve?(sessionId: string): 'fence' | undefined; job?(sessionId: string): { gate?: string; install?: string }; hold?(sessionId: string, work: () => Promise<void>, signal: AbortSignal, slot?: (words?: string) => void): Promise<void> };
  /** Agent identity (W1). `peers`: the session ids of the parallel run that holds `sessionId`, in task order, itself included; `[sessionId]` when none. None: no look, the provider id as the model, no peers. */
  agents?: { style(): AgentStyleData | undefined; defaultModel(provider: string): string | undefined; peers(sessionId: string): string[] };
  /** The fallback model's cooldowns (D2), shared by every chat of the process. None: the shared one. */
  fallback?: Fallback;
  /** Memory (W3). None: no memory. */
  memory?: SessionMemory;
  /** W24 MCP servers: the pool's members a chat uses (the server starts the pool, keys it and syncs it with the mods). `tools` and `one` are the loader's reads (W26: no turn waits for a server); `release(cwd)` is told when a chat closes (the server stops the folder's servers only when no chat is left in it). None: no MCP tools. */
  mcp?: Pick<ReturnType<typeof createMcpPool>, 'open' | 'starting' | 'tools' | 'one' | 'call' | 'release'>;
  /** W24 hooks: the enabled, trusted hooks in order (mod `order`, then list order), read at each use so a reload counts. None: no hooks. */
  hooks?: () => Hook[];
  /** W6 automatic memory: told when a job ends; nothing awaits it. None: no automatic memory. */
  auto?: Pick<AutoLane, 'idle'>;
  /** W5 restore points and the check after a job. None: no point, no check, no card. */
  safety?: {
    restore: RestoreService;
    check(cwd: string): ProjectCheck | undefined;
    /** Words when a pin of the confirmed check moved since it was confirmed; undefined: unchanged. */
    pinsMoved(cwd: string): string | undefined;
    /** Stores the confirmed check's pins as they are now (the user pressed [Run it]). */
    repin(cwd: string): void;
    runCheck(command: string, o: { cwd: string; signal: AbortSignal }): Promise<CheckResult>;
    afterJob(): boolean;
    on(): boolean;
  };
  /** W33: the background registry; `forChat(id)` is that chat's view, given to its main engine only (never a subagent's); `end` closes a helpers item (the server's registry has it). None: no background work. */
  background?: { forChat(id: string): BgChat; end?(id: string, by: { exit?: number; why?: string; cost?: number; unknown?: boolean; failed?: boolean }): void };
  /** W33: what chats hold now by name (`computer`). None: `ctx.hold` only checks nothing and keeps nothing. */
  holds?: Holds;
  /** W33: told when a chat's work ends, right after `auto.idle` (the server's wake queue listens). Never throws into the session. */
  onIdle?(id: string): void;
  /** W56: the background items that ended in this chat since its turn began, as the wake's text; taking them cancels their wake. None: they wait for the wake. */
  endedWork?(id: string): string[];
  /** W57: forgets the results of these background items that still wait to wake the chat. */
  dropWakes?(id: string, items: string[]): void;
  /** W48: while Reins is parked no new work starts; the words of the refusal. None: never parked. */
  parked?(): string | undefined;
  /** W66: the agent parks its own chat (`ToolRunCtx.parkChat`). */
  parkChat?(id: string): void;
  /** W67: the person sends this chat a message or a card, so a park by hand is over for it. */
  wrote?(id: string): void;
  /** W66: this chat, or all of Reins, is parked: a turn that ends now starts nothing more by itself. */
  toResume?(id: string): boolean;
  /** W5 plain words of a tool (G12): `provider` is the session's engine id. None: no plain words. */
  toolWords?: (provider: string, tool: string, input: unknown) => { text: string; more: number };
  /** W12: whether `provider`'s model (none: its default) has a price Reins can hold a limit with. None: not priced, so the chat limit is held between replies only. */
  priced?: (provider: string, name: string | undefined) => boolean;
  /** W40: what the learn pass picks its model from: the provider's catalog, and the price of the chat's own model when known. */
  learnPrices?: (provider: string, model: string | undefined) => { catalog: CatalogModel[]; chat?: { input: number; output: number } };
  /** W13: the agent's tools (the loader, and through it reins_parallel, reins_run_playbook, reins_skill): what a chat needs of the server. None: the agent has no tools and no guidance. */
  agentTools?: {
    /** The git project `cwd` is in, or undefined (not a git project, or one Reins will not run in). */
    repoOf(cwd: string): Promise<string | undefined>;
    preview(cwd: string, spec: unknown): Promise<{ status: number; body: unknown }>;
    start(cwd: string, spec: unknown, owner?: string): Promise<{ status: number; body: unknown }>;
    stopRun(runId: string): void;
    /** The id of the run on `repo` that has not ended. */
    openRunOn(repo: string): string | undefined;
    phase(runId: string): string | undefined;
    guidance(provider: string): string | undefined;
    templates(): Playbook[];
    templateText(id: string): { text: string; label: string; bundled: boolean } | { error: string };
    workflows(cwd: string): Array<Playbook & { path: string }>;
    writeWorkflow(cwd: string, file: string, text: string): { status: number; body: unknown };
    /** W23: every skill found for this folder (`findSkills`), read on each call. None: the chat has no skills for the loader to find. */
    skills?: AgentSkills;
    /** W49 F1: resolves when the skill index of this folder is built (async fs, off the loop), or after a short bound; the open and the loader call it before they read skills. */
    ready?(cwd: string): Promise<void>;
    /** W26: the labels of the MCP servers that are on. The counts line names servers, not tools: the tools are known only when the servers are up. */
    mcpLabels(): string[];
    /** W26: the enabled block mods, for the loader (what a playbook can use). */
    blocks(): Array<{ id: string; label: string; description: string }>;
    /** W32: the agent tools the tool mods registered, read on each call (a chat open and every call). None: no tool mods. */
    tools?(): RegisteredTool[];
    /** W32: the mimes `provider`'s model (none: its default) takes in a tool result. */
    resultAccepts?(provider: string, model: string | undefined): string[];
    /** W32: the enabled mods of one data kind, as the loader kept them (web_search reads its backends here). */
    loaded?(kind: string): LoadedMod[];
  };
  /** W17: the data-driven work rules for `provider`'s engine, or none. Passed to every open (chat, parallel task, subagent). */
  workRules?: (provider: string) => string | undefined;
  /** W38: the folder's `.reins/rules.json` for one worker (`chat` in every engine open, `helper` in front of each helper task); `sha` changes when the file does. None: no rules. */
  projectRules?: (cwd: string, worker: string) => { text: string; ids: string[]; error?: string; sha?: string };
  /** W14: the two memory files. `block` is read once when a chat or a task engine opens; `move` puts old preferences into the project file (the note's words, or none); `apply` is the tool reins_memory. None: no files, no tool. */
  memoryFiles?: {
    block(cwd: string): { text?: string; skipped: string[] };
    move(cwd: string): Promise<string | undefined>;
    apply(cwd: string, ops: unknown): Promise<{ answer: string; changes: Change[] } | { refused: string }>;
  };
}
/** `deps.agentTools.skills`: the skills of a folder, with the Browse ones and the shadowed ones; the session picks the usable. */
export type AgentSkills = (cwd: string) => Skill[];
/** The words of a job that is already running in a repo (a start, a merge or a clean holds it). */
export const BUSY_WORDS = 'A job is already running in this repo.';
const ENDED_PHASES = new Set(['done', 'failed', 'interrupted']);
/** A provider's consent question: the words, and what a yes records. */
export interface Consent {
  prompt: string; detail: string; refused: string; stopped: string;
  /** Records the yes. `false` = it was not recorded (the provider's address is no longer the one the question showed), so the question is asked again. */
  grant(): boolean | void;
}
export type Ack = { ok: true } | { ok: false; code: 400 | 404 | 409; error: string; text?: string; diagnostics?: Diagnostic[] };
export type SessionStatus = 'idle' | 'running' | 'waiting' | 'closed';
export type Session = ReturnType<typeof openSession>;

const PLAIN: Policy = { mode: 'write', guards: [], allowShell: true };
const OK: Ack = { ok: true };
/** How long /close and a server stop wait for the work after the stop: past the 10 minutes a run gives a command and the 11 it gives an op of a copy of a built-in block. */
const WORKER_WAIT_MS = 12 * 60_000;
/** A tool's `preview` that takes longer is skipped (a technical guard: the card must not wait on a page). */
const PREVIEW_MS = 5_000;
const conflict = (error: string): Ack => ({ ok: false, code: 409, error });
const notFound = (error: string): Ack => ({ ok: false, code: 404, error });
const bad = (error: string, diagnostics?: Diagnostic[]): Ack => ({ ok: false, code: 400, error, ...(diagnostics ? { diagnostics } : {}) });
export const under = (file: string, root: string) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel); // a folder named "..foo" is fine
};
const real = (p: string) => {
  try { return fs.realpathSync(p); } catch { return undefined; }
};
export const TOO_WIDE_WORDS = 'Pick a project folder, not your whole home folder or a drive.';
/**
 * The words that refuse `cwd` as a session folder, or undefined. A folder that is, or holds, the user's home folder or the Reins folder (a drive
 * root holds both) would make everything in it "inside the project": no question before a read of `.ssh` or a write to a shell profile.
 */
export function projectFolderWords(cwd: string, reinsDir: string, userHome: string = os.homedir()): string | undefined {
  // A filesystem root is refused on its own, as text, before the filesystem is touched (callers that stat the folder first call `rootFolderWords`).
  const lexical = rootFolderWords(cwd);
  if (lexical) return lexical;
  const at = (p: string) => real(p) ?? path.resolve(p);
  const folder = at(cwd);
  // And again after the links are followed: an alias that resolves to a drive or share root is a root whatever the homes are (containment of the
  // two homes below catches only the drive they are on).
  const canonical = rootFolderWords(folder);
  if (canonical) return canonical;
  return [userHome, reinsDir].some((h) => isUnder(at(h), folder)) ? TOO_WIDE_WORDS : undefined;
}

/**
 * The words that refuse `cwd` when, as text, it is a filesystem root: `C:\`, any `X:\`, `/`, a share root such as `\\server\share`. It never
 * touches the filesystem. A Windows-style path is judged by the Windows rules on any host.
 */
export function rootFolderWords(cwd: string): string | undefined {
  const bare = plainWin(cwd);
  const plain = /^[a-z]:$/i.test(bare) ? `${bare}\\` : bare; // a bare `C:` is the current folder on C: to Node (the host's, by where this runs); as a project folder it is the drive
  const win = /^([a-z]:|[\\/]{2})/i.test(plain);
  const P = win ? path.win32 : path;
  const text = P.resolve(plain);
  // `\\server` and `\\server\share` (either slash): a server or a share root, judged on the text as given (Node resolves a bare `\\server` as a local name).
  return P.relative(P.parse(text).root, text) === '' || /^[\\/]{2}[^\\/]*([\\/][^\\/]*)?[\\/]?$/.test(plain) ? TOO_WIDE_WORDS : undefined;
}

/**
 * A Windows path in its plain spelling, as text: `\\?\C:\` and `\\.\C:\` are `C:\`, `\\?\UNC\server\share\` is `\\server\share\`, and the trailing
 * spaces and dots Win32 drops from a name are dropped (`C:\ `, `C:\. ` and `C:\..` are `C:\`). Any other text is returned as it is.
 */
function plainWin(cwd: string): string {
  const ns = /^[\\/]{2}[?.][\\/]([^]*)$/.exec(cwd)?.[1];
  let t = cwd;
  if (ns !== undefined) {
    if (/^unc[\\/]/i.test(ns)) t = `\\\\${ns.slice(4)}`;
    else if (/^[a-z]:/i.test(ns)) t = ns;
    else return cwd;
  }
  if (!/^([a-z]:|[\\/]{2})/i.test(t)) return cwd;
  const name = (s: string) => {
    const bare = s.replace(/ +$/, '');
    return bare === '.' || bare === '..' ? bare : bare.replace(/\.+$/, '');
  };
  return t.split(/[\\/]/).map(name).join('\\');
}
const msg = (e: unknown) => String((e as Error)?.message ?? e);
/** Minutes of work in one playbook step before the first warning. */
const SLOW_STEP_MIN = 20;
/** A message to a running playbook that is only this is an order to Reins, not words for the agent to weigh. */
const ORDER = /^(?:(?:pls|please|just|ok|okay)\s+)*(skip|stop)(?:\s+(?:it|this|that|here|now|this step|this one|the step|the run|the playbook))?(?:\s+(?:pls|please|now))?[\s.!]*$/i;
/** The engine events of a subagent that are kept in the log (with its step). */
const KEPT = new Set(['text', 'thinking', 'tool_call', 'tool_result', 'refusal', 'error', 'card_delivered']);
// Already in session_log as engine rows, or (cost) in turn_ended (plan 15d 3b.3, line 1405).
const SKIPPED = new Set(['tool_call', 'refusal', 'hook', 'engine_cost']);
/** Two replies' per-model dollars added; a side that is missing adds nothing, both missing stays missing. */
const sumModels = (a?: Record<string, number>, b?: Record<string, number>): Record<string, number> | undefined => {
  if (!a || !b) return a ?? b;
  const out = { ...a };
  for (const [m, c] of Object.entries(b)) out[m] = (out[m] ?? 0) + c;
  return out;
};

export function openSession(deps: SessionDeps, row: SessionRow, fresh = false) {
  const { store, dir } = deps;
  const { id, cwd } = row;

  let engine: Engine | undefined;
  let live: EngineSession | undefined;
  let opening: Promise<EngineSession | undefined> | undefined;
  let cancelOpen = false;
  let turned = false;   // a use has asked for the engine since the last warm: an unused warm process may be dropped
  // The turns open now, counted per owner ('' is the run's own line; a track is its key, a subagent its step): a turn's end closes only its own tool questions.
  const turnsOpen = new Map<string, number>();
  const turnBegan = (owner: string) => void turnsOpen.set(owner, (turnsOpen.get(owner) ?? 0) + 1);
  const turnEnded = (owner: string) => {
    const n = (turnsOpen.get(owner) ?? 1) - 1;
    if (n > 0) turnsOpen.set(owner, n); else turnsOpen.delete(owner);
    closeQuestions('the turn ended', 'tool', owner);
  };
  let notSent = false;
  let busy = false;
  let closed = false;
  let stopping = false;
  // A user's Stop was asked since the job began: the check after it does not start (set in stopOpening, cleared in begin).
  let stopAsked = false;
  let plainActive = false;
  let closingP: Promise<void> | undefined;
  // Processes being closed: a new one is opened, or the server stops, only after these are gone (close() can take 5 s).
  let retiring: Promise<unknown> = Promise.resolve();
  // The open that is live had no stored cost total to count from, so its first reply's cost is unknown.
  let baseUnknown = false;
  // The cost of an auto-compaction that the Run has not counted yet. It is held from the end of the compaction until the reply that follows it is
  // handed to the Run (or fails, and the error carries it), and the room the engine is given is less by it, so that reply is judged with the room
  // that is really left. The stored total moves only when the Run takes the cost: a restart in between finds the compaction in the conversation
  // file and not in the stored total, and the engine charges the difference to the next turn.
  let debit = 0;
  // What the helpers of this turn spent (`callHelpers`): in `debit` as each lands, and written into the turn's `turn_ended` cost. Never in the engine's total.
  let helpersCost = 0;
  let helpersUnknown = false;
  let helperSeq = 0;
  // Counts the engines opened: a reply after a compaction on a NEW engine already holds the compaction's cost (its base is the old stored total).
  let opened = 0;
  /**
   * W66: the person's messages whose turn failed before any reply. They stay on the screen, so the next message tells the model of them, unless it holds
   * the same text (a retry). Kept here and not in the engine: a failed call ends the engine. Text only and cut short: a message the provider always
   * refuses (too long, a bad image) must not spoil the next ones. ponytail: in memory, so a restart forgets them; read them from the log if that is missed.
   */
  let unanswered: string[] = [];
  const noReplyTo = (text: string) => { if (text.trim() && !reinsWrote) unanswered = [...unanswered.filter((t) => !text.includes(t)), text].slice(-3); };
  let memFresh = true;
  // W57: the newest `message` row, which the engine writes beside what it saves; and an edit whose cuts no engine has read yet.
  const newest = store.readLog(id).filter((r) => r.type === 'message').at(-1);
  let lastMessage: number | undefined = newest?.seq;
  // A restart between an edit's row and its turn (no engine row after it): the first open is still that edit's, memory text included.
  let recut = (newest?.data as { replaces?: number } | undefined)?.replaces !== undefined && !store.readLog(id, newest!.seq).some((r) => r.type === 'engine');
  // W27 (spec 3.1): the restore point of a plain message is taken in the background. The tool gate and a UserPromptSubmit hook wait for it; `jobDirty` says
  // that something which may change the folder (a tool that is not a plain read, a hook, a playbook) ran in this job, so its after-point is taken.
  /** The restore point of a plain message, taken on first ask: a message whose turn uses no tool (a chat reply) takes none. */
  let pointTake: (() => Promise<unknown>) | undefined;
  let jobDirty = false;
  /** The agent tool a tool mod registered under this name, or undefined. */
  const registered = (n: string): RegisteredTool | undefined => deps.agentTools?.tools?.().find((t) => t.spec.name === n);
  const readOnlyTool = (n: string) => TOOLS.find((t) => t.name === n)?.class === 'read' || !!AGENT_TOOL_SPECS.find((t) => t.name === n)?.readOnly || !!registered(n)?.spec.readOnly;
  // The first engine open of this chat said `startup` to the SessionStart hooks; every later one says `resume`.
  let engineStarted = false;
  let rulesSha: string | undefined;   // W38: the rules file as the last open read it
  let notedRules = '';   // the chat rule ids the last note named
  let notedBad = '';   // the rules file error the last note named, so a bad file is said once, not at every open
  const memTurns = new Set<AbortController>();
  // A model switch no reply has proved yet: where to go back to (model, provider, reasoning) if the first reply fails.
  let pendingSwitch: { from: string | undefined; to: string; fromEngine: string; fromEffort: string | undefined } | undefined;
  let run: Run | undefined;
  // The agent's tools (W13): the tools the user (or auto-approve) said yes to, one use each; and the playbook the agent asked for, which starts when its turn ends well.
  const approved = new Set<string>();
  let after: (() => Promise<void>) | undefined;
  let afterName = '';   // the label of the playbook in `after`
  let turnOk = true;
  let runId: string | undefined;
  // The USD budget the workflow itself carries (a playbook's own, which the user wrote): the chat limit does not hold a run that has one.
  let ownUsd: number | undefined;
  // `--yes` of the CLI: the rule table answers this chat's tool questions for one job (cleared when it ends).
  let ownFence = false;
  // The host's own record of the model the run's last model step chose (the name the step gave, the label shown): kept beside the saved run, so a resume can say
  // when the session has moved on since. It is not read from the run's events: no event of a block is named here.
  let chose: Chose | undefined;
  const withChose = (snap: RunSnapshot): RunSnapshot => (chose ? { ...snap, hostChose: chose } as RunSnapshot : snap);
  let worker: Promise<void> = Promise.resolve();
  const queue: string[] = [];
  /** The media of the queued steers: they ride on the next delivery with the queue's text, whichever card carried them. */
  const queueMedia: Media[] = [];
  /** The queue as the engine takes it mid-turn: the media go on the first card (a steer of media alone has an empty text). */
  const takeQueue = (): Array<string | { text: string; media: Media[] }> => {
    const cards = queue.splice(0);
    const media = queueMedia.splice(0);
    return media.length ? [{ text: cards[0] ?? '', media }, ...cards.slice(1)] : cards;
  };
  let intent: { kind: 'now'; text: string } | { kind: 'stop' } | undefined;
  const pending = new Map<string, { q: Question; rid?: string; resolve: (a: string | null) => void }>();
  let status: SessionStatus = (store.readLog(id).reverse().find((r) => r.type === 'status')?.data as { status: SessionStatus } | undefined)?.status ?? 'idle';

  /** Whether any of these identity values (a path, a folder, an id) holds a key Reins knows. */
  const holdsKey = (...v: string[]) => !!deps.redactor && v.some((x) => deps.redactor!.has(x));
  const log = (type: string, data?: unknown, rid?: string) => {
    const r = store.appendLog(id, { type, ...(rid ? { runId: rid } : {}), ...(data !== undefined ? { data } : {}) });
    if (type === 'message') lastMessage = r.seq;
    deps.onRow?.(r);
  };
  const memLog: MemoryLog = (type, data) => log(type, data, runId);
  /** One memory wait with its own Stop signal (P3): every stop path aborts every wait in flight; a later turn gets a new one. Undefined: stopped, send nothing. */
  const withMemory = async (o: Omit<TurnMemory, 'log' | 'signal'>): Promise<string | undefined> => {
    const ac = new AbortController();
    memTurns.add(ac);
    try {
      const sent = await deps.memory!.beforeTurn({ ...o, log: memLog, signal: ac.signal });
      return stopping || ac.signal.aborted || run?.stopHeld ? undefined : sent;
    } finally {
      memTurns.delete(ac);
    }
  };
  const memAbort = () => { for (const c of memTurns) c.abort(); };
  /** A wait that ends on every stop path, like a memory wait: its own signal, kept in `memTurns` while it runs. */
  const stoppable = async <T>(f: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const ac = new AbortController();
    memTurns.add(ac);
    try { return await f(ac.signal); } finally { memTurns.delete(ac); }
  };
  // W24 hooks. The Stop hook is nobody's wait: it runs on a signal that close and shutdown abort.
  const bgHooks = new AbortController();
  /**
   * Runs the hooks of one event, or returns undefined at once when none match (a chat with no hook awaits nothing). `signal`: the engine's, for the tool
   * events; none: a wait of its own that every stop path aborts. A failure that does not block is a note row; `stopped` tells a Stop ended the wait.
   */
  const hookRun = (event: HookCall['event'], o: Pick<HookCall, 'tool' | 'input' | 'output' | 'prompt' | 'source'> = {}, signal?: AbortSignal): Promise<HookAnswer & { stopped: boolean }> | undefined => {
    const list = deps.hooks?.().filter((h) => matches(h, event, o.tool));
    if (!list?.length) return undefined;
    if (list.some((h) => h.command)) jobDirty = true;   // an in-process hook changes nothing on disk
    const ac = signal ? undefined : new AbortController();
    if (ac) memTurns.add(ac);
    const used = signal ?? ac!.signal;
    return runHooks(list, { event, sessionId: id, cwd, env: deps.env ?? (() => process.env), redactAll: (t) => (deps.redactor ? deps.redactor.redact(t) : t), signal: used, ...o })
      .then((a) => { for (const text of a.notes) log('note', { text }, runId); return { ...a, stopped: used.aborted }; })
      .finally(() => { if (ac) memTurns.delete(ac); });
  };
  /** What the engine calls at its tool checkpoints: a reason blocks the call (before) or is added to the result (after). */
  const hookMembers = (): Pick<Parameters<MakeEngine>[0], 'preTool' | 'postTool'> => (deps.hooks ? {
    // A tool called through reins_call is the inner tool to a hook (the one unwrap), so a matcher like `mcp__x__.*` still fires.
    preTool: async (outer, args, _id, signal) => {
      const { name: tool, input } = innerOf(outer, args);
      const a = await hookRun('PreToolUse', { tool, input }, signal);
      return a?.ask ? { ask: a.ask } : a?.block;
    },
    postTool: async (outer, args, output, signal) => {
      const { name: tool, input } = innerOf(outer, args);
      const a = await hookRun('PostToolUse', { tool, input, output }, signal);
      const words = a?.block ?? a?.context;
      return words ? tag(a!.by ?? '', words) : undefined;
    },
  } : {});
  /** The plain line of a tool call, for its row: { plain }, or nothing when there are no words. */
  const plainOf = (provider: string, e: EngineEvent): { plain?: string } => (e.type === 'tool_call' && deps.toolWords ? { plain: deps.toolWords(provider, e.tool, e.input).text } : {});
  if (fresh) log('session_created', row);

  const refresh = () => {
    const next: SessionStatus = closed ? 'closed' : pending.size ? 'waiting' : busy ? 'running' : 'idle';
    if (next === status) return;
    status = next;
    log('status', { status });
  };

  const settle = (qid: string, a: string | null, why = '') => {
    const p = pending.get(qid)!;
    pending.delete(qid);
    if (a === null) log('question_closed', { questionId: qid, why }, p.rid);
    else log('answer', { questionId: qid, answer: a }, p.rid);
    p.resolve(a);
    refresh();
  };
  // W33: the steps of background helpers that run now. Their cards belong to the item, not to a turn or a run: a turn's end leaves them open; stopping the item closes them by owner.
  const bgSteps = new Set<string>();
  const bgCard = (q: Question) => q.owner !== undefined && bgSteps.has(q.owner);
  /** `owner`: only the questions of that line of work (the run's own is ''); none: every one of that kind. */
  const closeQuestions = (why: string, kind?: Question['kind'], owner?: string) => {
    for (const [qid, p] of [...pending]) if ((!kind || p.q.kind === kind) && (owner === undefined ? !bgCard(p.q) : (p.q.owner ?? '') === owner)) settle(qid, null, why);
  };

  /** A scheduled job's own rule for this chat (W44): read once from the newest row that has one, then kept here. A person's message ends it (`null`). It is never the global setting. */
  let chatAuto: boolean | undefined = (store.readLog(id).filter((r) => r.type === 'settings' && 'chatAuto' in (r.data as object)).at(-1)?.data as { chatAuto?: boolean | null } | undefined)?.chatAuto ?? undefined;
  /** What auto-approve is for tools, shell, switch and resume: the chat's own rule, else the one setting for all of Reins (W32). */
  const autoOn = () => chatAuto ?? readSetting(store, 'autoApprove');
  /** Trust questions (a playbook's commands, a provider's address) follow only the global setting: a yes there is saved beyond this chat. */
  const globalAuto = () => readSetting(store, 'autoApprove');
  const fenceOn = () => deps.parallel?.approve?.(id) === 'fence' || ownFence;
  /** The owner's rule: what auto-approve or a fence answers. Tool is not here: its fence table and session rule stand. Budget, usd, gate and judge are never answered. Consent is answered (W17): auto-approve means no card and no prompt; the question row still names the host, the yes is logged `by: 'auto'`, and the grant shows in Settings. */
  const autoAnswer = (q: Question): string | undefined => {
    if (q.human || !(autoOn() || fenceOn())) return undefined;
    // The chat's own fence leaves a trust question (folder hooks) to the user.
    if (q.kind === 'trust') return globalAuto() || deps.parallel?.approve?.(id) === 'fence' ? 'y' : undefined;
    if (q.kind === 'switch') return 'switch';
    if (q.kind !== 'resume') return undefined;
    if (deps.parked?.() || deps.toResume?.(id)) return undefined;   // W48: park paused the run; only the person goes on
    const used = store.readLog(id).filter((r) => r.type === 'answer' && r.runId === runId && (r.data as { by?: string; answer?: string }).by === 'auto' && (r.data as { answer?: string }).answer === 'resume').length;
    return used < readSetting(store, 'autoResumes') ? 'resume' : 'stop';
  };

  /** `auto`: the fence's answer (M7), logged with `by: 'fence'`; it comes before the session's own `autoApprove`. */
  const ask = (q: Question, auto?: string): Promise<string | null> => {
    if (stopping) return Promise.resolve(null);
    if (q.kind === 'tool' && !turnsOpen.has(q.owner ?? '')) return Promise.resolve(null); // a late approval after its owner's turn ended: deny, never leave it open
    // The one place a question reaches the app (and the stream): its words are shown with control, direction and zero-width characters as <U+XXXX>.
    // The detail of an approval is the whole input, never cut.
    // Keys are hidden FIRST, on the original text; a hidden character inside a key would stop the redactor from finding it once escaped.
    const show = (s: string) => showText(deps.redactor ? deps.redactor.redact(s) : s, { lines: true });
    const rid = bgCard(q) ? undefined : runId;   // a background helper's card is no run's: a run's end must not cancel it
    log('question', { ...q, prompt: show(q.prompt), ...(q.plain !== undefined ? { plain: show(q.plain) } : {}), ...(q.detail !== undefined ? { detail: show(q.detail) } : {}), ...(q.about !== undefined ? { about: show(q.about) } : {}), ...(q.review !== undefined ? { review: show(q.review) } : {}), ...(q.title !== undefined ? { title: show(q.title) } : {}) }, rid);
    if (auto !== undefined && !q.human) {
      log('answer', { questionId: q.id, answer: auto, by: 'fence' }, rid);
      return Promise.resolve(auto);
    }
    if (q.kind === 'tool' && autoOn() && !q.human) {
      log('answer', { questionId: q.id, answer: 'y', by: 'auto' }, rid);
      return Promise.resolve('y');
    }
    const a = autoAnswer(q);
    if (a !== undefined) {
      log('answer', { questionId: q.id, answer: a, by: 'auto' }, rid);
      return Promise.resolve(a);
    }
    return new Promise((resolve) => {
      pending.set(q.id, { q, rid, resolve });
      refresh();
    });
  };
  // A command's output arrives in chunks that can cut a key in two; each row must be clean by itself, so the end of a chunk that could
  // be the start of a key is held until the next one (or until the command ends).
  const cmdOut = deps.redactor ? new StreamRedactor(deps.redactor) : undefined;
  const outputRow = (chunk: string) => { if (chunk) log('command_output', { chunk }, runId); };
  const io: DriveIo = {
    ask,
    reviewMedia: async ({ file, sha }) => {
      try {
        const root = await fs.promises.realpath(cwd);
        const real = await fs.promises.realpath(path.resolve(root, file));
        if (!under(real, root) || !/\.(mp4|png|jpe?g|webp|wav|mp3)$/i.test(real)) return;
        const fh = await fs.promises.open(real, 'r');
        try {
          const info = await fh.stat();
          if (!info.isFile() || info.size > 16 * 1024 * 1024) return;
          const bytes = Buffer.alloc(info.size);
          const { bytesRead } = await fh.read(bytes, 0, bytes.length, 0);
          if (bytesRead !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== sha) return;
          const media = await putMedia(dir, Readable.from([bytes]), path.basename(file), redactText);
          if (media.kind === 'image' || media.kind === 'audio' || media.mime === 'video/mp4') return media;
        } finally { await fh.close(); }
      } catch { /* missing or moved: the card shows that no preview could be loaded */ }
    },
    ...(deps.redactor ? { redact: (s: string) => deps.redactor!.redact(s) } : {}),
    ...(deps.toolWords ? { words: (tool: string, input: unknown) => deps.toolWords!(store.getSession(id)!.engine, tool, input) } : {}),
    say: (text) => log('say', { text }, runId),
    write: (chunk) => outputRow(cmdOut ? cmdOut.push(chunk) : chunk),
    endOutput: () => { if (cmdOut) outputRow(cmdOut.end()); },
    // The run is over: what is still open belongs to nobody (a judge question of a branch, a tool card), and the run cannot close while it waits.
    cancel: (why) => { if (runId !== undefined) for (const [qid, p] of [...pending]) if (p.rid === runId) settle(qid, null, why); },
  };

  /** The io for one tool request: in a fenced run the rule table answers it, and what is off the list is refused, never a card; else the plain io. */
  const fenceExtra = () => { const j = deps.parallel?.job?.(id); return { exact: [j?.gate, j?.install].filter((x): x is string => !!x) }; };
  const toolIo = (r: ToolRequest): DriveIo => {
    // Auto-approve on: a fenced run's shell has no list; the core shellCheck (`fence`) holds the git rule, so a request that reaches here is yes.
    const auto = autoOn() && deps.parallel?.approve?.(id) === 'fence' && (r.tool === 'Bash' || r.tool === 'PowerShell') && r.reason === undefined;
    const a = auto ? 'y' : fenceOn() ? fenceAnswer(r, cwd, dir, fenceExtra()) ?? denyFor((r.input as { command?: unknown } | null)?.command as string, deps.parallel?.approve?.(id) === 'fence' ? DENY_OFF : DENY_CHAT, cwd, dir, shellOf(r.tool)) : undefined;
    return a === undefined ? io : { ...io, ask: (q) => ask(q, a) };
  };

  // The origin of the provider's address when `engine` was made. A reload that changes it (or removes the provider) retires the engine before its next use.
  let openedFor: string | undefined;
  // The same for the generation of its manifest: a change of the settings on the same address retires it as well.
  let openedGen: string | undefined;
  // W55: an engine keeps the prices it was made with, so one made before its price arrived is retired too.
  let openedPriced: boolean | undefined;
  /** W55: the `onCall` of one engine of this chat. `sized`: its size is the chat's own; any other engine's size is left out. */
  const callsOf = (who: () => Who, joins: boolean, sized = false): Pick<Parameters<MakeEngine>[0], 'onCall'> => (deps.onCall ? {
    onCall: ({ used, window, ...c }) => deps.onCall!({ ...c, ...(sized ? { ...(used !== undefined ? { used } : {}), ...(window !== undefined ? { window } : {}) } : {}), chat: id, who: who(), joins }),
  } : {});
  /** Read as each call is made: a chat made by a schedule (the test the app uses, Rail.tsx). */
  const ownWho = (): Who => (store.getSession(id)?.title?.startsWith('Scheduled: ') ? 'scheduled' : 'chat');
  const getEngine = () => {
    if (engine) return engine;
    const cur = store.getSession(id)!; // the model can change after the session was opened
    openedFor = deps.origin?.(cur.engine);
    openedGen = deps.generation?.(cur.engine);
    openedPriced = deps.priced?.(cur.engine, cur.model ?? undefined);
    return (engine = deps.makeEngine({
      provider: cur.engine,
      ...(cur.model ? { model: cur.model } : {}),
      ...(cur.effort ? { effort: cur.effort } : {}),
      // A rule's ask (`human`) is for a person: no auto-approve, fence or agent shortcut answers it.
      onApprove: (r) => (r.agent !== undefined ? agentApprove(r) : askTool(r.human ? io : toolIo(r), r)),
      ...(deps.background ? { background: deps.background.forChat(id) } : {}),
      onLive: (e) => { const plain = plainOf(cur.engine, e); log('engine', { ...e, ...plain }, runId); goalSeen(e); if (e.type === 'tool_call' || e.type === 'text') tryOnce = false; if (e.type === 'tool_call') { keepConversation(); if (!readOnlyTool(e.tool)) jobDirty = true; deps.memory?.noteTool({ tool: e.tool, log: memLog }); }
        // W52: a long turn may start the review too (never the learn pass). ponytail: each tool result reads the log since the mark; a call counter if it shows in a trace. A mid-turn review may patch a skill the running turn has loaded (files, not the turn's messages).
        if (e.type === 'tool_result' && !run && !reviewHold) reviewSoon(true); },
      beforeTool: (tool, input, call) => onBeforeTool('', tool, input, call),
      watch: (w) => log('watch', w as unknown as Record<string, unknown>, runId),
      ...(deps.memory ? { hostConfig: hostTools } : {}),
      ...hookMembers(),
      ...callsOf(ownWho, true, true),
      ...(deps.onText ? { onText: (piece?: string) => deps.onText!(id, piece) } : {}),
    }));
  };
  // The backend tools the loop gets through `hostConfig` (`tools`): the host answers them through `onAgentTool`, with `memory.callTool`.
  let hosted = new Set<string>();
  let toldPending = '';   // the last words said, so a failure that follows "still starting" is said too
  let memoryDown = '';   // the words of the red row, until a memory call works
  /** The tools the loop gets from the host at each turn: the memory backend's only (W26: an MCP tool is found with reins_find and called with reins_call). */
  async function hostTools(host: string): Promise<HostConfig | undefined> {
    let cfg: HostConfig | undefined;
    try { cfg = await deps.memory!.hostConfig(host, cwd); } catch (e) { cfg = { pending: `Memory failed. ${redactText(msg(e))}` }; }   // the chat goes on without its tools
    hosted = new Set((cfg?.tools ?? []).map((t) => t.name));
    if (cfg?.pending && cfg.pending !== toldPending) { toldPending = cfg.pending; log('note', { text: cfg.pending }); }
    return cfg;
  }

  function retire(s: EngineSession) {
    const closing = s.close().catch(() => {});
    retiring = Promise.all([retiring, closing]);
  }

  function markDead(why: string, quiet = false) {
    const s = live;
    if (!s) return;
    live = undefined;
    // A kill after a Stop arrives as the engine's own calm sentence ("Stopped. ..."); any other end of the session names its cause.
    // `quiet`: a fallback model takes the chat on at once, and its note says so; "your next message starts it again" would be wrong.
    if (!quiet) log('note', { text: `${why.startsWith('Stopped.') ? why : `The AI's session ended (${why}).`} Your next message starts it again.` });
    retire(s);
  }

  /** The first reply after a switch failed: the stored model goes back, the provider's session id stays. */
  function undoSwitch(why: string) {
    const p = pendingSwitch;
    if (!p) return;
    pendingSwitch = undefined;
    const cur = store.getSession(id)!;
    const moved = p.fromEngine !== cur.engine;
    store.updateSession(id, { model: p.from ?? null, ...(moved ? { engine: p.fromEngine, effort: p.fromEffort ?? null } : {}) });
    log('settings', { model: p.from ?? '', ...(moved ? { engine: p.fromEngine } : {}) });
    log('note', { text: `${p.to} did not answer (${why}). The model is back to ${moved ? `${p.fromEngine}:` : ''}${p.from ?? 'the default'}.` });
    dropEngine();
  }

  /** The next reply opens a new process (with the stored model and reasoning); the live one is closed. */
  function dropEngine() {
    engine = undefined;
    if (live) {
      const s = live;
      live = undefined;
      retire(s);
    }
  }

  const describe: DescribeModel = deps.describeModel ?? ((_e, m) => ({ listed: false, label: m }));

  // Keys already announced, so an edit does not read the whole log; after a restart the first miss reads it.
  const announced = new Map<string, string>();
  const remember = (key: string, agent: string) => { announced.set(key, agent); return agent; };
  /**
   * The key of the agent `owner` ('' is the main line, else the step) on `modelId`: its `agent_started` row is logged the first time (W1 D3, D4).
   * `n` and the colour follow start order over the scope: every peer session of a parallel run, else this session's rows of the same run.
   */
  function announce(owner: string, provider: string, modelId: string): string {
    const step = owner === '' ? undefined : owner;
    const key = `${runId}|${step}|${modelId}|${provider}`;
    const seen = announced.get(key);
    if (seen !== undefined) return seen;
    const started = (sid: string) => store.readLog(sid).filter((r) => r.type === 'agent_started');
    const first = started(id).find((r) => r.runId === runId && (r.data as { step?: string }).step === step && (runId !== undefined || ((r.data as { modelId?: string }).modelId === modelId && (r.data as { provider?: string }).provider === provider)));
    if (first) return remember(key, (first.data as { agent: string }).agent);
    const peers = deps.agents?.peers(id) ?? [id];
    // ponytail: a full readLog per peer per start; index the agent_started rows if a long parallel run makes this slow
    const scope = peers.length > 1 ? peers.flatMap((sid) => started(sid)) : started(id).filter((r) => r.runId === runId);
    const d = describe(provider, modelId, undefined);
    const slug = slugOf(modelId, d.listed ? d.label : undefined);
    const n = scope.filter((r) => (r.data as { slug?: string }).slug === slug).length + 1;
    const agent = `${slug}-${n}`;
    const style = deps.agents?.style();
    const look = style ? lookOf(style, slug, n, scope.length + 1) : undefined;
    log('agent_started', { agent, slug, name: look?.name ?? agent, provider, modelId, ...(step !== undefined ? { step } : {}), ...(look ? { colour: look.colour, cursor: look.cursor } : {}) }, runId);
    return remember(key, agent);
  }
  const agentOf = (a: string | undefined) => (a === undefined ? {} : { agent: a });
  /** W4 G12: the Remember tool's seam for one engine; `agent` and the run id are read when the tool is called and when its row is logged. */
  /** The main line's agent in a run (announced when the run started); none in plain chat. Never throws. */
  const mainAgent = (): string | undefined => { if (runId === undefined) return undefined; try { const m = mainLine(); return announce('', m.provider, m.modelId); } catch { return undefined; } };
  /** The main line's provider and model as announced: the session's model, else the provider's default, else the provider id. */
  const mainLine = () => {
    const cur = store.getSession(id)!;
    return { provider: cur.engine, modelId: cur.model ?? deps.agents?.defaultModel(cur.engine) ?? cur.engine };
  };
  // ponytail: two tracks in one cwd can edit the same file, so a range read here can be stale by the time the other write lands; W2 confirms against tool_result.
  /** A tool is about to run: an edit that passed the guard and was located is logged under its agent. Never throws into the engine. */
  function onBeforeTool(owner: string, tool: string, input: unknown, call?: string, track?: boolean, known?: string) {
    try {
      const e = editOf(cwd, dir, tool, input, editCap(store));
      if (!e) return;
      const main = mainLine();
      const agent = owner === ''
        ? announce('', main.provider, main.modelId)
        : known ?? (store.readLog(id).find((r) => r.type === 'agent_started' && r.runId === runId && (r.data as { step?: string }).step === owner)?.data as { agent?: string } | undefined)?.agent;
      if (agent === undefined) return;
      log('agent_edit', { agent, ...(owner === '' ? {} : { step: owner }), ...(track ? { track: owner } : {}), ...(call !== undefined ? { call } : {}), ...e }, runId);
    } catch { /* an edit row is a record; it never blocks the tool */ }
  }
  const limits = () => ({ tokens: readSetting(store, 'switchApprovalTokens'), usd: readSetting(store, 'switchApprovalUsd') });

  /**
   * The one place a model switch lands (the header and a run's model step): the stored model (and provider, when `provider` is another one),
   * its row and note, and the process retired. The conversation stays: the next reply opens the same session id on the new provider.
   */
  function applySwitch(from: string | undefined, to: string, label: string | undefined, provider?: string, o: SwitchOpts = {}) {
    const cur = store.getSession(id)!;
    const target = provider ?? cur.engine;
    const moving = target !== cur.engine;
    // A reasoning level the new provider does not list cannot be sent to it.
    const dropLevel = moving && !!cur.effort && !describeLevel(target, cur.effort).listed;
    // A switch the user (or a model step) made while the chat sat on a fallback ends the way back: the row says so.
    const fell = o.fellFrom !== undefined ? o.fellFrom : fellFromOf() ? null : undefined;
    store.updateSession(id, { model: to || null, ...(moving ? { engine: target } : {}), ...(dropLevel ? { effort: null } : {}) });
    log('settings', { model: to, ...(moving ? { engine: target } : {}), ...(dropLevel ? { effort: '' } : {}), ...(fell !== undefined ? { fellFrom: fell } : {}) });
    const where = moving ? ` on ${deps.providers?.facts(target)?.label ?? target}` : '';
    // Before the first message (or run) there is no conversation to carry over: the settings row is enough, no note (a fallback still says its words).
    const talked = o.words !== undefined || !!cur.engineSessionId || store.readLog(id).some((r) => r.type === 'message' && (r.data as { role?: string } | null)?.role === 'user');
    if (talked) log('note', { text: o.words ?? `Model set to ${to ? label ?? to : 'the default'}${where} from the next reply. The whole conversation goes to it as input.` }, runId);
    if (o.pending !== false) {
      const was = pendingSwitch ? pendingSwitch.from : from;
      const wasEngine = pendingSwitch ? pendingSwitch.fromEngine : cur.engine;
      const wasEffort = pendingSwitch ? pendingSwitch.fromEffort : cur.effort;
      pendingSwitch = (to || undefined) === was && target === wasEngine ? undefined : { from: was, to, fromEngine: wasEngine, fromEffort: wasEffort };
    }
    dropEngine();
    warm();   // the next message finds an engine open; warm() skips a busy or fenced chat and a provider that needs consent
  }

  /** The model the chat had before its first fallback (D2), from the newest `settings` row that says; it survives a restart. */
  function fellFromOf(): { provider: string; model: string; effort?: string } | undefined {
    for (const r of store.readLog(id).reverse()) {
      const d = r.type === 'settings' ? (r.data as { fellFrom?: unknown } | null) : null;
      if (d && 'fellFrom' in d) return (d.fellFrom as { provider: string; model: string; effort?: string } | null) ?? undefined;
    }
    return undefined;
  }
  /** The next reply call gets one try, not the table's: it is the primary again after a switch back, and a trigger falls back again at once. The engine reads it per call. */
  let tryOnce = false;
  const oneTryOpt = { oneTry: () => tryOnce };
  const fallback = deps.fallback ?? sharedFallback;

  // W34 goal (D5): the newest `goal` row is the goal. What the judge reads and the stall check compares lives here, per chat.
  const goalOf = (): string | undefined => {
    for (const r of store.readLog(id).reverse()) if (r.type === 'goal') return (r.data as { text?: string } | null)?.text || undefined;
    return undefined;
  };
  let goalCalls: GoalCall[] = [];   // `name: first 80 chars` of the tool calls since the last check, and how each ended
  let goalWrites = 0;             // Write and Edit calls; the print outside git
  let goalPrints: string[] = [];
  let goalRound = 0;
  let goalFails = 0;              // judge answers in a row that could not be read
  let goalSeq = 0;                // the log is read for facts from here
  let goalEnded = false;          // a done or blocked verdict ended the goal: wakes go on without the judge until a new goal or a user message
  const goalReset = () => { goalCalls = []; goalPrints = []; goalRound = 0; goalFails = 0; goalEnded = false; goalSeq = store.readLog(id).at(-1)?.seq ?? 0; };
  const goalSeen = (e: EngineEvent) => {
    if (e.type === 'tool_result') noteResult(goalCalls, e, redactText);
    if (e.type !== 'tool_call') return;
    if (e.tool === 'Write' || e.tool === 'Edit') goalWrites++;
    goalCalls.push({ ...(e.id !== undefined ? { id: e.id } : {}), tool: e.tool, text: `${e.tool}: ${JSON.stringify(e.input ?? '').slice(0, 80)}` });
    if (goalCalls.length > 40) goalCalls.shift();
  };
  const goalPack = (): GoalPack | undefined => {
    const m = (deps.agentTools?.loaded?.('goal') ?? []).map((x) => x.manifest as { order?: number } & Partial<GoalPack>).filter((x) => x && typeof x.judge === 'string' && typeof x.user === 'string' && typeof x.continue === 'string');
    return m.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0] as GoalPack | undefined;
  };
  /** The engine's done point: the judge reads the reply and the turn goes on with its words, or ends (undefined). Never in a playbook run. */
  const onDone = async (reply: string, signal: AbortSignal): Promise<string | undefined> => {
    if (run || goalEnded || deps.toResume?.(id)) return undefined;
    const goal = goalOf();
    if (!goal) return undefined;
    // A live background item does not skip the judge: a job that never ends (a runaway loop) would keep the goal run open with no check. The wake of
    // a job that does end starts its own turn, which is judged too; the rounds and the stall rule bound the checks.
    const rounds = readSetting(store, 'goal.rounds');
    const pause = (why: string) => { log('note', { text: `Goal paused: ${why}` }); return undefined; };
    if (rounds > 0 && goalRound >= rounds) {
      goalEnded = true;   // said once: a wake after this ends quietly, a message of the user starts the rounds anew
      return pause(`it used its ${rounds} ${rounds === 1 ? 'round' : 'rounds'}. Send a message to go on.`);
    }
    const pack = goalPack();
    if (!pack) return undefined;
    const calls = callLines(goalCalls);
    goalCalls = [];
    const fresh = store.readLog(id, goalSeq);
    goalSeq = fresh.at(-1)?.seq ?? goalSeq;
    const facts = factsOf(fresh);
    let res: Awaited<ReturnType<typeof judgeGoal>>;
    try {
      const judgeModel = readSetting(store, 'goal.judgeModel') || undefined;
      res = await judgeGoal({ goal, reply, calls, facts, pack, ask: (prompt) => askQuiet({ prompt, instructions: false, judge: true, ...(judgeModel ? { model: judgeModel } : {}) }, signal).then((r) => r.text) });
    } catch (e) {
      return signal.aborted ? undefined : pause(redactText(msg(e)));
    }
    if (signal.aborted) return undefined;
    goalRound++;
    if ('failed' in res) {
      if (++goalFails > 2) return pause("the judge's answers could not be read."); // spec D5: two unreadable answers count as continue, the third pauses
      res = { verdict: 'continue', missing: '' };
    } else goalFails = 0;
    const missing = oneLine(res.missing);
    log('goal_check', { verdict: res.verdict, missing, round: goalRound });
    if (res.verdict !== 'continue') { goalEnded = true; return undefined; }
    goalPrints.push(await fingerprint(cwd, { writes: goalWrites }));
    const stall = readSetting(store, 'goal.stall');
    if (stall > 0 && stalled(goalPrints, stall)) return pause(`nothing changed in the files over the last ${stall} checks.`);
    return continueText(pack, goal, missing);
  };
  let keepNow: string[] | undefined;
  const keep = () => (keepNow ??= keepList(cwd));
  const modelName = (m: { provider: string; model: string }) => `${m.model || 'the default model'} (${m.provider})`;

  const describeLevel: DescribeEffort = deps.describeEffort ?? ((_e, id) => ({ listed: false, label: id }));

  /** The one place a reasoning change lands (the header and a run's model step): no card, no cost; the next reply opens on the new level. */
  function applyEffort(to: string, label: string) {
    store.updateSession(id, { effort: to });
    log('settings', { effort: to });
    log('note', { text: `Reasoning set to ${label} from the next reply.` }, runId);
    dropEngine();
  }

  /** A run's model step with a reasoning: applied as the header does, unless the session is on it already. */
  function runReasoning(level: string) {
    const cur = store.getSession(id)!;
    if (level !== cur.effort) applyEffort(level, describeLevel(cur.engine, level).label);
  }

  // ponytail: a run's model step is never refused as busy or because another run is left detached; a detached run resumed later goes on with the model stored then.
  /** A run's model step: the same rules and card as the header's switch, asked inside the run (which waits on it). */
  async function runSwitch(name: string, step: string): Promise<SwitchOutcome> {
    const cur = store.getSession(id)!;
    const used = contextSize(store.readLog(id));
    const p = parseModel(name, cur.engine, checkEnv().installed, step);
    // A bad name (a resumed run has no start check) or a provider the session cannot move to now (removed, key gone, the other kind of conversation) is kept as it is.
    const why = 'error' in p ? p.error : providerRefusal(p.provider);
    if ('error' in p || why) {
      const label = cur.model ? describe(cur.engine, cur.model, used).label : 'the default model';
      log('note', { text: `${why} Kept ${label}: the steps after \`${step}\` run on it.` }, runId);
      return { to: 'kept', label };
    }
    const model = p.model;
    const moving = p.provider !== cur.engine;
    const d = describe(p.provider, model, used);
    if (!moving && (cur.model ?? '') === model) { chose = { model: name, label: d.label }; return { to: 'same', label: d.label }; }
    const c = switchCheck({
      busy: false, detached: false, hasSession: !!cur.engineSessionId, used, target: model, label: d.label,
      estimate: d.estimate, ...(d.source ? { source: d.source } : {}), limits: limits(),
    });
    if (c && 'ask' in c) {
      const a = await ask({ id: questionId(), kind: 'switch', prompt: c.ask.prompt, detail: `${c.ask.detail}\nAsked by the playbook's model block \`${step}\`.` });
      if (a === null) return { to: 'closed' };
      if (a === 'stop') return { to: 'stop' };
      if (a !== 'switch') {
        const label = cur.model ? describe(cur.engine, cur.model, used).label : 'the default model';
        log('note', { text: `Kept ${label}: the steps after \`${step}\` run on it.` }, runId);
        return { to: 'kept', label };
      }
    }
    applySwitch(cur.model, model, d.label, p.provider);
    chose = { model: name, label: d.label };
    return { to: 'switched', label: d.label };
  }

  /** Why the session cannot move to `provider` (spec 9.3, 10.2), before anything is opened: not installed or no key. None = it can. */
  function providerRefusal(provider: string): string | undefined {
    const cur = store.getSession(id)!;
    if (provider === cur.engine) return undefined;
    const env = checkEnv();
    if (!env.installed(provider)) return missingProviderWords(provider);
    const to = env.facts(provider);
    return to?.key === 'missing' ? noKeyWords(to) : undefined;
  }

  // W34 roles (spec D8): what a role runs on now. Undefined: no model for it (the caller does what it did before), or the words said why the chat's model is used (once per chat).
  const roleWords = new Set<string>();
  const roleList = () => rolesOf({ list: <T,>(k: string) => (deps.agentTools?.loaded?.(k) ?? []) as unknown as T[] });
  const roleMap = (): RoleMap => readSetting(store, 'roles.map');
  function roleRun(role: string | undefined) {
    if (!role) return undefined;
    const r = roleModel(role, { map: roleMap(), chat: store.getSession(id)!.engine, installed: checkEnv().installed, usable: providerRefusal, cooling: fallback.cooling }, roleList().find((x) => x.id === role)?.label);
    if (r && 'words' in r) {
      if (!roleWords.has(r.words)) { roleWords.add(r.words); log('note', { text: r.words }, runId); }
      return undefined;
    }
    return r;
  }
  const roleUse = (use: string) => roleRun(roleFor(roleList(), use));
  /** The role ids the agent may name, when the map has a model for a listed role; undefined (nothing offered) otherwise. */
  const rolesOffered = () => (rolesLine(roleList(), roleMap()) ? roleList().map((r) => r.id) : undefined);
  const onRole = (r: { provider: string; model: string }) => `${r.provider}:${r.model}`;

  /** What the run-start checks read: the installed providers, and the session's provider list when the host has one. */
  const checkEnv = (): CheckEnv => {
    const engine = store.getSession(id)!.engine;
    return {
      installed: deps.providers?.installed ?? ((p) => p === engine),
      facts: deps.providers?.facts ?? (() => undefined),
      ...(deps.describeModel ? { listed: (p: string, m: string) => describe(p, m, undefined).listed } : {}),
    };
  };

  /** The six checks of spec 10.2, before trust and spend: the first that fails is the refusal. */
  function refuseRun(w: Workflow, resolveBlock: (name: string) => Workflow | undefined): Ack | undefined {
    const cur = store.getSession(id)!;
    const why = runChecks(checkEnv(), { provider: cur.engine, model: cur.model ?? undefined }, w, resolveBlock);
    return why ? bad(why) : undefined;
  }

  /** The receipt's models with the provider's label for each, as the header shows it. */
  function labelled(r: Receipt, rid?: string): Receipt {
    const extra = rid !== undefined && deps.memory ? memoryCounts(store.readLog(id).filter((x) => x.runId === rid)) : undefined;
    const out = extra ? { ...r, counts: { ...r.counts, ...extra } } : r;
    if (!out.models) return out;
    const engine = store.getSession(id)!.engine;
    return { ...out, models: out.models.map((m) => ({ ...m, label: describe(engine, m.model, undefined).label })) };
  }

  /** A `trust` question that must be answered yes; a no (or a stop) leaves a note and throws its words. */
  async function mustSayYes(q: { detail: string; prompt: string; refused: string; stopped: string }) {
    const a = await ask({ id: questionId(), kind: 'trust', detail: q.detail, prompt: q.prompt });
    if (a === null || !/^(y|yes)$/i.test(a)) {
      const error = stopping ? q.stopped : q.refused;
      log('note', { text: error });
      throw new Error(error);
    }
  }

  /** Spec 7.8: the provider's consent question, when its current address has no yes yet. A yes records it; a no (or a stop) throws its words and nothing is sent. */
  async function askConsent(provider: string) {
    // The question is read again after every answer: a yes counts only for the address it showed, so a changed address asks about the new one.
    for (let c = deps.consent?.(provider); c; c = deps.consent?.(provider)) {
      await mustSayYes(c);
      if (c.grant() !== false) return;
    }
  }

  /** Before a request of `provider` starts: its consent (the session's own provider and a subagent's alike). */
  const allowProvider = askConsent;

  /**
   * The conversation id is kept as soon as the engine saved a reply with a tool call in it, not only when the turn ends: a hard kill in the
   * first turn then leaves a chat that reopens its conversation, so the cut call comes back answered as interrupted (W48 final review
   * non-blocking 1, found by the park-kill test).
   */
  function keepConversation(): void {
    if (live?.holdsSpend?.() && !store.getSession(id)!.engineSessionId) store.updateSession(id, { engineSessionId: live.sessionId });
  }

  /**
   * The shell of this chat, stored at its first open: a reopen must not swap the shell tool under a history full of the other one's calls. A chat
   * from before this was stored is a PowerShell chat when it has a conversation.
   */
  function chatShell(): 'powershell' | 'bash' {
    const row = store.getSession(id)!;
    if (row.shell) return row.shell;
    const shell = row.engineSessionId ? 'powershell' : readSetting(store, 'shell.windows');
    store.setShell(id, shell);
    return shell;
  }

  /** `cut`: the first open after an edit. */
  async function openEngine(cut = false): Promise<EngineSession | undefined> {
    cancelOpen = false;
    await allowProvider(store.getSession(id)!.engine);
    await retiring;
    if (cancelOpen || stopping) return undefined;
    const sid = store.getSession(id)!.engineSessionId;
    // A new session counts from 0; a resumed one from the total stored for its id, and without one (a session
    // from before the cost table) its first reply's cost is unknown.
    const base = sid ? store.getEngineTotal(sid) : 0;
    const models = sid ? store.getEngineModels(sid) : undefined;
    baseUnknown = base === undefined;
    // A chat's own engine gets the guidance and the tools; a parallel task's never does (a task does not fan out again).
    const tools = deps.agentTools && !deps.parallel?.fenced(id) ? deps.agentTools : undefined;
    // SessionStart hooks (W24): once per engine open, `startup` the first time and `resume` after (a model switch, a dropped engine); their text joins the guidance.
    const startAnswer = hookRun('SessionStart', { source: engineStarted ? 'resume' : 'startup' });
    engineStarted = true;
    const startText = startAnswer ? (await startAnswer).context : undefined;
    const rules = deps.projectRules?.(cwd, 'chat');
    rulesSha = rules?.sha;
    const guidance = [tools?.guidance(store.getSession(id)!.engine), startText, rules?.text].filter(Boolean).join('\n\n');
    const ruleIds = rules?.ids.join(', ') ?? '';
    if (ruleIds && ruleIds !== notedRules) log('note', { text: `Project rules for this chat: ${ruleIds} (from .reins/rules.json).` });
    notedRules = ruleIds;
    if (rules?.error && rules.error !== notedBad) log('note', { text: `.reins/rules.json was not used: ${rules.error}` });
    notedBad = rules?.error ?? '';
    // The memory files (W14): a chat and a task read them once, here; a task never moves old preferences and has no tool.
    const files = deps.memoryFiles;
    const fenced = !!deps.parallel?.fenced(id);
    const moved = files && !fenced ? await files.move(cwd).catch(() => undefined) : undefined;
    const block = files?.block(cwd);
    // The chat's tools (W26): the loader and the memory tool go in the tool list; the rest are loadable (`reins_find`). The counts line says what is installed, once, here,
    // in the slot the skills line had, so a memory save does not re-cache it and the tool list never changes.
    const ids = rolesOffered();   // W34: with a role map the tools take role, model and why; with none they are as they were
    const specs = roleSpecs(AGENT_TOOL_SPECS.filter((t) => (t.name === 'reins_memory' ? !!files && !fenced : !!tools)), ids ?? [], ids ? rolesLine(roleList(), roleMap()) : '');
    const agentSpecs = specs.filter((t) => FIXED_TOOLS.has(t.name));
    // W32: the tool mods' tools are loadable too, with their trigger words for the finder; a pin puts one in the tool list.
    loadable = [...specs.filter((t) => !FIXED_TOOLS.has(t.name)), ...(tools ? (deps.agentTools?.tools?.() ?? []).map((t) => ({ ...t.spec, ...(t.triggers ? { triggers: [...t.triggers] } : {}) })) : [])];
    offered = new Set(agentSpecs.map((t) => t.name));
    mark('skills wait');
    await tools?.ready?.(cwd);   // the skill index is built off this path (and at chat open); the counts line below reads it
    mark('skills ready');
    // W52: one list taken here feeds the counts line, the names block, the pins and the fit of every message (no disk read on a message; each playbook file is listed once per open).
    // ponytail: an item added mid-chat shows from the next open; reins_find sees it at once.
    catalog = tools ? items(findCtx()) : [];
    // A row with a count given is not listed again (`??` in countsLine); MCP is counted by servers.
    const counts = tools ? countsLine(findCtx(), { ...Object.fromEntries(SOURCES.map((r) => [r.kind, catalog.filter((i) => i.kind === r.kind).length])), mcp: tools.mcpLabels() }) : '';
    // Pins (W27): read here only, so the tool list and the start text are the same all chat. A spec joins the tool list, a text joins the counts slot; a pin that is not there now gets a note.
    const pinSpecs: AgentToolSpec[] = [];
    const pinTexts: string[] = [];
    if (tools) {
      const ctx = findCtx(undefined, AGENTS_MAX);   // a pinned skill sits in every request, so it gets less room than a loaded one
      for (const pid of readSetting(store, 'loader.pinned')) {
        const r = resolve(ctx, pid, catalog);
        try {
          if ('error' in r) throw new Refuse('');
          const got = await pinOf(ctx, r.item);
          loaded.add(r.item.id);
          if ('spec' in got) { if (!agentSpecs.some((t) => t.name === got.spec.name)) pinSpecs.push(got.spec); } else pinTexts.push(got.text);
        } catch (e) {
          log('note', { text: e instanceof Refuse && e.message ? e.message : `Pinned ${pid} is not available now; find it with reins_find.` });
        }
      }
    }
    // The work rules go to every open (a task needs them even without the agent tools); an engine with its own prompt ignores them.
    const workRules = deps.workRules?.(store.getSession(id)!.engine);
    if (moved) log('note', { text: moved });
    for (const text of block?.skipped ?? []) log('note', { text });
    const cuts = sid ? cutsOf(store.readLog(id)) : [];
    const s = await getEngine().open({
      cwd, ...(sid ? { sessionId: sid } : {}), windowsShell: chatShell(),
      ...(cuts.length ? { cuts } : {}),
      mark: () => lastMessage,
      ...(guidance ? { guidance } : {}),
      ...(workRules ? { workRules } : {}),
      ...(counts || pinTexts.length ? { skills: [counts, namesBlock(catalog), ...pinTexts].filter(Boolean).join('\n\n') } : {}),
      ...(block?.text ? { memory: block.text } : {}),
      // A chat's own tools: reins_memory only with the memory files, the loader only with `deps.agentTools`. The backend's tools come with the engine's `hostConfig`, so a memory chat gets the callback too.
      ...(tools || (!fenced && (files || deps.memory)) ? { onAgentTool: agentCall } : {}),
      ...(tools ? { known: (n: string) => knownItem(n) !== undefined, itemOf, onUnload: (ids: string[]) => ids.forEach((i) => loaded.delete(i)) } : {}),
      ...(agentSpecs.length || pinSpecs.length ? { agentTools: [...agentSpecs, ...pinSpecs] } : {}),
      ...(base !== undefined ? { costBase: base } : {}),
      ...(models ? { costBaseByModel: models } : {}),
      ...oneTryOpt,
      onDone, keep,
      policy: () => fence(withBgGuards(run?.policy() ?? PLAIN)),
      // The first tool batch of a plain message waits for its restore point (none on a run or when the point is done); the note comes only when that wait passes 1 s.
      beforeTools: async () => {
        const t = pointTake?.();
        if (!t) return;
        const slow = setTimeout(() => log('note', { text: 'Taking a restore point of the folder first.', wait: true }, runId), 1000);
        await t.finally(() => clearTimeout(slow));
      },
      pendingCards: () => (run ? run.takeCards() : takeQueue()),
      // W56: not on the final answer (that costs a round, the same as a wake), and not into a run's step.
      hostNotes: (final) => (final || run ? [] : deps.endedWork?.(id) ?? []),
      // The run borrows this session, so its USD room is read here live; the chat limit's room joins it (the less of the two) while the chat holds the job.
      usdRoom: () => {
        const own = run?.usdRoom();
        const chat = chatRoom();   // already less the debit
        return own === undefined ? chat : chat === undefined ? own - debit : Math.min(own - debit, chat);
      },
    });
    live = s;
    opened++;
    memFresh = !sid || cut;   // after an edit the memory text may have been in the replaced part
    return cancelOpen || stopping ? undefined : s;
  }
  /** Retires an engine that was made for another address than the provider has now; the next use opens a new one, which asks first. */
  function dropIfStale() {
    if (!engine || opening) return;
    const { engine: provider, model } = store.getSession(id)!;
    if ((deps.origin && deps.origin(provider) !== openedFor) || (deps.generation && deps.generation(provider) !== openedGen) || deps.priced?.(provider, model ?? undefined) !== openedPriced) dropEngine();
    // W38: a rules file made, edited or deleted since the last open goes into the next open's system prompt.
    if (!live || !deps.projectRules) return;
    const now = deps.projectRules(cwd, 'chat');
    if (now.sha === rulesSha) return;
    const ids = now.ids.join(', ');
    if (ids) log('note', { text: `Project rules changed: ${ids} now apply to this chat.` });
    else if (notedRules) log('note', { text: 'Project rules changed: none apply to this chat now.' });
    notedRules = ids;   // said here, so the open does not say it again
    dropEngine();
  }
  // W33: the files of background helpers that run now, by item id. The chat's own policy guards them (the forms siblings get).
  const bgFiles = new Map<string, Array<[glob: string, name: string]>>();
  const bgWork = new Set<Promise<void>>();
  /** Closing the chat stops its background items, shell and helpers (a Stop of the chat does not). A `close` stop gives no wake. */
  const stopBg = () => { const bg = deps.background?.forChat(id); for (const b of bg?.list() ?? []) if (b.state === 'running') bg!.stop(b.id, 'close'); };
  const outDirOf = () => path.join(dir, 'conversations', `${lent.sessionId}.out`);
  const withBgGuards = (p: Policy): Policy => {
    if (!bgFiles.size) return p;
    const owned = [...bgFiles.values()].flat();
    return { ...p, guards: [...p.guards, ...owned.map(([g]) => g)], owners: { ...p.owners, ...Object.fromEntries(owned) } };
  };
  /** A parallel run's session writes only inside its folder; any other session keeps its policy object as it is. */
  const fence = (p: Policy): Policy => {
    const q = deps.parallel?.fenced(id) ? { ...p, inside: true as const } : p;
    if (!fenceOn()) return q;
    const words = (deps.parallel?.approve?.(id) === 'fence' ? DENY_OFF : DENY_CHAT).slice(2);   // 'n <words>'
    if (autoOn()) return { ...q, shellCheck: (c: string, tool: string) => (gitSafe(c, cwd, dir, shellOf(tool)) ? undefined : DENY_BRANCH.slice(2)) };
    return { ...q, shellCheck: (c: string, tool: string) => (shellOk(c, cwd, dir, fenceExtra(), shellOf(tool)) || gitSaveOk(c, (p) => shellOk(p, cwd, dir, fenceExtra(), shellOf(tool)), shellOf(tool)) ? undefined : denyFor(c, words, cwd, dir, shellOf(tool)).replace(/^n /, '')) };
  };
  /** Refuses a new model call once the parallel run's cap is reached (not in `call()`: a refusal after a compaction would drop its cost from the turn's sum). */
  const capCheck = (): Promise<void> | undefined => {
    const w = deps.parallel?.capWords(id);
    if (w) throw new Error(w);
    // No question: undefined, not a promise, so a caller that does not await it keeps its timing (a Stop that lands while the engine opens).
    const left = chatLeft();
    return left === undefined || left > USD_EPSILON ? undefined : askCap();
  };
  const askCap = async () => {
    for (;;) {
      const left = chatLeft();
      if (left === undefined || left > USD_EPSILON) return;
      const cap = chatCap();
      const spent = cap - left;
      const a = await ask({
        id: questionId(), kind: 'usd', prompt: 'allow $<amount> more / stop',
        detail: `This chat has spent $${(spent - bgHeld()).toFixed(2)} of its $${cap.toFixed(2)} limit${bgHeld() > 0 ? ` and keeps $${bgHeld().toFixed(2)} for its background helpers` : ''}, so Reins paused before the next AI call.`,
      });
      const ans = a === null ? undefined : parseAnswer('usd', a);   // no answer is a stop
      if (ans?.t === 'allowUsd') {
        // N more from now, as the run's own "allow more" (an overshoot is counted: $2.40 spent of $2.00, allow $1, leaves $1).
        log('settings', { capUsd: Math.round((Math.max(cap, spent) + ans.usd) * 1e6) / 1e6 });
        return;
      }
      if (ans?.t === 'invalid') { io.say(ans.hint); continue; }
      if (run) void run.stop();   // before the throw, so the run does not follow with its own resume / stop question
      throw new Error(`Stopped at this chat's $${cap.toFixed(2)} limit. Send a message and answer allow $<amount> more to go on.`);
    }
  };
  /** The chat's own dollar limit: the newest `settings` row's `capUsd`, else the setting. 0 is none. */
  const chatCap = (): number => {
    const row = store.readLog(id).reverse().find((r) => r.type === 'settings' && typeof (r.data as { capUsd?: unknown } | null)?.capUsd === 'number');
    return row ? (row.data as { capUsd: number }).capUsd : readSetting(store, 'chatCapUsd');
  };
  /** Held by the chat limit: not a parallel task (its run's cap), and not a run that carries its own USD budget (the user wrote that one). */
  const chatHeld = () => !deps.parallel?.fenced(id) && (run === undefined || ownUsd === undefined);
  /** The money given to each background helper set. It counts while the set's item runs; the end of the item, however it comes, gives it back and books the real cost. */
  const bgMoney = new Map<string, number>();
  const bgHeld = () => (bgMoney.size ? deps.background!.forChat(id).list().reduce((n, b) => n + (b.state === 'running' ? bgMoney.get(b.id) ?? 0 : 0), 0) : 0);
  /** What the chat limit has left: less what is spent, what this turn's helpers spent (not in the log yet), and what running background helpers may still spend. */
  // ponytail: reads the whole log per call; keep a running sum if long chats make it slow.
  const chatLeft = (): number | undefined => {
    const cap = chatHeld() ? chatCap() : 0;
    return cap > 0 ? cap - spentOf(store.readLog(id)).usd - debit - bgHeld() : undefined;
  };
  const spendUnknown = () => helpersUnknown || spentOf(store.readLog(id)).unknown;
  /** What Reins' own loop gets between model calls: only with a known spend and a priced model, else the loop would refuse by its own rules (no price, spend unknown). */
  const chatRoom = (): number | undefined => {
    const left = chatLeft();
    const spent = spentOf(store.readLog(id));
    if (left === undefined || (spent.unknown && !spent.onlyCrash)) return undefined;
    const cur = store.getSession(id)!;
    return deps.priced?.(cur.engine, cur.model ?? undefined) === true ? left : undefined;
  };
  const ensureEngine = (warming = false): Promise<EngineSession | undefined> => {
    if (!warming) turned = true;
    if (recut) return track(reopen());
    dropIfStale();
    return opening ?? (live ? Promise.resolve(live) : track(openEngine()));
  };
  const track = (p: Promise<EngineSession | undefined>) => {
    const mine: Promise<EngineSession | undefined> = p.finally(() => { if (opening === mine) opening = undefined; });
    return (opening = mine);
  };
  /**
   * W57: the engine that is live, or still opening, read the history from before the edit. It goes, and the next one reads the cuts. Done here,
   * not in the edited turn, so a turn that never starts (Stop while it waits for a slot) cannot leave it in use.
   */
  const reopen = (): Promise<EngineSession | undefined> => {
    recut = false;
    cancelOpen = false;
    const old = opening;
    return (async () => {
      await old?.catch(() => {});
      if (cancelOpen || stopping) { recut = true; return undefined; }
      dropEngine();
      loaded.clear();
      try { return await openEngine(true); } finally { if (!live) recut = true; }
    })();
  };

  /** Spec 5: starts the engine before the first message, with no turn and no question; a skip is no error, and a failed open is left for the message to show. */
  function warm(): Ack {
    if (!closed && !closingP && !deps.parallel?.fenced(id)) deps.mcp?.open(cwd);   // the servers start as the chat opens, so the start overlaps the typing
    if (busy || closed || closingP || live || opening || deps.parallel?.fenced(id)) return OK;
    const provider = store.getSession(id)!.engine;
    if (deps.consent?.(provider)) return OK;
    turned = false;
    void ensureEngine(true).catch(() => {});
    return OK;
  }
  /** Drops a warm engine that no use has asked for; a used one stays. */
  async function coolIfUnused() {
    if (turned || busy) return;
    await opening?.catch(() => {});
    if (!turned && !busy) dropEngine();
  }

  /** A subagent never asks the user itself (Hermes): its tool request is a card on the parent run, titled with it, or refused by the setting. */
  function subagentApprove(title: string, r: ToolRequest, owner?: string): Promise<Decision> {
    if (readSetting(store, 'subagentApprovals') === 'deny') {
      log('note', { text: `Denied ${r.tool} for ${title}: subagent approvals are set to deny.` }, runId);
      return Promise.resolve({ behavior: 'deny', message: 'Denied by Reins: subagent approvals are set to deny. Carry on without this tool.' });
    }
    return askTool(toolIo(r), r, title, undefined, owner);
  }

  // ponytail: the subagent runs on its block's model, else the session's; its guard refusals count in the receipt but not on its chip (run `refusal` rows are not in the session log, :43).
  /** A subagent's own engine (D): its model, its own hook server, and its text, reasoning and tools kept as engine rows with its `step` (never usage or cost: they measure the parent's context). */
  async function openSubagent(o: SubagentOpen, kit?: ReviewKit, calls = callsOf(() => 'step', true)): Promise<SubagentOpened> {
    await capCheck();
    const cur = store.getSession(id)!;
    // The step's `provider:model`, on its own provider; a provider that is gone, has no key or cannot take the step pauses the step with the words.
    // W34 (D8): the step's own `model` first, else its role (or its kind's default role) when that role has a model now; else the chat's.
    const kindRole = o.kind ? (deps.agentTools?.loaded?.('step') ?? []).find((m) => (m.manifest as { provides?: { steps?: string[] } }).provides?.steps?.includes(o.kind!))?.manifest as { defaultRole?: string } | undefined : undefined;
    const roleId = o.role ?? kindRole?.defaultRole;
    const byRole = o.model ? undefined : roleRun(roleId);
    const r = resolveSubagent(checkEnv(), { provider: cur.engine, model: cur.model ?? undefined, effort: cur.effort ?? undefined }, byRole ? { ...o, model: onRole(byRole), ...(o.reasoning === undefined && byRole.effort ? { reasoning: byRole.effort } : {}) } : o);
    if ('error' in r) throw new Error(r.error);
    const { provider, model } = r;
    await allowProvider(provider);
    if (stopping) throw new Error('The session was stopped before the subagent started.');
    const title = `Subagent ${o.title} (\`${shownStep(o.step)}\`)`;
    let started: string | undefined; // the agent this step announced below; an edit reads it, never the log
    // W66: a helper or a step looks things up in the project's memory and saves there, as the chat does. Not in a parallel task: its chat may not either.
    const memTools = new Set<string>();
    const withMem = !kit && !!deps.memory && !deps.parallel?.fenced(id);
    const e = deps.makeEngine({
      provider,
      ...(model ? { model } : {}), ...(r.effort ? { effort: r.effort } : {}),
      // A track's own requests are asked like the main run's.
      // Every question of this session belongs to its step (a track's key): it closes when this session's turn ends, not when another line's does.
      onApprove: (x) => (x.human ? askTool(io, x, o.asks ?? title, undefined, o.step) : x.agent !== undefined && memTools.has(x.agent) ? Promise.resolve({ behavior: 'allow' as const }) : kit ? kit.approve(x) : o.asks ? askTool(toolIo(x), x, o.asks, undefined, o.step) : subagentApprove(title, x, o.step)),
      // usage, cost, compacted and hook measure or note the parent's context, so they stay out; the rest is kept under the step
      onLive: (ev) => {
        if (KEPT.has(ev.type)) { const plain = plainOf(provider, ev); log('engine', { ...ev, step: o.step, ...plain }, runId); }
        if (ev.type === 'tool_call') deps.memory?.noteTool({ tool: ev.tool, ...(started !== undefined ? { agent: started } : {}), step: o.step, log: memLog });
      },
      beforeTool: (tool, input, call) => onBeforeTool(o.step, tool, input, call, o.asks !== undefined, started),
      // The rules and hooks first (a block there wins), then a kit's own allow list.
      ...(kit ? { preTool: async (...a: Parameters<typeof kit.preTool>) => {
        const first = await hookMembers().preTool?.(...a);
        return typeof first === 'string' ? first : (await kit.preTool(...a)) ?? first;
      } } : hookMembers()),
      ...(kit?.hostConfig ? { hostConfig: kit.hostConfig } : deps.memory ? { hostConfig: async (host: string) => {
        const cfg = await deps.memory!.hostConfig(host, cwd, withMem ? undefined : { tools: 'off' });
        if (withMem) for (const t of cfg?.tools ?? []) memTools.add(t.name);
        return cfg;
      } } : {}),
      ...calls,
    });
    const { step: _s, title: _t, asks: _a, reasoning: _r, model: _m, role: _ro, kind: _k, ...rest } = o;
    // A track on Reins' own loop reads its room before every call (`usdRoom`), so a re-share reopens nothing and it takes no cap for its process.
    const live = o.usdRoom !== undefined;
    const { maxUsd: _c, ...noCap } = rest;
    const s = await e.open({
      ...(live ? noCap : rest), ...((o.model || byRole) && model ? { model } : {}), cwd, windowsShell: chatShell(), pendingCards: o.pendingCards ?? (() => []), policy: () => fence(o.policy()),
      ...(kit ? { onAgentTool: kit.call, agentTools: kit.specs, itemOf } : withMem ? { onAgentTool: async (name: string, args: unknown) => (memTools.has(name) ? callBackend(name, args) : NOT_APPROVED_WORDS) } : {}),
    });
    try { started = announce(o.step, provider, model ?? deps.agents?.defaultModel(provider) ?? provider); } catch { /* a record; it never blocks the run */ }
    let memFirst = true;
    const session: EngineSession = {
      sessionId: s.sessionId,
      async turn(text) {
        await capCheck(); // a track keeps this session across turns
        let sent = text;
        if (deps.memory && !kit) {
          const m = await withMemory({ sessionId: id, cwd, owner: o.step, ...(started !== undefined ? { agent: started } : {}), ...(runId !== undefined ? { runId } : {}), step: o.step, ...(o.asks !== undefined ? { track: o.step } : {}), text, fresh: memFirst });
          memFirst = false;
          if (m === undefined) throw new Error('The session was stopped before the reply was sent.');
          sent = m;
        }
        turnBegan(o.step); // ask() takes this owner's tool questions only while its turn is open
        try { return await s.turn(sent); } finally { turnEnded(o.step); }
      },
      interrupt: () => s.interrupt(),
      skillMax: () => s.skillMax?.(),
      events: s.events,
      close: () => s.close(),
    };
    // The label is what the row and the chip show: with a role it reads "role · model".
    return { session, ...(model ? { model, label: `${byRole ? `${roleId} · ` : ''}${describe(provider, model, undefined).label}` } : {}), ...(byRole ? { role: roleId! } : {}), ...(live ? { cap: 'live' as const } : {}) };
  }

  /** One engine call (a reply or a compaction): the process, the cost total, the unknown-cost note, a failed switch. */
  async function call(f: (s: EngineSession) => Promise<TurnResult>, holdTotal = false): Promise<TurnResult> {
    notSent = false;
    // A running engine was opened under an earlier yes: the yes is looked up again for the CURRENT address on every call (a revoke, or a
    // changed address, asks again). A closed engine asks when it opens.
    dropIfStale();
    if (live) await askConsent(store.getSession(id)!.engine);
    const s = await ensureEngine();
    if (!s) { notSent = true; return { text: '', events: [] }; }
    let res: TurnResult;
    turnBegan('');
    try {
      res = await f(s);
    } catch (e) {
      // The engine wrote something a reopen reads (a call that failed after the provider began to answer may have been paid): the session keeps
      // the id, so the next message opens that conversation and consults its spend, never a fresh one.
      if (s.holdsSpend?.() && !store.getSession(id)!.engineSessionId) store.updateSession(id, { engineSessionId: s.sessionId });
      markDead(msg(e), !!fallbackWhy(e) && readSetting(store, 'fallback.models').length > 0);
      if (e instanceof ProviderChanged) dropEngine(); // its manifest is old: the next reply makes a new engine from the installed one
      undoSwitch(msg(e));
      throw e;
    } finally {
      turnEnded('');
    }
    if (res.total !== undefined && !holdTotal) store.putEngineTotal(s.sessionId, res.total, res.totals);
    // ponytail: a session from before the cost table shows its first reply's cost as unknown; a switch to Default has no price, so with a context it asks with the switch card.
    if (baseUnknown && res.total !== undefined) {
      baseUnknown = false;
      if (res.cost === undefined) log('note', { text: "This reply's cost is not known: the session began before Reins kept the provider's running total. Later replies are counted." });
    }
    const err = res.events?.find((e) => e.type === 'error');
    if (err && err.type === 'error') markDead(err.message);
    // An engine that wrote nothing and said nothing (a stop before the first reply) has no conversation to reopen: its id would make every later open fail.
    else if ((s.holdsSpend?.() !== false || res.text) && !store.getSession(id)!.engineSessionId) store.updateSession(id, { engineSessionId: s.sessionId });
    if (pendingSwitch) {
      if (res.isError) undoSwitch(res.text || err?.message || 'the reply was an error');
      else if (!err) pendingSwitch = undefined;
    }
    return res;
  }

  const compactCall = (s: EngineSession) => s.compact!();
  // A playbook's saved files are shown as a copy in the tmp dir (outside every Reins home and the project, so the shell does not refuse the path). One copy per playbook per chat, made when the files are first shown.
  // The dir is private to this chat and user (mkdtemp makes it 0700 with a name nobody can guess or pre-create), made on the first copy and removed on close.
  let workDir: string | undefined;
  const workCopies = new Map<string, string[]>();
  // Descriptors, not a spread: a spread would read the `steps` getter, which parses the file.
  const withWork = (list: Array<Playbook & { path: string }>) => list.map((p) => !p.files?.length ? p : Object.defineProperties({} as typeof p, {
    ...Object.getOwnPropertyDescriptors(p),
    files: { enumerable: true, get: () => {
      let c = workCopies.get(p.id);
      if (!c) workCopies.set(p.id, c = (() => { try { return copyFilesTo(p.path, path.join(workDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'reins-playbooks-')), p.id)); } catch { return []; } })());   // a failed copy shows no files, never a path the shell refuses
      return c;
    } },
  }));
  // The loader's memory of this chat (W26). ponytail: kept for the life of this session object, not rebuilt from the log; a reopen of the chat after a restart may mark, suggest or ask to load an item once more.
  const loaded = new Set<string>();
  /** The installed items taken at open (W52): the names block and the fit of each message read this list. */
  let catalog: Item[] = [];
  /** The message that starts this plain turn was written by Reins, not the user: no suggestions on it. */
  let reinsWrote = false;
  /** The skills the user attached to the message that starts the next plain turn; taken by that turn (`turnWithAutoCompress`). */
  let attach: Skill[] = [];

  /** Compresses first when the known context is at or over autoCompressAt of the window; the reply's cost then includes the compaction's. */
  // ponytail: the window is the stream's (the usage row's); the compaction's cost is added to the reply it preceded.
  async function turnWithAutoCompress(text: string, media?: Media[]): Promise<TurnResult> {
    beforeTurn();
    try {
      return await turnReply(text, media);
    } finally {
      tryOnce = false;
    }
  }

  /** Before a new turn (a goal continue stays inside the turn, so never comes here): back to the model the chat fell from when its cooldown has passed, or off a model that is cooling now (D2). */
  function beforeTurn() {
    const list = readSetting(store, 'fallback.models');
    const f = fellFromOf();
    if (f && fallback.due({ provider: f.provider, model: f.model }) && !providerRefusal(f.provider)) {
      const cur = store.getSession(id)!;
      applySwitch(cur.model ?? undefined, f.model, undefined, f.provider, { words: fallback.backWords({ provider: f.provider, model: f.model }), fellFrom: null, pending: false });
      if (f.effort) applyEffort(f.effort, describeLevel(f.provider, f.effort).label);
      tryOnce = true;
    } else if (list.length) {
      const cur = mainLine();
      // ponytail: another chat armed this, so the reason is not known here; it reads as a usage limit.
      if (fallback.cooling(cur.provider, cur.modelId)) moveOn(cur, 'limit', undefined, list);
    }
  }

  /** Moves the chat to the next fallback entry. The first move also logs `fellFrom`: the user's model, provider and level. undefined when nothing was picked. */
  function moveOn(cur: { provider: string; modelId: string }, why: 'limit' | 'rate' | 'overloaded', resetMs: number | undefined, list: string[]) {
    const was = fellFromOf();
    const row = store.getSession(id)!;
    const picked = fallback.pick({ provider: cur.provider, model: cur.modelId }, why, resetMs, !was, list, (p) => !providerRefusal(p));
    if (!picked) return undefined;
    const fellFrom = was ?? { provider: row.engine, model: row.model ?? '', ...(row.effort ? { effort: row.effort } : {}) };
    applySwitch(row.model ?? undefined, picked.model, undefined, picked.provider, { words: picked.words, fellFrom, pending: false });
    return picked;
  }

  async function turnReply(text: string, media?: Media[]): Promise<TurnResult> {
    const held = capCheck();
    if (held) await held;   // awaited only when it asked: `await undefined` would give a Stop a turn to land before the engine's opening is marked
    const s = await ensureEngine(); // the check needs s.compact
    mark('engine open');
    if (!s) { notSent = true; return { text: '', events: [] }; } // a Stop landed while the engine opened
    let pre: TurnResult | undefined;
    let spent: Paid | undefined;   // what failed calls of this turn paid, when a fallback model went on
    let engines = opened; // the engine the compaction ran on
    if (s.compact) {
      const rows = store.readLog(id);
      const used = contextSize(rows);
      const w = contextWindow(rows);
      const at = readSetting(store, 'autoCompressAt');
      if (at < 1 && used !== undefined && w !== undefined && used >= w * at) {
        const pct = Math.round(at * 100);
        if (stillOverAfterCompaction(rows, w * at)) {
          log('note', { text: `The context is still at or over ${pct}% of the window after compressing, so Reins does not compress again before this reply.` }, runId);
        } else {
          log('note', { text: `The context, ${used.toLocaleString('en-US')} tokens, is at or over ${pct}% of the ${w.toLocaleString('en-US')}-token window: compressing before the next reply.` }, runId);
          try { pre = await call(compactCall, true); } catch (e) {
            // A limit met while compressing: the message goes to the next fallback model with the chat as it is; that model's own overflow compresses it if it must.
            const why = fallbackWhy(e);
            const list = why ? readSetting(store, 'fallback.models') : [];
            if (!why || !list.length || !moveOn(mainLine(), why, (e as { resetMs?: number }).resetMs ?? resetMsOf(e), list)) throw e;
            const paid = (e as { paid?: Paid } | null)?.paid;
            if (paid && run) spent = paid;
            else if (paid && (paid.cost !== undefined || paid.unknownCost)) log('turn_ended', { text: '', by: 'cost', ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(paid.unknownCost ? { unknown: true } : {}) });
            if (paid?.total !== undefined) store.putEngineTotal(s.sessionId, paid.total, paid.totals);
          }
          engines = opened;
          // A Stop during the compaction interrupted it: do not send the reply. A now card still gets its turn.
          if (stopping || intent?.kind === 'stop' || run?.stopHeld) {
            if (pre) return handOver(s, pre, { text: '', events: [] });
            notSent = true;
            return { text: '', events: [] };
          }
        }
      } else if (at < 1 && w === undefined) {
        // The newest usage has no window: it can never be at the threshold. Said once (the log is the memory, so a restart does not say it twice).
        const unknown = modelWithoutWindow(rows);
        const text = `The window of ${unknown} is not known, so Reins will not compress on its own. Set it in Settings > Providers.`;
        if (unknown !== undefined && !rows.some((r) => r.type === 'note' && (r.data as { text?: unknown } | null)?.text === text)) log('note', { text }, runId);
      }
    }
    let sent = text;
    // UserPromptSubmit hooks (W24), a plain turn only (a run's step has its own prompt): a block or a Stop sends nothing; their text goes before the message, below.
    let hookText: string | undefined;
    // A matching hook may change the folder: on a plain message it waits for the restore point first (hookRun starts the hook, so ask before calling it).
    if (!run && pointTake && deps.hooks?.().some((h) => h.command && matches(h, 'UserPromptSubmit'))) await pointTake();
    const submitted = run ? undefined : hookRun('UserPromptSubmit', { prompt: text });
    if (submitted) {
      const h = await submitted;
      if (h.block !== undefined) log('note', { text: `The hook ${h.by} blocked this message: ${h.block}` }, runId);
      if (h.stopped || stopping || run?.stopHeld || h.block !== undefined) {
        notSent = true;
        return pre ? handOver(s, pre, { text: '', events: [] }) : { text: '', events: [] };
      }
      hookText = h.context;
    }
    if (deps.memory) {
      if (pre) memFresh = true;
      const fresh = memFresh;
      memFresh = false;
      // A recall that ran out of time sends the turn without it; the next turn asks for the standing tier again.
      const m = await withMemory({ sessionId: id, cwd, owner: '', ...agentOf(mainAgent()), ...(runId !== undefined ? { runId } : {}), text, fresh, late: () => { memFresh = true; } });
      // A Stop during the memory wait: nothing is sent (as after a compaction, above).
      if (m === undefined) {
        notSent = true;
        return pre ? handOver(s, pre, { text: '', events: [] }) : { text: '', events: [] };
      }
      sent = m;
      mark('memory');
    }
    // The installed items that best fit the user's own words (W26, W52): a note in front of this message, never in the system block, ranked over the list taken at open.
    // Not for a message Reins wrote, and never for an item that is loaded or attached (plain chat only: a run has its own prompt). An item shown before shows again when it still fits.
    const plainTools = !run && deps.agentTools && !deps.parallel?.fenced(id) ? deps.agentTools : undefined;
    const hints = plainTools && readSetting(store, 'suggest.onMessage');
    if (hints && !reinsWrote) {
      const skip = new Set([...loaded, ...attach.map((k) => `skill:${k.name}`)]);
      const hits = fits(text, catalog, skip);
      if (hits.length) {
        sent = `${hintOf(hits, new Set(catalog.filter((i) => i.kind === 'skill').map((i) => i.name)))}\n\n---\n\n${sent}`;
        log('note', { text: suggestNote(hits) }, runId);
      }
    }
    // The skills the user attached come with the message, at the same spot: each one's text, its folder and its file list.
    if (!run && attach.length) {
      const picked = attach;
      attach = [];
      const texts = await skillTexts(picked, await s.skillMax?.());
      sent = `${texts.map((t, i) => (t.error ? `The user attached the skill ${picked[i]!.name}, but it could not be read.` : `The user attached the skill ${picked[i]!.name}. Follow it for this message.\n\n${t.text}`)).join('\n\n---\n\n')}\n\n---\n\n${sent}`;
      for (const k of picked) log('note', { text: `Skill ${k.name} is attached to this message.` }, runId);
    }
    if (hookText) sent = `${hookText}\n\n---\n\n${sent}`;
    const lost = run ? [] : unanswered.filter((t) => !text.includes(t));
    if (lost.length) sent = `${lost.map((t) => `[Reins] The user sent this earlier and got no reply, because the call failed:\n${noLoneSurrogate(t.slice(0, 2000))}`).join('\n\n')}\n\n---\n\n${sent}`;
    // The reply is judged with the room that is really left: the compaction's cost is a debit until the Run has it.
    debit = pre?.cost ?? 0;
    let res: TurnResult;
    const tried: string[] = [];
    let first: unknown;
    mark('prep');
    for (;;) {
    try {
      res = await call((x) => (media?.length && sent !== CONTINUE ? x.turn(sent, media) : x.turn(sent)));
      if (spent && run) res = { ...res, ...addPaid(spent, paidOf(res)) };
      break;
    } catch (e) {
      debit = 0;
      first ??= e;
      const why = fallbackWhy(e);
      const list = why ? readSetting(store, 'fallback.models') : [];
      if (why && list.length) {
        const cur = mainLine();
        tried.push(`${modelName({ provider: cur.provider, model: cur.modelId })} (${why})`);
        // The failed call's spend is logged here, once; the call after it logs only its own.
        const carried = (e as { paid?: Paid } | null)?.paid;
        const paid = pre ? addPaid(paidOf(pre), carried) : carried;
        const picked = moveOn(cur, why, (e as { resetMs?: number }).resetMs ?? resetMsOf(e), list);
        if (picked) {
          if (paid) {
            if (run) spent = spent ? addPaid(spent, paid) : paid;
            else if (paid.cost !== undefined) log('turn_ended', { text: '', by: 'cost', ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(paid.unknownCost ? { unknown: true } : {}) });
            if (paid.total !== undefined) store.putEngineTotal(s.sessionId, paid.total, paid.totals);
          }
          pre = undefined;
          debit = helpersCost;   // what this turn's helpers spent is not in the log yet
          if ((e as { partial?: boolean }).partial) sent = CONTINUE;
          tryOnce = false;
          continue;
        }
        // Every entry failed (or none could be used after the first): the first error's words, and what was tried.
        if (tried.length > 1 && first instanceof Error) first.message = `${first.message} Fallbacks tried: ${tried.join(', ')}.`;
      }
      // What was spent before the reply failed: the compaction before it (when there was one) and what the engine's own error carries (a paid
      // summary that came back empty, a call whose cost nobody knows).
      const carried = (e as { paid?: Paid } | null)?.paid;
      const own = pre ? addPaid(paidOf(pre), carried) : carried;
      const paid = spent && own ? addPaid(spent, own) : spent ?? own;
      if (paid) {
        // In a run the cost goes to the run with the error (core counts what a rejected turn paid); in plain chat there is no run, and its own row says it.
        if (run) {
          try { Object.assign((tried.length > 1 ? first : e) as object, { paid }); } catch { /* an error that cannot carry it: the row below is all there is */ }
        } else if (paid.cost !== undefined || paid.unknownCost) {
          log('turn_ended', { text: '', by: 'cost', ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(paid.unknownCost ? { unknown: true } : {}) });
        }
        if (paid.total !== undefined) store.putEngineTotal(s.sessionId, paid.total, paid.totals);
      }
      throw tried.length > 1 ? first : e;
    }
    }
    debit = 0;
    if (notSent && pre) return handOver(s, pre, res);
    // A reply on a NEW engine (the old one was retired in between) was charged the compaction already: its base was the stored total from before it.
    if (!pre || opened !== engines) return res;
    // The compaction's cost joins the reply's; an unknown cost on either side stays unknown (`res.cost ?? 0` would show a fully priced receipt).
    const cost = pre.cost === undefined ? res.cost : (res.cost ?? 0) + pre.cost;
    const models = sumModels(pre.models, res.models);
    const unknownCost = res.unknownCost === true || pre.unknownCost === true;
    if (cost === res.cost && models === res.models && unknownCost === (res.unknownCost === true)) return res;
    return { ...res, ...(cost !== undefined ? { cost } : {}), ...(models ? { models } : {}), ...(unknownCost ? { unknownCost: true as const } : {}) };
  }

  type Paid = Pick<TurnResult, 'cost' | 'total' | 'totals' | 'models' | 'unknownCost'>;
  /** What a compaction spent, as the fields a result and a rejected turn's `paid` carry. */
  const paidOf = (r: TurnResult): Paid => ({ ...(r.cost !== undefined ? { cost: r.cost } : {}), ...(r.total !== undefined ? { total: r.total } : {}), ...(r.totals ? { totals: r.totals } : {}), ...(r.models ? { models: r.models } : {}), ...(r.unknownCost ? { unknownCost: true as const } : {}) });
  /** Two spends added: costs sum (one side unknown stays unknown), the later totals win. */
  const addPaid = (a: Paid, b: Paid | undefined): Paid => {
    if (!b) return a;
    const models = sumModels(a.models, b.models);
    return {
      ...a, ...b,
      ...(a.cost !== undefined || b.cost !== undefined ? { cost: (a.cost ?? 0) + (b.cost ?? 0) } : {}),
      ...(models ? { models } : {}),
      ...(a.unknownCost || b.unknownCost ? { unknownCost: true as const } : {}),
    };
  };
  /**
   * The turn ends with `res` (nothing was sent after the compaction): the compaction's spend is handed over inside it, which is the Run taking the
   * cost, so the stored total moves now. With no run (plain chat) the spend is logged by `plainTurn` from the result's cost as for any turn, except
   * when `notSent` (that logs nothing), where the row is written here.
   */
  function handOver(s: EngineSession, pre: TurnResult, res: TurnResult): TurnResult {
    if (pre.total !== undefined) store.putEngineTotal(s.sessionId, pre.total, pre.totals);
    if (notSent && !run && pre.cost !== undefined) log('turn_ended', { text: '', by: 'cost', cost: pre.cost });
    return { ...res, ...paidOf(pre) };
  }

  const lent: EngineSession = {
    get sessionId() { return live?.sessionId ?? store.getSession(id)?.engineSessionId ?? ''; },
    turn: turnWithAutoCompress,
    async compact() {
      await capCheck();
      const s = await ensureEngine();
      if (s && !s.compact) throw new Error('This provider cannot compress.'); // a healthy process: no markDead, no undoSwitch
      return call(compactCall);
    },
    async interrupt() {
      if (turnsOpen.has('') && live) await live.interrupt();   // the run's own line only: a track's turn is interrupted through its own session
    },
    // A run's first step asks before any turn opened the engine. A failed open is told by the turn that follows.
    async skillMax() { return (live ?? await ensureEngine().catch(() => undefined))?.skillMax?.(); },
    events: { async *[Symbol.asyncIterator]() {} },
    async close() {},
  };

  const unsent = () => {
    const cards = queue.splice(0);
    const media = queueMedia.splice(0);
    if (cards.length || media.length) log('cards_unsent', { cards, ...(media.length ? { media } : {}) });
  };

  // A stop replaces a pending now, and that now goes to the queue (plan 15d 1293-1297). Returns the interrupt in flight, if this call sent it.
  // Only a stop cancels an engine that is still opening; a now card waits for the turn, so the text it interrupts is never dropped.
  const stopOpening = () => { if (opening) cancelOpen = true; stopAsked = true; memAbort(); };

  function applyStop(): Promise<void> | undefined {
    stopOpening();
    if (intent?.kind === 'stop') return undefined;
    const had = intent;
    if (had) queue.push(had.text);
    intent = { kind: 'stop' };
    return had ? undefined : lent.interrupt().catch(() => {});
  }

  /** `media` rides on a steer only (`message` is the one caller that passes it). */
  function route(text: string, kind: 'steer' | 'now' | 'stop', media: Media[] = [], command?: string, by?: 'reins' | 'tool') {
    // Not the owner's own words or Stop (learn).
    const mark = { ...(by ? { by } : {}), ...(command ? { command } : {}) };
    if (kind === 'stop') stopOpening();
    if (run) {
      run.queueCard(text, kind, 'live', media, mark);
      // The run logs card_queued before it stores the card, so its own snapshot save misses it (spec 1322).
      store.saveSnapshot(runId!, withChose(run.snapshot()));
      return;
    }
    log('card_queued', { card: text, kind, ...(media.length ? { media } : {}), ...mark });
    // No plain turn is open (a file-trust question, say): nothing to interrupt, so a now card waits like a steer card and moves into the run.
    const hold = () => { if (text || !media.length) queue.push(text); queueMedia.push(...media); };   // a steer of media alone has no text card
    if (!plainActive) { if (kind !== 'stop') hold(); else log('note', { text: 'Nothing was running.' }); }
    else if (kind === 'steer') hold();
    else if (kind === 'stop') void applyStop();
    else if (intent) queue.push(text);
    else {
      intent = { kind: 'now', text };
      void lent.interrupt().catch(() => {});
    }
  }

  /** The `turn_failed` row says which provider to log in to when it has a login and the key is gone (none, ended, refused 401) or the API refused it (`auth`, 403 too). */
  function loginOf(e: unknown): { login?: string } {
    const engine = store.getSession(id)!.engine;
    const f = deps.providers?.facts(engine);
    return f?.login && (f.key === 'missing' || (e as { cls?: string } | null)?.cls === 'auth') ? { login: engine } : {};
  }

  async function plainTurn(text: string, compact = false, media?: Media[]): Promise<boolean> {
    let res: TurnResult;
    let stopped = false;
    turnOk = false;
    clearTimeout(learnTimer);   // a new message: the idle time starts again at its turn's end
    try {
      res = await (compact ? lent.compact!() : media?.length ? lent.turn(text, media) : lent.turn(text));
    } catch (e) {
      // A Stop that made the turn throw is a stop, not a failure (the cost row of the throw is already logged, `by: 'cost'`).
      if (stopping || intent?.kind === 'stop') log('turn_ended', { text: '', stopped: true });
      else {
        log('turn_failed', { error: msg(e), ...loginOf(e) });
        // `partial`: a call of the turn finished, so the conversation holds the message and what it told of.
        if (!compact) { if ((e as { partial?: boolean } | null)?.partial) unanswered = []; else noReplyTo(text); }
      }
      // A compression that was paid and failed (an empty summary): its spend is in the chat's figures. (A reply's is logged where it failed.)
      const paid = compact ? (e as { paid?: Paid } | null)?.paid : undefined;
      if (paid && (paid.cost !== undefined || paid.unknownCost)) log('turn_ended', { text: '', by: 'cost', ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(paid.unknownCost ? { unknown: true } : {}) });
      // Helpers that were paid before the reply failed: their spend is in the chat's figures too.
      if (helpersCost > 0 || helpersUnknown) log('turn_ended', { text: '', by: 'cost', ...(helpersCost > 0 ? { cost: helpersCost } : {}), ...(helpersUnknown ? { unknown: true } : {}) });
      helpersCost = 0; helpersUnknown = false;
      // The spend is in the log now: it is also the counted baseline, so the next call is charged only for itself.
      if (paid?.total !== undefined) store.putEngineTotal(lent.sessionId, paid.total, paid.totals);
      return false;
    }
    // No cost on the row already says "not known"; the flag is for a cost that leaves some of the spend out (a priced compaction, an unknown reply).
    // A compression's text is the loop's own words ("Nothing to compress yet..."): the feed draws notes, not a turn's text.
    if (compact && res.text) log('note', { text: res.text });
    if (!compact && !notSent) {
      // a USD limit that let no call through (no usage row): the engine took the message back out
      if (res.budgetStop && !res.events?.some((e) => e.type === 'usage')) noReplyTo(text); else unanswered = [];
    }
    if (!notSent) {
      // The helpers' spend joins the reply's, as a compaction's does; an unknown cost on either side stays unknown.
      const cost = res.cost === undefined && helpersCost === 0 ? undefined : (res.cost ?? 0) + helpersCost;
      const unknown = res.unknownCost === true || helpersUnknown;
      helpersCost = 0; helpersUnknown = false;
      stopped = stopping || intent?.kind === 'stop';
      log('turn_ended', { text: res.text, cost, ...(unknown && cost !== undefined ? { unknown: true } : {}), ...(stopped ? { stopped: true } : {}), ...(compact ? { compact: true } : {}) });
      void hookRun('Stop', {}, bgHooks.signal)?.catch(() => {});   // not awaited, and it cannot block (the owner's O1); a failure is a note row
    }
    turnOk = true;
    if (!compact && !notSent && !reviewHold && !stopped) reviewSoon();   // in the background: the answer is not held up and the next message does not wait
    return true;
  }

  /** `compress`: the first turn is a compaction instead of a reply to `first`; cards queued meanwhile follow as usual. */
  async function plainLoop(first: string, carried = false, compress = false, firstMedia: Media[] = []) {
    plainActive = true;
    try {
      let text = first;
      let compact = compress;
      let media = carried ? queueMedia.splice(0) : firstMedia;   // the leftover steers of a run that ended carry theirs here
      if (carried) log('message', { role: 'user', text, fromCards: true, ...(media.length ? { media } : {}) });
      for (;;) {
        const ok = await plainTurn(text, compact, media);
        compact = false;
        const it = intent;
        intent = undefined;
        if (!ok || stopping || it?.kind === 'stop') {
          if (it?.kind === 'now') queue.unshift(it.text);
          unsent();
          break;
        }
        let next: string | undefined;
        if (it) {
          log('card_delivered', { card: it.text, channel: 'interrupt' });
          next = [it.text, ...queue.splice(0)].join('\n\n');
        } else if (queue.length || queueMedia.length) {
          next = queue.splice(0).join('\n\n');
        }
        if (next === undefined) break;
        media = queueMedia.splice(0);
        log('message', { role: 'user', text: next, fromCards: true, ...(media.length ? { media } : {}) });
        text = next;
      }
    } finally {
      plainActive = false;
    }
    await runAfter();
  }

  /**
   * The playbook the agent asked for runs here, in the same worker, so no idle row comes between. Only when the turn ended well and nothing
   * asked to stop; else it is said. Every turn's loop ends here, a turn made from queued cards too.
   */
  async function runAfter(): Promise<void> {
    const go = after;
    after = undefined;
    if (!go) return;
    if (!turnOk || stopping || stopAsked) { log('note', { text: `The playbook "${afterName}" did not start, because the reply ${stopping || stopAsked ? 'was stopped' : 'failed'}.` }); return; }
    if (deps.toResume?.(id)) { log('note', { text: `The playbook "${afterName}" did not start, because the chat was parked.` }); return; }
    // A run's steps are not behind the tool gate: the restore point is done before the first one starts.
    await pointTake?.();
    jobDirty = true;
    await go();
  }

  const logRunEvent = (ev: RunEventRecord, rid: string) => {
    // A cost row is not logged (turn_ended has it), except the note of a spend nobody knows: the app marks its totals "at least".
    if ((SKIPPED.has(ev.type) && !(ev.type === 'engine_cost' && ev.data?.unknown === true)) || (ev.type === 'card_delivered' && ev.data?.channel === 'mid-turn')) return;
    log(ev.type, ev.data, rid);
  };

  /** Runs `make` to its end. Returns the text of the next plain turn (leftover cards of a run that ended `done`), if any. */
  async function execute(
    rid: string, wf: Workflow, resolveBlock: (name: string) => Workflow | undefined, make: (o: RunOptions) => Run,
  ): Promise<string | undefined> {
    runId = rid;
    ownUsd = wf.budget.usd;
    const opts = runOptions(io, {
      workflow: wf, engine: getEngine(), cwd, resolveBlock, session: lent, switchModel: runSwitch, setReasoning: runReasoning, openSubagent,
      ...(deps.env ? { env: deps.env } : {}),
      ...(deps.kinds ? { kinds: deps.kinds() } : {}),
      skills: { find: () => deps.agentTools?.skills?.(cwd) ?? [], redact: redactSkill },
      // The person may keep `llm says` and `reviewer approves` for themselves (Settings): then there is no model judge.
      ...(readSetting(store, 'playbook.conditions') === 'you' ? {} : { judge: {
        task: () => store.readLog(id).filter((x) => x.type === 'message' && (x.data as { role?: unknown } | null)?.role === 'user').map((x) => String((x.data as { text?: unknown }).text ?? '')).at(-1),
        ask: (prompt, charge) => stoppable(async (signal) => {
          const asker = run;
          const left = asker?.usdLeft();
          if (left !== undefined && left <= USD_EPSILON) throw new Error("the playbook's budget is used up");
          const model = readSetting(store, 'goal.judgeModel') || undefined;
          // Between two turns there is no open turn to carry the cost: it goes to the run's budget, and to the chat's spend on a row of its own.
          const onPaid = (p: { cost?: number; unknownCost?: boolean }) => {
            if (closed || (!p.cost && !p.unknownCost)) return;
            if (run === asker) charge?.(p);   // a cost that comes after a Stop is not the next run's
            log('media_spent', { what: 'judge', ...(p.cost ? { cost: p.cost } : {}), ...(p.unknownCost ? { unknown: true } : {}) }, rid);
          };
          const asked = askQuiet({ prompt, instructions: false, judge: true, ...(model ? { model } : {}), onPaid }, signal).then((a) => a.text);
          asked.catch(() => {});   // after a Stop nobody waits for it
          const stopped = new Promise<undefined>((ok) => { signal.addEventListener('abort', () => ok(undefined), { once: true }); });
          try { return await Promise.race([asked, stopped]); } catch (e) { if (signal.aborted) return undefined; throw e; }
        }),
      } satisfies ModelJudge }),
      onEvent: (ev) => {
        store.appendEvent(rid, ev);
        if (run) store.saveSnapshot(rid, withChose(run.snapshot()));
        logRunEvent(ev.type === 'run_started' ? { ...ev, data: { ...ev.data, budget: wf.budget } } : ev, rid);
      },
    });
    chose = undefined;   // a resume's `make` puts the saved record back
    const r = make(opts);
    let agent: string | undefined;
    try { const main = mainLine(); agent = announce('', main.provider, main.modelId); } catch { /* a record; it never blocks the run */ }
    run = r;
    const held = queue.splice(0);
    if (queueMedia.length && !held.length) held.push('');
    held.forEach((c, i) => r.queueCard(c, 'steer', 'live', i === 0 ? queueMedia.splice(0) : undefined));
    const save = () => store.saveSnapshot(rid, withChose(r.snapshot()));
    save();
    let out: Awaited<ReturnType<typeof driveRun>>;
    // One step that works far too long is said out loud, to the person and to the agent, after 20 minutes of work and at each doubling. It never stops the run.
    let slowStep = -1;
    let worked = 0;
    let warnAt = SLOW_STEP_MIN;
    const slow = setInterval(() => {
      const at = r.getEvents().map((e) => e.type).lastIndexOf('step_started');
      if (at !== slowStep) { slowStep = at; worked = 0; warnAt = SLOW_STEP_MIN; }
      if (at < 0 || r.status !== 'running' || pending.size) return;   // waiting for the person is not work
      if (++worked < warnAt) return;
      warnAt *= 2;
      const d = r.getEvents()[at]!.data as { step?: string };
      log('budget_warning', { text: `"${r.stepTitle(d.step ?? 'This step')}" has worked for ${worked} minutes. Skip goes on without it, Stop ends the run, or type a message to the agent.` }, rid);
      r.queueCard(`[Reins] This step has worked for ${worked} minutes. If you are redoing the same thing or polishing, stop now: keep the best version, say in one line what is still open, and end the step. If real work is still moving, carry on.`, 'steer', 'auto', undefined, { by: 'reins' });
    }, 60_000);
    slow.unref?.();
    try {
      out = await driveRun(r, io, save);
    } finally {
      clearInterval(slow);
      io.endOutput?.();                    // whatever a command left held back is written under this run, not the next one
    }
    if (out.error) markDead(out.error);
    closeQuestions('the run ended');
    const cards = out.result === 'detached' ? [] : r.takeCards();
    run = undefined;
    runId = undefined;
    ownUsd = undefined;
    if (out.result === 'detached') {
      log('run_detached', out.error ? { error: out.error } : {}, rid);
      unsent();
      return undefined;
    }
    const rec = labelled(receipt(r.getEvents()), rid);
    log('receipt', rec, rid);
    if (deps.memory && !stopping && r.getEvents().some((e) => e.type === 'run_finished')) deps.memory.storeRun({ sessionId: id, cwd, runId: rid, workflow: { name: wf.name, ...(wf.task ? { task: wf.task } : {}) }, receipt: rec, rows: store.readLog(id).filter((x) => x.runId === rid), ...agentOf(agent), log: (type, data) => log(type, data, rid) });
    const all = [...cards.map((c) => (typeof c === 'string' ? c : c.text)), ...queue.splice(0)];
    queueMedia.push(...cards.flatMap((c) => (typeof c === 'string' ? [] : c.media)));   // they ride on the carried turn (`plainLoop`)
    if (!all.length && queueMedia.length) all.push('The user sent these attachments with no text.');   // a steer of media alone still starts the carried turn
    if (r.status === 'done' && !stopping && all.length) return all.join('\n\n');
    if (all.length) log('cards_unsent', { cards: all, ...(queueMedia.length ? { media: queueMedia.splice(0) } : {}) });
    return undefined;
  }

  async function taggedRun(t: Extract<Tagged, { ok: true }>) {
    const rid = randomBytes(4).toString('hex');
    const file = path.join(dir, 'runs', `${rid}.reins.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, t.text);
    store.createRun({ id: rid, workflowPath: file, cwd });
    return execute(rid, t.workflow, () => undefined, (o) => {
      const r = new Run(o);
      for (const w of t.warnings) log('note', { text: w.message }, rid); // spec 1480: warnings go to the log, only errors refuse
      return r;
    });
  }

  async function trustedCommands(file: string, w: Workflow, resolveBlock: (n: string) => Workflow | undefined) {
    const cmds = commandsOf(w, resolveBlock);
    const hash = hashCommands(cmds);
    if (store.isTrusted(cwd, file, hash)) return true;
    const a = await ask({
      id: questionId(), kind: 'trust', detail: cmds.join('\n'),
      prompt: 'This playbook runs the commands below on your machine. Trust it? [y / n]',
    }, fenceOn() && fenceTrusts(cmds, cwd, dir) ? 'y' : undefined);
    if (a === null || !/^(y|yes)$/i.test(a)) {
      log('note', { text: stopping ? 'The session was stopped before the playbook started.' : 'The playbook is not trusted, so it did not run.' });
      unsent();
      return false;
    }
    store.trust(cwd, file, hash);
    return true;
  }

  function runFile(p: string): Ack {
    if (closingP) return closingAck();
    const isParked = parkedAck();
    if (isParked) return isParked;
    if (busy) return conflict('The session is busy.');
    const x = fileWork(p);
    if ('ack' in x) return x.ack;
    begin();
    start(x.work);
    return OK;
  }

  /** The checks of runFile, then the work that runs the file (trust, the run, the carry). Shared with the agent's reins_run_playbook, which runs it after its turn. */
  function fileWork(p: string): { ack: Ack } | { work: () => Promise<void> } {
    const file = real(path.resolve(cwd, p)); // a relative path is relative to the session folder
    if (!file) return { ack: bad(`Cannot read ${p}.`) };
    const roots = [cwd, path.join(dir, 'workflows'), path.join(dir, 'skills')].map(real);
    if (!roots.some((r) => r && under(file, r))) return { ack: bad('The playbook must be under the session folder, ~/.reins/workflows or ~/.reins/skills.') };
    const runs = real(path.join(dir, 'runs'));
    if (runs && under(file, runs)) return { ack: bad('~/.reins/runs holds generated files; run a playbook from your folder or ~/.reins/workflows.') }; // /resume skips trust for these
    // The run row will name this file and this folder: a known key in either is answered now, in plain words, not after OK in the worker.
    if (holdsKey(file, cwd, id)) return { ack: bad(KEY_IN_IDENTITY) };
    const loaded = loadWorkflow(file);
    const w = loaded.workflow;
    if (!w) return { ack: bad(loaded.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('; ') || 'Invalid playbook.', loaded.diagnostics) };
    const refused = refuseRun(w, loaded.resolveBlock);
    if (refused) return { ack: refused };
    return {
      work: async () => {
        if (!(await trustedCommands(file, w, loaded.resolveBlock))) return;
        const rid = randomBytes(4).toString('hex');
        store.createRun({ id: rid, workflowPath: file, cwd });
        const carry = await execute(rid, w, loaded.resolveBlock, (o) => new Run(o));
        if (carry) await plainLoop(carry, true);
      },
    };
  }

  const ended = (rid: string) => store.readLog(id).some((r) => r.runId === rid && (r.type === 'run_finished' || r.type === 'run_stopped'));

  function resume(rid: string): Ack {
    if (closingP) return closingAck();
    if (busy) return conflict('The session is busy.');
    const gone = parkedAck() ?? providerGone();
    if (gone) return gone;
    if (deps.parallel?.fenced(id) && !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return conflict(`The worktree ${cwd} is gone, so run ${rid} cannot resume here.`);
    if (store.sessionOfRun(rid) !== id) return conflict(`Run ${rid} does not belong to this session.`);
    if (ended(rid)) return conflict(`Run ${rid} has already ended.`);
    const saved = store.loadRun(rid);
    if (!saved?.snapshot) return conflict(`Run ${rid} has no saved state.`);
    const snapshot = saved.snapshot;
    const w = snapshot.workflow;
    const tagged = path.resolve(saved.workflowPath) === path.resolve(dir, 'runs', `${rid}.reins.md`); // exactly the file taggedRun wrote
    const { resolveBlock } = loadWorkflow(saved.workflowPath);
    // No unknownModel check here: a detached run is stopped only through Resume, so a model that dropped off the list must not lock the session out.
    begin();
    start(async () => {
      if (!tagged && !(await trustedCommands(saved.workflowPath, w, resolveBlock))) return;
      const carry = await execute(rid, w, resolveBlock, (o) => {
        const r = Run.restore(snapshot, o);
        log('note', { text: `Resumed run ${rid}.` }, rid);
        // The session's model may have changed since the run's last model step (another run, a detached header switch).
        chose = readChose((snapshot as { hostChose?: unknown }).hostChose);
        const cur = store.getSession(id)!;
        if (chose && chose.model !== (cur.model ?? '')) {
          const now = cur.model ? describe(cur.engine, cur.model, undefined).label : 'the default model';
          log('note', { text: `This run's model block chose ${chose.label ?? chose.model}; the session is on ${now}, so the next steps run on it.` }, rid);
        }
        return r;
      });
      if (carry) await plainLoop(carry, true);
    });
    return OK;
  }

  function begin() {
    busy = true;
    closed = false;
    stopping = false;
    stopAsked = false;
    intent = undefined;
    after = undefined;
    closeQuestions('work started before it was answered', 'switch'); // after busy: closing it earlier would log an idle between waiting and running
    refresh();
  }
  /** Runs the confirmed check with a Stop of its own (every stop path aborts it); a stopped check says so. Never throws. */
  async function runChecked(net: NonNullable<SessionDeps['safety']>, command: string): Promise<CheckResult> {
    log('check_started', { command });
    const ac = new AbortController();
    memTurns.add(ac);
    try {
      const r = await net.runCheck(command, { cwd, signal: ac.signal });
      return ac.signal.aborted ? { ...r, skipped: 'Stopped.' } : r;
    } catch (e) {
      return { command, exitCode: -1, passed: false, ms: 0, tail: '', skipped: `The check could not run: ${msg(e)}` };
    } finally {
      memTurns.delete(ac);
    }
  }

  /** W5: a restore point before the job and another after it, the check after that, and one `point` row (spec 5.2). */
  async function guarded(work: () => Promise<void>, bg = false) {
    const net = deps.safety && deps.safety.on() && !deps.parallel?.fenced(id) ? deps.safety : undefined;
    if (!net) return work();
    const pid = `r_${randomBytes(4).toString('hex')}`;
    const p = { pid, began: Date.now(), ms: 0, bg };
    jobDirty = false;
    // The take never throws and is bounded by `restore.waitMs`; `ms` is its own time.
    let taking: Promise<Snap | { why: string }> | undefined;
    const take = () => (taking ??= (p.began = Date.now(), net.restore.take(cwd, `${pid}-before`).then((r) => { p.ms = Date.now() - p.began; return r; })));
    if (bg) {
      // A plain message: the model call goes out now and nothing is taken yet. The first tool batch (the gate), a matching hook and a playbook
      // the agent asked for start the take and wait for it; a turn that only talks takes none (each take is several git runs).
      pointTake = take;
    } else {
      const slow = setTimeout(() => log('note', { text: 'Taking a restore point of the folder first.', wait: true }), 1000);
      await take().finally(() => clearTimeout(slow));
    }
    const leave = net.restore.begin(cwd, id);
    try { await work(); } finally {
      if (taking) await endJob(net, p, taking, leave);
      else leave();
      pointTake = undefined;
      // A message sent while the after-point was taken (seconds on a big folder) is the user's next turn, not a card to hand back.
      if ((queue.length || queueMedia.length) && !stopping && !stopAsked) {
        const next = queue.splice(0).join('\n\n') || 'The user sent these attachments with no text.';
        await guarded(() => plainLoop(next, true), true);
      } else unsent();
    }
  }

  async function endJob(net: NonNullable<SessionDeps['safety']>, p: { pid: string; began: number; ms: number; bg: boolean }, taken: Promise<Snap | { why: string }>, leave: () => { overlap: boolean }) {
    const { overlap } = leave();
    // The take of a plain message may still be running: the job's end waits for it.
    const before = await taken;
    const finished = Date.now();
    const row = (more: Partial<PointRow>): PointRow => ({ id: p.pid, at: p.began, ms: p.ms, ended: finished, files: [], ...more });
    try {
      if ('why' in before) {
        const again = store.readLog(id).some((r) => r.type === 'point' && (r.data as PointRow).before === undefined && (r.data as PointRow).why === before.why);
        if (!again) log('point', row({ why: before.why }));
        return;
      }
      // A plain message that ran only plain reads (and no hook, no playbook) changed nothing: no after-point.
      if (p.bg && !jobDirty) return;
      const after = await net.restore.take(cwd, `${p.pid}-after`);
      const found = 'why' in after ? after : await net.restore.changed(cwd, before.commit, after.commit);
      const large = before.large ?? ('large' in after ? after.large : undefined);
      // Once in a chat: a folder of videos has them at every message.
      const tell = large !== undefined && !store.readLog(id).some((r) => r.type === 'point' && (r.data as PointRow).large);
      let why = [before.partial ?? ('partial' in after ? after.partial : undefined), tell ? large : undefined].filter(Boolean).join(' ') || undefined;
      if ('why' in found) why = `Reins could not look at the folder after the job: ${found.why}`;
      else if (!found.files.length) return;
      const files = 'files' in found ? found.files : [];
      const command = net.afterJob() && files.length && !stopping && !stopAsked ? net.check(cwd)?.command : undefined;
      let check: CheckResult | undefined;
      if (command) {
        const moved = net.pinsMoved(cwd);
        check = moved ? { command, exitCode: -1, passed: false, ms: 0, tail: '', skipped: moved, moved: true } : await runChecked(net, command);
      }
      log('point', row({
        before: before.commit, ...('why' in after ? {} : { after: after.commit }), files,
        ...('truncated' in found && found.truncated ? { truncated: true as const } : {}),
        ...(why !== undefined ? { why } : {}), ...(tell && 'files' in found ? { large: true as const } : {}), ...(overlap ? { shared: true as const } : {}), ...(check ? { check } : {}),
      }));
    } catch (e) {
      log('point', row({ ...('commit' in before ? { before: before.commit } : {}), why: `Reins could not finish the restore point: ${msg(e)}` }));
    }
  }
  /** The queue's wait for a slot, while the work of a parallel task has not begun: Stop and close cancel it. */
  let held: AbortController | undefined;
  function start(work: () => Promise<void>, bare = false, bg = false) {
    const c = held = new AbortController();
    let waited = false;
    let granted = false;
    // The queue gave the task its slot: end the waiting note and say what the folder is getting. `held` stays, so Stop still cancels the folder work.
    const slot = (words?: string) => { granted = true; if (waited) { waited = false; log('queue_ended', { queued: false }); } if (words) log('note', { text: words }); };
    const begun = () => { held = undefined; if (waited) log('queue_ended', { queued: false }); return bare ? work() : guarded(work, bg); };
    worker = (deps.parallel?.hold ? deps.parallel.hold(id, begun, c.signal, slot) : begun())
      // A refused identity write is plain words (its text is never repeated); anything else keeps the old note.
      .catch((e) => {
        if (e instanceof JobCancelled) { log('note', { text: 'Stopped before it started.' }); unsent(); return; }
        log('note', { text: e instanceof KeyInIdentity ? KEY_IN_IDENTITY : `Internal error: ${msg(e)}` }); unsent();
      })
      .finally(() => {
        held = undefined;
        busy = false;
        run = undefined;
        runId = undefined;
        ownUsd = undefined;
        ownFence = false;
        closeQuestions('the work ended');
        refresh();
        try { deps.auto?.idle({ sessionId: id, cwd, provider: store.getSession(id)!.engine, fenced: !!deps.parallel?.fenced(id), log: (t, d) => log(t, d) }); } catch { /* automatic memory never breaks a session */ }
        try { deps.onIdle?.(id); } catch { /* the wake queue never breaks a session */ }
      });
    if (held && !granted) { waited = true; log('note', { text: 'Waiting for a free slot.', queued: true }); }
  }

  const closingAck = () => conflict('The session is closing.');
  /** W48: parked, so no new turn, run or resume starts (review B3: every way of sending text goes through here). */
  const parkedAck = (): Ack | undefined => { const why = deps.parked?.(); return why ? conflict(why) : undefined; };

  /** Spec 9.4: a session whose provider is not installed (or was retired) takes no new reply; reading its log still works. A turn already running is left alone. */
  const providerGone = (): Ack | undefined => {
    if (busy) return undefined;
    const s = providerStatus(store.getSession(id)!.engine, checkEnv().installed);
    return s.status === 'ok' ? undefined : conflict(s.words);
  };

  /** Why the message at `seq` cannot be replaced now (W57), or undefined when it can. */
  function editRefusal(seq: number): Ack | undefined {
    if (busy) return conflict('Press Stop first, then edit.');   // never a steer card
    if (pending.size) return conflict('Answer the open question first, then edit.');   // a helper's card would be folded away unanswered
    const rows = store.readLog(id);
    if (detachedRuns(rows).length > 0) return conflict('A run is left paused in this session. Resume or stop it before editing.');
    const r = rows.find((x) => x.seq === seq);
    const d = r?.type === 'message' ? r.data as { role?: unknown; by?: unknown; fromCards?: unknown; template?: unknown; command?: unknown; mark?: unknown } : undefined;
    if (d?.role !== 'user' || d.by || d.fromCards || d.template || d.command || inCut(cutsOf(rows), seq)) return conflict('That message was replaced already.');
    return d.mark === true ? undefined : conflict('This message is too old to replace.');
  }

  /**
   * The row of a message a person sends. An edit's row is read back before it is shown: a write that failed is dropped, not thrown, and the model
   * would then be sent everything the page shows as replaced. It also ends what the replaced part started.
   */
  function postMessage(data: Record<string, unknown>, replaces: number | undefined): Ack | undefined {
    if (replaces === undefined) { log('message', data); return undefined; }
    const row = store.appendLog(id, { type: 'message', data: { ...data, replaces } });
    const rows = store.readLog(id);
    if (!rows.some((r) => r.seq === row.seq && r.type === 'message')) return conflict('Reins could not save the edit, so nothing was changed. Try again.');
    lastMessage = row.seq;
    recut = true;
    deps.onRow?.(row);
    const started = rows.filter((r) => r.type === 'bg_started' && r.seq >= replaces && r.seq < row.seq).map((r) => (r.data as { bg: string }).bg);
    for (const b of started) deps.background?.forChat(id).stop(b, 'close');
    if (started.length) deps.dropWakes?.(id, started);
    goalReset();
    return undefined;
  }

  // A plain turn from the input box (fromCards false) or from a card typed while idle (true; spec 1557).
  function startPlain(text: string, fromCards: boolean, by?: 'reins', media: Media[] = [], command?: string, skills: string[] = [], replaces?: number): Ack {
    reinsWrote = by === 'reins';
    if (!by) { goalEnded = false; goalRound = 0; goalPrints = []; goalFails = 0; }   // the user says go on: the goal is judged again, with its rounds and its stall count anew
    const row = {
      role: 'user', text, ...(fromCards ? { fromCards: true } : {}), ...(by ? { by } : {}), ...(media.length ? { media } : {}), ...(command ? { command } : {}),
      ...(skills.length ? { skills } : {}),
      // What the person typed can be edited later (W57); a row from before that has no `mark`.
      ...(!fromCards && !by && !command ? { mark: true } : {}),
    };
    mark('message');
    // An edit's row first (it can be refused); a plain one after `begin`, as before.
    if (replaces !== undefined) { const no = postMessage(row, replaces); if (no) return no; }
    begin();
    if (replaces === undefined) postMessage(row, undefined);
    start(() => plainLoop(text, false, false, media), false, true);
    return OK;
  }

  // The word /compress is Reins' command; what the provider is sent is its own engine's business.
  function compress(): Ack {
    if (closingP) return closingAck();
    if (busy) return conflict('Compress when the session is idle.');
    const gone = parkedAck() ?? providerGone();
    if (gone) return gone;
    if (detachedRuns(store.readLog(id)).length > 0) return conflict('A run is left paused in this session. Resume or stop it before compressing.');
    if (!store.getSession(id)!.engineSessionId) return conflict('Nothing to compress yet: send a message first.');
    begin();
    log('message', { role: 'user', text: '/compress' });
    start(() => plainLoop('', false, true));
    return OK;
  }

  /** by marks a message Reins wrote itself (a fix request, a planner brief): it is not the user's own words. */
  /** `/goal`: the text is the chat's goal from now on. No text shows the goal; `clear` clears it. Idle and `send`: the text is also sent as the user's message. */
  function setGoal(text: string, send = true): Ack {
    if (closingP) return closingAck();
    text = text.trim();
    if (!text) {
      const now = goalOf();
      log('note', { text: now ? `Goal: ${now}` : 'No goal is set. Use /goal <text> to set one, /goal clear to clear it.' });
      return OK;
    }
    if (text.toLowerCase() === 'clear') text = '';
    log('goal', { text });
    goalReset();
    return send && text && !busy ? message(text) : OK;
  }

  /** `command`: the text is a command mod's, not the owner's own words (W40). */
  function message(text: string, tags: Tag[] = [], by?: 'reins', skills: string[] = [], media: Media[] = [], command?: string, replaces?: number): Ack {
    if (!by && !closingP) deps.wrote?.(id);
    return withTurn(() => {
      if (tags.length && media.length) return bad('Attachments cannot go with tags. Send them in a message of their own.');
      const picked: Skill[] = [];
      if (skills.length) {
        if (tags.length) return bad('Skills and tags cannot go in one message.');
        const found = usableSkills(deps.agentTools?.skills?.(cwd) ?? []);
        for (const n of skills) {
          const s = found.find((x) => x.name === n);
          if (!s) return bad(`There is no skill "${n}".`);
          picked.push(s);
        }
      }
      if (replaces !== undefined) { const no = editRefusal(replaces); if (no) return no; }
      if (tags.length) return tagged(text, tags, by, replaces);
      const notes = () => { for (const s of picked) log('note', { text: `Skill ${s.name} is attached to this message.` }, runId); };
      if (busy) {
        const ordered = !by && !command && !picked.length && !media.length ? orderIn(text) : undefined;
        if (ordered) return ordered;
        // A steer is plain text for the agent: one line per skill tells it to load the skill itself (the body never goes into the card row).
        route(`${picked.map((s) => `Load skill:${s.name} with reins_load now and follow it.\n\n`).join('')}${text}`, 'steer', media, command, by);
        notes();
        return OK;
      }
      attach = picked;
      return startPlain(text, false, by, media, command, picked.map((s) => s.name), replaces);
    });
  }

  /** The refusals every way of sending text shares: a closing session, a provider that is gone. */
  const withTurn = (go: () => Ack): Ack => (closingP ? closingAck() : parkedAck() ?? providerGone() ?? go());

  /** The text as a one-turn run, with these tags (none for a prompt task). */
  function tagged(text: string, tags: Tag[], by?: 'reins', replaces?: number): Ack {
    if (busy) return conflict('The session is busy; tags start a new run, so wait until it is idle.');
    const t = taggedWorkflow(text, tags);
    if (!t.ok) {
      return { ok: false, code: 400, error: t.error, ...(t.text ? { text: t.text } : {}), ...(t.diagnostics ? { diagnostics: t.diagnostics } : {}) };
    }
    // The generated workflow file would hold the key in plain text.
    if (deps.redactor?.has(t.text)) return bad(KEY_IN_WORKFLOW);
    const row = { role: 'user', text, tags, ...(by ? { by } : { mark: true }) };
    if (replaces !== undefined) { const no = postMessage(row, replaces); if (no) return no; }
    begin();
    if (replaces === undefined) postMessage(row, undefined);
    start(async () => {
      const carry = await taggedRun(t);
      if (carry) await plainLoop(carry, true);
    });
    return OK;
  }

  /** A parallel task's own words, run as a one-turn run: the same path as a tagged message, with no tags. */
  const runPrompt = (text: string): Ack => withTurn(() => tagged(text, []));

  /** G10: runs a template as a generated run file; `task` is what the user typed. The same refusals as a tagged message. */
  function template(t: { id: string; label: string; text: string; bundled: boolean }, task: string): Ack {
    if (closingP) return closingAck();
    const gone = parkedAck() ?? providerGone();
    if (gone) return gone;
    if (busy) return conflict('The session is busy; a template starts a new run, so wait until it is idle.');
    const x = templateWork(t, task);
    if ('ack' in x) return x.ack;
    begin();
    x.announce();
    start(x.work);
    return OK;
  }

  /** The checks of template, then its message row and the work that runs it. Shared with the agent's reins_run_playbook, which runs both after its turn. */
  function templateWork(t: { id: string; label: string; text: string; bundled: boolean }, task: string): { ack: Ack } | { announce: () => void; work: () => Promise<void> } {
    const test = deps.safety?.check(cwd)?.command;
    const text = fillTemplate(t.text, { task, ...(test !== undefined ? { test } : {}) });
    if (deps.redactor?.has(text) || deps.redactor?.has(task)) return { ack: bad(KEY_IN_WORKFLOW) };
    const parsed = parseWorkflow(text);
    const diagnostics = [...parsed.diagnostics, ...(parsed.workflow ? validate(parsed.workflow) : [])];
    const errors = diagnostics.filter((d) => d.severity === 'error');
    const workflow = parsed.workflow;
    if (!workflow || errors.length) return { ack: { ok: false, code: 400, error: errors.map((d) => d.message).join('; ') || 'invalid playbook', text, diagnostics } };
    return {
      announce: () => log('message', { role: 'user', text: task, template: t.label }),
      work: async () => {
        if (!t.bundled && !(await trustedCommands(`template:${t.id}`, workflow, () => undefined))) return;
        const carry = await taggedRun({ ok: true, text, workflow, warnings: diagnostics.filter((d) => d.severity === 'warning') });
        if (carry) await plainLoop(carry, true);
      },
    };
  }

  /** 7.6: runs the confirmed check now for one of this chat's points; pressing it is the user's new confirm of what the check runs. */
  function checkNow(point: string): Ack {
    if (closingP) return closingAck();
    if (!store.readLog(id).some((r) => r.type === 'point' && (r.data as PointRow).id === point)) return notFound('No such restore point in this chat.');
    if (busy) return conflict('The session is busy.');
    const net = deps.safety;
    const command = net?.check(cwd)?.command;
    if (!net || !command) return bad('No check is set for this project.');
    begin();
    start(async () => {
      net.repin(cwd);
      log('check_ran', { id: point, check: await runChecked(net, command) });
    }, true);
    return OK;
  }

  /** Logs the choice made on a point of this chat. `restored` comes only from the restore flow, which says so with the second argument (P11). */
  function choose(c: PointChoice, restored?: true): Ack {
    if (c.to === 'restored' && !restored) return bad('Use Restore to put files back.');
    if (!store.readLog(id).some((r) => r.type === 'point' && (r.data as PointRow).id === c.id)) return bad('No such restore point in this chat.');
    log('point_choice', c);
    return OK;
  }
  // The agent's tools (W13). Reins checks in code; the guidance only shapes what the agent asks for.
  const redactText = (s: string) => (deps.redactor ? deps.redactor.redact(s) : s);
  const spentSoFar = () => { const s = spentOf(store.readLog(id)); return s.unknown ? undefined : s.usd; };
  const playbooks = () => ({ templates: deps.agentTools!.templates(), workflows: withWork(deps.agentTools!.workflows(cwd)) });
  const nameOf = (input: unknown) => { const n = (input as { name?: unknown } | null)?.name; return typeof n === 'string' ? n : ''; };

  /** The cost words under a card: what the run may spend (the chat's money left, or its own limit) and what the chat has spent. */
  function costWords(agent: string, input: unknown): string {
    if (agent === 'reins_parallel') return costLine(chatLeft(), spentSoFar());
    if (agent !== 'reins_run_playbook') return '';
    const p = playbooks();
    return costLine([...p.templates, ...p.workflows].find((x) => x.id === nameOf(input))?.usd ?? chatLeft(), spentSoFar());
  }

  /** The yes for one of the agent's tools: a parallel run's fence says no; the chat's own fence (reins ask --yes) says yes, as auto-approve does (parallel tasks are always fenced, a playbook runs in this fenced chat; a skill save writes only in <home>/skills, never the project); auto-approve says yes at once (no card, no question row); else one tool question. A yes is good for one call. */
  async function agentApprove(r: ToolRequest): Promise<Decision> {
    // The one unwrap (W26): the card, the cost words, the `--yes` deny and the yes all act on the tool inside reins_call. A refusal of reins_call (not found, a fixed tool) opens no card.
    const inner = unwrap(r.agent!, r.input);
    const refused = inner !== undefined && 'refuse' in inner;
    const req: ToolRequest = inner !== undefined && 'name' in inner ? { ...r, tool: inner.name, input: inner.input, agent: inner.name } : r;
    const agent = req.agent!;
    if (deps.parallel?.approve?.(id) === 'fence' || deps.parallel?.fenced(id)) return { behavior: 'deny', message: DENY_AGENT.slice(2) };
    // An MCP tool can do what a shell can, and `--yes` allows only a short list: it is refused there. Otherwise it asks like any tool that acts (the code below).
    if (ownFence && mcpItem(agent)) return { behavior: 'deny', message: DENY_CHAT.slice(2) };
    // A tool that only reads (`readOnly` on its spec: the loader, a memory save, a playbook suggestion) never asks: a memory save changes only the two memory files, the guards run in code, and the row it logs shows what it did.
    // A tool mod's tool (W32): `readOnly` or `quiet(input)` asks nothing; with `askKey`, a yes for one key (a site) is kept for the rest of the chat.
    const reg = refused ? undefined : registered(agent);
    const input = (req.input && typeof req.input === 'object' ? req.input : {}) as Record<string, unknown>;
    const key = reg ? ((): string | undefined => { try { const k = reg.askKey?.(input, { sessionId: id }); return k === undefined ? undefined : `${agent}:${k}`; } catch { return undefined; } })() : undefined;
    const quiet = reg ? ((): boolean => { try { return reg.quiet?.(input) === true; } catch { return false; } })() : false;
    const readOnly = reg ? reg.spec.readOnly === true : !!AGENT_TOOL_SPECS.find((t) => t.name === agent)?.readOnly;
    // A rule's ask (`human`) always opens the card; its yes is recorded below like any other, or the call would be refused after it.
    if (req.human || (!refused && !readOnly && !quiet && !(key && askedKeys.has(key)) && !hosted.has(agent) && !ownFence && !autoOn())) {
      const cost = costWords(agent, req.input);
      const shown = reg?.preview ? await previewOf(reg, input) : undefined;
      const extra = cost + (shown?.text ? ` ${redactText(shown.text)}` : '');
      const words = (tool: string, input: unknown) => { const w = io.words?.(tool, input) ?? { text: '', more: 0 }; return { ...w, text: w.text + extra }; };
      const media = shown?.media?.length ? shown.media : undefined;
      const d = await askTool({ ...io, words, ask: (q) => io.ask(media ? { ...q, media } as Question : q) }, req);
      if (d.behavior !== 'allow') return d;
      if (key) askedKeys.add(key);
    }
    approved.add(refused ? r.agent! : agent);
    return { behavior: 'allow' };
  }

  /** `<tool>:<key>` of the tool-mod calls that got a yes in this chat (`askKey`). In memory only: a reopened chat asks again. */
  const askedKeys = new Set<string>();

  /** What runs when the chat closes or the server stops (`ctx.onClose`): freed tabs, holds, processes. Each runs once. */
  const closers: Array<() => void> = [];
  const runClosers = () => { for (const f of closers.splice(0)) { try { f(); } catch { /* one that fails must not keep the rest from running */ } } };

  /** Throws the cap words when a paid call may not start (the chat's cap, an unknown spend under a cap, the parallel run's cap). It never asks the user: `capCheck` (above) is the one that does. */
  function quietCapCheck(): void {
    const cap = chatCap();
    const left = chatLeft();
    if (cap > 0) {
      if (spendUnknown()) throw new Error(SPEND_UNKNOWN_WORDS);
      if (left !== undefined && left <= USD_EPSILON) throw new Error(moneyWords(Math.max(left, 0), cap));
    }
    const parallelCap = deps.parallel?.capWords(id);
    if (parallelCap) throw new Error(parallelCap);
  }

  /**
   * `ctx.ask`: one question to a cheap model on a quiet one-off engine of the chat's provider: no tools, read-only, none of a subagent's rows and no cap question.
   * The model: the caller's, else for `native` the provider's `nativeSearch.model`, else `fetch.askModel`, else the provider's `small`, else the chat's own.
   * It runs inside a tool call, so its cost is a debit of the open turn, like a helper's.
   */
  async function askQuiet(o: { prompt: string; model?: string; native?: 'search' | 'image'; media?: Media[]; effort?: string; instructions?: false; judge?: true; /** Takes the cost, in place of the open turn. */ onPaid?: (paid: { cost?: number; unknownCost?: boolean }) => void }, signal: AbortSignal) {
    quietCapCheck();
    const cur = store.getSession(id)!;
    const man = deps.agentTools?.loaded?.('provider').find((m) => m.id === cur.engine)?.manifest as { small?: string; nativeSearch?: { model?: string } } | undefined;
    // W34 (D8): the caller's model > `fetch.askModel` (never for the goal judge) > the `ask` (or `goal`) role > the provider's small one.
    const askModel = o.judge ? undefined : readSetting(store, 'fetch.askModel') || undefined;
    const named = o.model ?? (o.native === 'search' ? man?.nativeSearch?.model : undefined) ?? askModel;
    const byRole = named ? undefined : roleUse(o.judge ? 'goal' : 'ask');
    const want = named ?? (byRole ? onRole(byRole) : undefined) ?? man?.small;
    const effort0 = o.effort ?? byRole?.effort;
    const r = want ? resolveSubagent(checkEnv(), { provider: cur.engine, model: cur.model ?? undefined, effort: undefined }, { step: 'ask', model: want, ...(effort0 ? { reasoning: effort0 } : {}) }) : { provider: cur.engine, ...(cur.model ? { model: cur.model } : {}), ...(o.effort ? { effort: o.effort } : {}) };
    if ('error' in r) throw new Error(r.error);
    await allowProvider(r.provider);
    const effort = 'effort' in r ? r.effort : undefined;
    const e = deps.makeEngine({ provider: r.provider, ...(r.model ? { model: r.model } : {}), ...(effort ? { effort } : {}), onApprove: async () => ({ behavior: 'deny', message: 'Not available here.' }), onLive: () => {}, ...hookMembers(), ...callsOf(() => 'chat', true) });
    const opts: OpenOptions & { native?: 'search' | 'image' } = { cwd, readOnly: true, pendingCards: () => [], policy: () => ({ mode: 'read-only', guards: [], allowShell: false }), ...(o.native ? { native: o.native } : {}), ...(o.instructions === false ? { instructions: false as const } : {}) };
    const s = await e.open(opts);
    const stop = () => { void s.interrupt().catch(() => {}); };
    signal.addEventListener('abort', stop, { once: true });
    let paid: { cost?: number; unknownCost?: boolean } = {};
    try {
      const res = await s.turn(o.prompt, o.media);
      paid = res;
      if (res.isError) throw new Error(res.text || 'The question failed.');
      return { text: res.text, ...(res.cost !== undefined ? { costUsd: res.cost } : {}), model: r.model ?? e.id, ...((res as { sources?: unknown[] }).sources ? { raw: (res as { sources?: unknown[] }).sources } : {}) };
    } catch (err) {
      paid = (err as { paid?: typeof paid } | null)?.paid ?? paid;
      throw err;
    } finally {
      signal.removeEventListener('abort', stop);
      if (o.onPaid) o.onPaid(paid);
      else {
        if (paid.cost !== undefined) { debit += paid.cost; helpersCost += paid.cost; }
        if (paid.unknownCost) helpersUnknown = true;
      }
      await s.close().catch(() => {});
    }
  }

  /** The members of a tool's ctx that need the session (`mods/types.ts` `ToolRunCtx`). */
  const toolHooks = (signal: AbortSignal): Pick<ToolRunCtx, 'outDir' | 'ask' | 'charge' | 'capCheck' | 'background' | 'stopChat' | 'parkChat' | 'lastUserSeq' | 'onClose' | 'hold' | 'env'> => ({
    outDir: outDirOf(),
    ask: (o) => askQuiet(o, signal),
    // Like a helper's cost: part of the open turn's spend. undefined: the price is not known.
    charge: (usd) => { if (usd === undefined) helpersUnknown = true; else { debit += usd; helpersCost += usd; } },
    capCheck: quietCapCheck,
    ...(deps.background ? { background: deps.background.forChat(id) } : {}),
    stopChat: () => { card('', 'stop', undefined, 'tool'); },
    ...(deps.parkChat ? { parkChat: () => deps.parkChat!(id) } : {}),
    lastUserSeq: () => store.readLog(id).reduce((n, r) => (r.type === 'message' && (r.data as { role?: unknown; by?: unknown } | null)?.role === 'user' && (r.data as { by?: unknown }).by !== 'reins' ? r.seq : n), 0),
    onClose: (fn) => { closers.push(fn); },
    hold: (name, words, stop) => {
      if (!deps.holds) return () => {};
      const release = deps.holds.hold(id, store.getSession(id)?.title ?? id, name, words, stop);
      closers.push(release);
      return release;
    },
    env: deps.env ?? (() => process.env),
  });

  /** The whole ctx of a tool mod's call or preview. */
  function runCtx(signal: AbortSignal): ToolRunCtx {
    const cur = store.getSession(id)!;
    const takes = deps.agentTools?.resultAccepts?.(cur.engine, cur.model ?? undefined) ?? [];
    return {
      cwd, sessionId: id, provider: cur.engine, home: dir, signal, fenced: ownFence, redact: redactText, has: (s) => !!deps.redactor?.has(s),
      putMedia: (buf, name) => putMedia(dir, Readable.from([buf]), name, redactText),
      mediaPath: (sha) => { const p = pathOf(dir, sha); return p && fs.existsSync(p) ? p : undefined; },
      accepts: (mime) => takes.includes(mime), loaded: (kind) => deps.agentTools?.loaded?.(kind) ?? [],
      setting: (key) => (key in SETTINGS ? readSetting(store, key as keyof typeof SETTINGS) : store.getSetting(key)),
      ...toolHooks(signal),
    };
  }

  /** What a tool shows under its card (`ToolDef.preview`): an image and words. A throw, or no answer in 5 s, is no preview; the card still asks. */
  async function previewOf(t: RegisteredTool, input: Record<string, unknown>): Promise<{ text?: string; media?: Media[] } | undefined> {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        t.preview!(input, runCtx(ac.signal)),
        new Promise<undefined>((r) => { timer = setTimeout(() => { ac.abort(); r(undefined); }, PREVIEW_MS); }),
      ]);
    } catch { return undefined; } finally { clearTimeout(timer); }
  }

  /** A tool mod's tool: runs at once (like the backend's tools it never touches the chat, so a playbook run does not refuse it). A throw is words the agent reads. */
  function callTool(t: RegisteredTool, args: unknown): Promise<string | { text: string; media: Media[]; show?: true }> {
    const input = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
    return stoppable(async (signal) => {
      try {
        const r = await t.run(input, runCtx(signal));
        return t.show && typeof r === 'object' ? { ...r, show: true as const } : r;   // the engine carries `show` onto the tool_result (K0b2)
      } catch (e) {
        return `Not done: ${t.spec.name} failed (${redactText(msg(e))}).`;
      }
    });
  }

  /**
   * The app's own click (Read aloud, voice input): the registered tool `name` runs with no card and no turn, on `signal`. Its cost is summed here, not into
   * the next turn; a cost that is not 0, or is unknown, is a `media_spent` row (`spentOf` counts it). A throw is the caller's.
   */
  async function runTool(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<string | { text: string; media: Media[] }> {
    const t = registered(name);
    if (!t) throw new Error(`No ${name} tool is installed.`);
    let cost = 0;
    let unknown = false;
    try {
      return await t.run(input, { ...runCtx(signal), charge: (usd) => { if (usd === undefined) unknown = true; else cost += usd; } });
    } finally {
      if (cost > 0 || unknown) log('media_spent', { what: name, ...(cost > 0 ? { cost } : {}), ...(unknown ? { unknown: true } : {}) });
    }
  }

  /** The agent tools that need the chat idle, by name (the loader, the memory tool and MCP tools answer before the busy check). */
  const CALLS: Record<string, (a: Record<string, unknown>) => string | Promise<string>> = {
    reins_parallel: (a) => callParallel(a),
    reins_helpers: (a) => callHelpers(a),
    reins_run_playbook: (a) => callPlaybook(a),
  };

  /** The agent's tool call. It runs only after a yes for that tool, and uses the yes up. Every refusal is plain words the agent reads and falls back on. */
  async function agentCall(outer: string, outerArgs: unknown): Promise<string | { text: string; media: Media[]; show?: true }> {
    const un = unwrap(outer, outerArgs);
    if (un !== undefined && 'refuse' in un) return approved.delete(outer) ? un.refuse : NOT_APPROVED_WORDS;
    const { name, input: args } = un ?? { name: outer, input: outerArgs };
    if (!approved.delete(name)) return NOT_APPROVED_WORDS;
    if (name === 'reins_memory') return callMemory(args);   // before the busy check: a playbook run holding the chat does not refuse it
    if (name === 'reins_skill' && deps.agentTools) return callSkill(args);   // same: a step's skill that turns out wrong is fixed in the run where it fails
    if (hosted.has(name)) return callBackend(name, args);   // the memory backend's tool: same, it never touches the chat
    const mod = registered(name);
    if (mod) return callTool(mod, args);   // a tool mod's tool (W32): same
    const mcp = mcpItem(name);
    if (mcp) {   // an MCP server's tool: same, before the busy check. A call implies the load: it waits for a starting server (a Stop ends it) and marks the item loaded.
      if (!loaded.has(mcp.id)) { const l = await stoppable((signal) => loadItem(findCtx(signal), mcp.id)); if (l.error) return l.text; }
      return callMcp(name, args);
    }
    if (name === 'reins_find' || name === 'reins_load') return stoppable((signal) => callLoader(name, args, signal));   // before the busy check too: it only reads
    if (run) return BUSY_CHAT_WORDS;
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
    const handler = CALLS[name];
    try {
      return handler ? await handler(a) : `There is no tool ${name}.`;
    } catch (e) {
      return `Not done: Reins could not run this tool (${redactText(msg(e))}). Do the job in this chat.`;
    }
  }

  // W31 T6: the background review (after Hermes's background_review). When a plain turn ends and enough tool calls (`reviewEvery`) or user turns have passed since the last review,
  // a separate agent reads the chat and saves what lasts (reins_skill, memory). The chat is never held up.
  // ponytail: the mark is in memory only, so a restart counts from the reopen; one review at a time per chat.
  let reviewMark = store.readLog(id).at(-1)?.seq ?? 0;
  let reviewFailNoted = false;
  let reviewing: Promise<void> | undefined;
  let reviewOff = false;
  let reviewHold = false;   // `reins ask`: the review starts when ask says so, not by itself, so ask can print its line and wait
  let reviewStop: (() => Promise<void>) | undefined;
  function reviewDue(): { skill: boolean; memory: boolean } | undefined {
    if (reviewOff || reviewing || run || closed || stopping || !deps.agentTools || deps.parallel?.fenced(id) || !readSetting(store, 'review')) return undefined;
    const rows = store.readLog(id, reviewMark);
    return dueOf(rows, { every: readSetting(store, 'reviewEvery'), memoryOn: hosted.size > 0 });
  }
  /** Starts a review when one is due; true while one runs. */
  function reviewSoon(mid = false): boolean {
    const due = reviewDue();
    if (due) {
      reviewMark = store.readLog(id, reviewMark).at(-1)?.seq ?? reviewMark;
      inSlot(runReview(due, mid).then(() => (mid ? undefined : learnIfDue())));   // W40: the learn pass follows the review, in the same slot; W52: not after a mid-turn one
    } else if (!reviewing && !mid) {
      const pass = learnIfDue();
      if (pass) inSlot(pass);
    }
    return !!reviewing;
  }
  /** The one place for background work after a turn: a review, a learn pass, or both in turn. */
  function inSlot(work: Promise<unknown>): void {
    reviewing = work.then(() => {}).catch(() => {}).finally(() => { reviewing = undefined; reviewStop = undefined; });
  }
  async function runReview(due: { skill: boolean; memory: boolean }, mid = false): Promise<void> {
    const from = store.readLog(id).at(-1)?.seq ?? 0;
    const canSave = ownFence || autoOn();   // as the agent's own saves: no card, because nobody is waiting
    const ac = new AbortController();
    const memTools = new Set<string>();
    let stored = 0;
    let skillSaved = false;
    const allowed = (n: string) => REVIEW_TOOLS.has(n) || memTools.has(n);
    const no = (n: string) => `${n} is not allowed in a review. Use only reins_find, reins_load, reins_skill${memTools.size ? ' and the memory tools' : ''}, and call them by name.`;
    // The review reads skills with its own "loaded" set: it must not mark anything loaded in the chat.
    const ctx = (): FindCtx => ({ ...findCtx(ac.signal), loaded: new Set(), specs: () => [], mcp: { tools: () => NO_MCP, one: async () => NO_MCP }, note: () => {} });
    const model = readSetting(store, 'reviewModel');
    const byRole = model ? undefined : roleFor(roleList(), 'bgreview');   // W34 (D8): `reviewModel` > the bgreview role > the chat's
    let child: SubagentOpened | undefined;
    let answer = '';
    let failed: string | undefined;
    let paid: { cost?: number; unknownCost?: boolean } = {};
    reviewStop = async () => { ac.abort(); await child?.session.interrupt().catch(() => {}); };   // a close or a server stop ends it at once
    try {
      child = await openSubagent({ step: 'review', title: 'review', ...(model ? { model } : {}), ...(byRole ? { role: byRole } : {}), policy: () => ({ mode: 'read-only', guards: [], allowShell: false }) }, {
        specs: AGENT_TOOL_SPECS.filter((t) => REVIEW_TOOLS.has(t.name)),
        approve: async (r) => (allowed(r.agent ?? r.tool) ? { behavior: 'allow' } : { behavior: 'deny', message: no(r.agent ?? r.tool) }),
        preTool: async (tool) => (allowed(tool) ? undefined : no(tool)),
        ...(due.memory && deps.memory ? { hostConfig: async (host: string) => {
          const cfg = await deps.memory!.hostConfig(host, cwd).catch(() => undefined);
          const tools = cfg?.tools ?? [];
          for (const t of tools) memTools.add(t.name);
          return cfg && { ...cfg, tools };
        } } : {}),
        call: async (name, args) => {
          if (!allowed(name)) return no(name);
          if (name === 'reins_find' || name === 'reins_load') return callLoader(name, args, ac.signal, ctx());
          if (name === 'reins_skill') {
            if (!canSave) return NO_SAVE_WORDS;
            if (skillSaved) return 'Not saved: a review saves one skill change at most. End your answer now.';
            const said = callSkill(args, 'review');
            skillSaved = said.startsWith('Saved ');
            return said;
          }
          const said = await callBackend(name, args, 'review');
          if (deps.memory?.writes(name) && deps.memory.storedId?.(said)) stored++;   // only what memory took
          return said;
        },
      }, callsOf(() => 'review', false));
      if (ac.signal.aborted) return;
      const r = await child.session.turn(reviewPrompt({ skill: due.skill, memory: due.memory, memTools: [...memTools], canSave, mid, chat: transcript(store.readLog(id), redactText) }));
      answer = r.text.trim();
      paid = r;
    } catch (e) {
      failed = redactText(msg(e));
      paid = (e as { paid?: typeof paid } | null)?.paid ?? { unknownCost: true };
    } finally {
      await child?.session.close().catch(() => {});
    }
    if (closed || stopping || ac.signal.aborted) return;
    // Its cost joins the chat's, as a helper's does; an unknown one stays unknown.
    if (child) log('turn_ended', { text: '', by: 'review', ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(paid.unknownCost || paid.cost === undefined ? { unknown: true } : {}) });
    // One failure note per chat: a chat at its limit would otherwise repeat it every review.
    if (failed !== undefined) { if (!reviewFailNoted) log('note', { text: `Reins could not review this chat: ${failed}`, review: true }); reviewFailNoted = true; return; }
    const saved = store.readLog(id, from).flatMap((r) => { const d = r.data as { skill?: unknown; action?: unknown; by?: unknown } | null; return r.type === 'note' && typeof d?.skill === 'string' && d.by === 'review' ? [`the skill ${d.skill} (${String(d.action)})`] : []; });
    const parts = [...(saved.length ? [`saved ${saved.join(', ')}`] : []), ...(stored ? [`stored ${stored} memory finding${stored === 1 ? '' : 's'}`] : [])];
    const nothing = !answer || /^nothing to save\.?$/i.test(answer);
    if (!parts.length && (nothing || canSave)) return;   // W50: "nothing to save" is no note
    log('note', { text: `Reins reviewed this chat: ${parts.length ? `${parts.join('; ')}.` : `not saved, because saving needs your yes. It would change: ${redactText(answer).slice(0, 800)}`}`, review: true, saved, memory: stored });
  }

  // W40 (spec 2.1, 2.4, 2.5): the learn pass. Two tool-less quiet calls that answer JSON; the code here applies the answer. When it runs: `learnIfDue` below.
  interface Lesson { why: NonNullable<LearnLine['why']>; saved: () => void }
  const learnedWords = (what: string, lineId: string): string => learned(redactText(what), codeOf(lineId, [...listChanges(dir).map((c) => c.id), lineId]));
  const LEARN_ROWS = 50;
  const LEARN_BATCH = 10;
  const LEARN_IDLE_MS = 5 * 60_000;
  const LEARN_TIMEOUT_MS = 60_000;
  // The newest row a pass has read. ponytail: memory only, so a restart counts from the reopen.
  let learnMark = reviewMark;
  let learnTimer: ReturnType<typeof setTimeout> | undefined;
  let learning: Promise<void> | undefined;
  const learnAbort = new AbortController();
  const noted = new Set<string>();
  /** Says `text` once: `key` carries what "once" means (the chat, or the day). ponytail: memory only, so a restart may say it again. */
  function noteOnce(text: string, key = text): void {
    if (!noted.has(key)) { noted.add(key); log('note', { text }); }
  }
  const today = (text: string) => `${new Date().toDateString()}|${text}`;

  /** The model of both calls (`pickModel`): the words to say when there is none. */
  function learnModel(): { provider: string; model?: string; effort?: string; capped: boolean } | { skip: string } {
    const cur = store.getSession(id)!;
    const man = deps.agentTools?.loaded?.('provider').find((m) => m.id === cur.engine)?.manifest as { small?: string } | undefined;
    const byRole = roleRun(roleFor(roleList(), 'bgreview'));
    const prices = deps.learnPrices?.(cur.engine, cur.model ?? undefined);
    const picked = pickModel({ roleModel: byRole, small: man?.small, catalog: prices?.catalog ?? [], chat: prices?.chat });
    if ('skip' in picked) return picked;
    const want = 'role' in picked ? onRole(picked.role) : 'small' in picked ? `${cur.engine}:${picked.small}` : 'model' in picked ? `${cur.engine}:${picked.model}` : undefined;
    const effort = 'role' in picked ? picked.role.effort : undefined;
    const r = want ? resolveSubagent(checkEnv(), { provider: cur.engine }, { step: 'learn', model: want, ...(effort ? { reasoning: effort } : {}) }) : { provider: cur.engine, ...(cur.model ? { model: cur.model } : {}) };
    if ('error' in r) throw new Error(r.error);
    // Reins' own loop refuses a cap on a model with no price: such a model is limited by `learn.dayPasses` only.
    return { ...r, capped: deps.priced?.(r.provider, r.model) !== false };
  }

  /** As `askQuiet`, but the cost is its own row (no open turn to debit), with a spend cap and no instructions. */
  async function learnQuiet(prompt: string, on: Exclude<ReturnType<typeof learnModel>, { skip: string }>, maxUsd: number, spend: { calls: number; usd: number; unknown: boolean }, by: 'learn' | 'btw' = 'learn'): Promise<string> {
    quietCapCheck();
    await allowProvider(on.provider);
    const e = deps.makeEngine({ provider: on.provider, ...(on.model ? { model: on.model } : {}), ...(on.effort ? { effort: on.effort } : {}), onApprove: async () => ({ behavior: 'deny', message: 'Not available here.' }), onLive: () => {}, ...hookMembers(), ...callsOf(() => (by === 'btw' ? 'chat' : by), false) });
    const s = await e.open({ cwd, readOnly: true, pendingCards: () => [], policy: () => ({ mode: 'read-only', guards: [], allowShell: false }), instructions: false, ...(on.capped ? { maxUsd } : {}) });
    const stop = () => { void s.interrupt().catch(() => {}); };
    learnAbort.signal.addEventListener('abort', stop, { once: true });
    let paid: { cost?: number; unknownCost?: boolean } = { unknownCost: true };
    spend.calls++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (learnAbort.signal.aborted) throw new Error('stopped');
      const late = new Promise<never>((_, no) => {
        timer = setTimeout(() => { stop(); no(new Error('the model did not answer in time')); }, deps.learnTimeoutMs ?? LEARN_TIMEOUT_MS);
        timer.unref();
      });
      const res = await Promise.race([s.turn(prompt), late]);
      paid = res;
      if (res.isError) throw new Error(res.text || 'The question failed.');
      return res.text;
    } catch (err) {
      paid = (err as { paid?: typeof paid } | null)?.paid ?? paid;
      throw err;
    } finally {
      clearTimeout(timer);
      learnAbort.signal.removeEventListener('abort', stop);
      const unknown = !!paid.unknownCost || paid.cost === undefined;
      spend.usd += paid.cost ?? 0;
      spend.unknown ||= unknown;
      if (by === 'btw') { if (!closed && (unknown || paid.cost)) log('media_spent', { what: by, ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(unknown ? { unknown: true } : {}) }); }   // never a turn_ended: the turn beside it goes on
      else if (!closed && !learnAbort.signal.aborted) log('turn_ended', { text: '', by, ...(paid.cost !== undefined ? { cost: paid.cost } : {}), ...(unknown ? { unknown: true } : {}) });
      await s.close().catch(() => {});
    }
  }

  /** `/btw`: a side question, answered beside the work by the chat's own model. The turn goes on, and nothing of it reaches the chat's conversation. */
  function btw(text: string): Ack {
    if (closed || stopping) return conflict('This chat is closing. Try again in a moment.');
    const cur = store.getSession(id)!;
    const past = transcript(liveRows(redactedRows()), redactText);
    log('btw', { text });
    const prompt = `Answer a side question about the chat below. Another assistant does the chat's work: do not go on with it, only answer, briefly. You may read files; you cannot change any.\n\n<chat>\n${past}\n</chat>\n\nThe side question:\n${text}`;
    void learnQuiet(prompt, { provider: cur.engine, ...(cur.model ? { model: cur.model } : {}), ...(cur.effort ? { effort: cur.effort } : {}), capped: false }, 0, { calls: 0, usd: 0, unknown: false }, 'btw')
      .then((answer) => ({ text: answer }), (e: unknown) => ({ error: (e as Error).message }))
      .then((r) => { if (!closed) log('btw_answer', r); });
    return { ok: true };
  }

  /** The chat's rows with the owner's words and the replies redacted, before anything is cut from them: a cut must not leave half a key. */
  const redactedRows = (): LogRow[] => store.readLog(id).map((r) => {
    if (r.type !== 'message' && r.type !== 'card_queued' && r.type !== 'turn_ended') return r;
    const d = { ...(r.data as Record<string, unknown>) };
    for (const k of ['text', 'card']) if (typeof d[k] === 'string') d[k] = redactText(d[k] as string);
    return { ...r, data: d };
  });

  async function runLearn(fromSeq: number): Promise<void> {
    const stopped = () => closed || stopping || learnAbort.signal.aborted;
    if (stopped() || deps.parallel?.fenced(id) || !readSetting(store, 'learn.on')) return;
    const rows = redactedRows();
    let collected = collect(rows, fromSeq);
    const signals = new Map<number, Signal['signal']>(freeSignals(rows, fromSeq).map((s) => [s.n, s.signal]));
    // More than 50 waiting rows: this pass ends at the 50th, and the mark leaves the rest to the next one.
    let unflagged = collected.filter((c) => !signals.has(c.n));
    let upTo = rows.at(-1)?.seq ?? 0;
    if (unflagged.length > LEARN_ROWS) {
      unflagged = unflagged.slice(0, LEARN_ROWS);
      upTo = unflagged.at(-1)!.n;
      collected = collected.filter((c) => c.n <= upTo);
      for (const n of [...signals.keys()]) if (n > upTo) signals.delete(n);
    }
    if (!unflagged.length && !signals.size) return;
    const spend = { calls: 0, usd: 0, unknown: false };
    let flagged: Array<LearnItem & { signal?: Signal['signal'] }> = [];
    let bad: string | undefined;
    try {
      const room = passRoom(dir, { dayPasses: readSetting(store, 'learn.dayPasses'), dayUsd: readSetting(store, 'learn.dayUsd') });
      if ('stop' in room) { noteOnce(room.stop, today(room.stop)); return; }
      const on = learnModel();
      if ('skip' in on) { noteOnce(on.skip); return; }
      learnMark = Math.max(learnMark, upTo);   // a pass that could not start leaves the rows for the next chance
      let found: number[] = [];
      if (unflagged.length) {
        const answer = parseFlags(await learnQuiet(classifyPrompt(unflagged), on, room.maxUsd1, spend), unflagged);
        if ('bad' in answer) bad = answer.bad; else found = answer;
      }
      // A first message with a rule phrase has no reply before it, so it is not a collected row.
      const first = rows.filter((r) => signals.has(r.seq) && !collected.some((c) => c.n === r.seq))
        .map((r) => ({ n: r.seq, owner: String((r.data as { text?: unknown }).text).slice(0, 500), tail: '' }));
      flagged = [...first, ...collected.filter((c) => signals.has(c.n) || found.includes(c.n))]
        .map((c) => { const signal = signals.get(c.n); return { ...c, ...(signal ? { signal } : {}) }; });
      // A bad classifier answer ends the pass: nothing is saved from it.
      if (bad === undefined && flagged.length && !stopped()) bad = await lesson(rows, flagged, on, room.maxUsd2, spend);
    } catch (e) {
      bad = redactText(msg(e));
    } finally {
      if (spend.calls) {
        try { appendLine(dir, { v: 1, pass: true, rows: collected.length, flagged: flagged.length, spent: spend.usd, unknown: spend.unknown, at: Date.now(), session: id }); } catch { /* the pass then does not count to today */ }
      }
    }
    if (bad !== undefined && !stopped()) noteOnce(failed(bad), 'failed');
  }

  /** The finder items of the home skills and playbooks: what a new skill is compared with. */
  function homeSkillItems(): Item[] {
    const home = new Set(usableSkills(deps.agentTools?.skills?.(cwd) ?? []).filter((s) => s.source === 'home').map((s) => s.name));
    return items(findCtx()).filter((i) => (i.kind === 'skill' || i.kind === 'playbook') && home.has(i.name));
  }

  /** Step 2: asks for the actions and saves those that pass. The words of a bad answer, else undefined. */
  async function lesson(rows: LogRow[], flagged: Array<LearnItem & { signal?: Signal['signal'] }>, on: Exclude<ReturnType<typeof learnModel>, { skip: string }>, maxUsd: number, spend: { calls: number; usd: number; unknown: boolean }): Promise<string | undefined> {
    const skills = usableSkills(deps.agentTools?.skills?.(cwd) ?? []);
    const home = skills.filter((s) => s.source === 'home');
    const homeItems = homeSkillItems();
    const info = (name: string) => ({ name, description: skills.find((s) => s.name === name)?.description ?? '' });
    const skillBody = (name: string): string | undefined => {
      const s = home.find((x) => x.name === name);
      const folder = s && homeSkillDir(dir, name);
      if (!folder) return undefined;
      const file = path.join(folder, s.playbook ? 'playbook.reins.md' : 'SKILL.md');
      try { return fs.lstatSync(file).isFile() ? fs.readFileSync(file, 'utf8') : undefined; } catch { return undefined; }
    };
    const input = lessonInput({
      flagged,
      inUse: inUse(liveRows(rows)).map((i) => info(i.slice(i.indexOf(':') + 1))),
      skillText: skillBody,
      suggested: suggest(flagged.map((f) => f.owner).join('\n'), homeItems, new Set()).map((i) => info(i.name)),
      memory: deps.memoryFiles?.block(cwd).text ?? '',
      undone: undoneQuotes(dir, 30),
      redact: redactText,
    });
    const actions = parseActions(await learnQuiet(lessonPrompt(input), on, maxUsd, spend));
    if ('bad' in actions) return actions.bad;
    for (const a of actions) {
      if (closed || stopping || learnAbort.signal.aborted) break;
      await applyLesson(a, flagged, (name, description) => nearSkill(name, description, homeItems));
    }
    return undefined;
  }

  async function applyLesson(a: LearnAction, flagged: Array<LearnItem & { signal?: Signal['signal'] }>, similar: (name: string, description: string) => string | undefined): Promise<void> {
    const check = checkLearnSave(a, { flagged, similar, dayCount: dayCount(dir), dayMax: readSetting(store, 'learn.dayMax') });
    if (check) {
      if (check.cap) noteOnce(check.refused, today('cap')); else log('note', { text: redactText(check.refused) });
      return;
    }
    const from = flagged.find((f) => f.n === a.why_seq[0])!;
    let saved = false;
    const why: Lesson = { why: { signal: from.signal ?? 'model', quote: from.owner.slice(0, 200) }, saved: () => { saved = true; } };
    const { tool, input } = toWriterArgs(a);
    const answer = tool === 'reins_memory' ? await callMemory(input, why) : deps.agentTools ? callSkill(input, 'learn', why) : undefined;
    // The writer's own refusal (a key, an old_text that is not there, a skill that is not a home one). A rule that is there already is silent.
    if (!saved && answer && (tool === 'reins_skill' || answer.startsWith('Not '))) log('note', { text: redactText(answer) });
  }

  /** Runs a pass over the rows after `fromSeq` now; the one that runs already, when one does. */
  const learnNow = (fromSeq = 0): Promise<void> => (learning ??= runLearn(fromSeq).finally(() => { learning = undefined; }));

  /**
   * Spec 2.1: a pass is due on a free signal or 10 waiting rows; `idle` (the timer) takes any. With fewer rows the timer starts.
   * ponytail: rows still waiting when the chat closes or the process ends are never read, so closing is not delayed.
   */
  function learnIfDue(idle = false): Promise<void> | undefined {
    clearTimeout(learnTimer);
    if (reviewHold || reviewOff || learning || run || closed || stopping || learnAbort.signal.aborted || !deps.agentTools || deps.parallel?.fenced(id)) return undefined;
    const rows = store.readLog(id);
    const last = rows.at(-1)?.seq ?? 0;
    // Words written while learning is off are not read when it is on again.
    if (!readSetting(store, 'learn.on')) { learnMark = last; return undefined; }
    const waiting = collect(rows, learnMark).length;
    if (freeSignals(rows, learnMark).length || waiting >= (idle ? 1 : LEARN_BATCH)) {
      // Rows that came while the pass ran get their own timer. None new (also a pass that could not start): no timer, or it would retry forever.
      return learnNow(learnMark).then(() => { if (!closed && !learnAbort.signal.aborted && collect(store.readLog(id), Math.max(last, learnMark)).length) armLearn(); });
    }
    if (waiting) armLearn();
    return undefined;
  }
  function armLearn(): void {
    clearTimeout(learnTimer);
    learnTimer = setTimeout(() => {
      if (busy || reviewing) return;   // the turn's end, or the review's, asks again
      const pass = learnIfDue(true);
      if (pass) inSlot(pass);
    }, deps.learnIdleMs ?? LEARN_IDLE_MS);
    learnTimer.unref();
  }

  /** The text of a skill for the agent or for an attach: its folder is read as the file tools read the project (bounded, secrets redacted). */
  const redactSkill = (t: string, max?: number) => { const r = redactText(t); return max === undefined ? r : r.slice(0, max); };
  const skillText = (skill: Skill, file?: string, max?: number) => readSkill(skill, file, { redact: redactSkill, ...(max !== undefined ? { max } : {}) });
  /** The texts of skills that go in one message: they share the room, so a few long ones cannot fill the window. */
  async function skillTexts(list: Skill[], max: number | undefined) {
    const out: Array<Awaited<ReturnType<typeof readSkill>>> = [];
    let used = 0;
    for (const k of list) {
      const got = await skillText(k, undefined, skillRoom(used, max));
      used += got.text.length;
      out.push(got);
    }
    return out;
  }

  // The loader (W26): what a chat can find, read from the registry data through `FindCtx`, built on each call. `loadable`: the Reins tools this chat may load (set at open).
  let loadable: Array<AgentToolSpec & { triggers?: string[] }> = [];
  /** The names of the tools in the tool list of this chat (set at open): the loader and the memory tool. */
  let offered = new Set<string>();
  const NO_MCP: Seen = { tools: [], notes: [], starting: [] };
  const findCtx = (signal: AbortSignal = new AbortController().signal, max?: number): FindCtx => {
    const skills = () => usableSkills(deps.agentTools?.skills?.(cwd) ?? []);
    const left = chatLeft();
    return {
      skills,
      readSkill: async (name, file) => {
        const r = await skillText(skills().find((s) => s.name === name)!, file, max ?? await live?.skillMax?.());
        if (r.error) throw new Refuse(r.text);
        return r.text;
      },
      playbooks: () => (deps.agentTools ? [...withWork(deps.agentTools.workflows(cwd)), ...deps.agentTools.templates()] : []),
      check: { ...(left !== undefined ? { chatLeft: left } : {}), hasCheck: !!deps.safety?.check(cwd) },
      blocks: () => deps.agentTools?.blocks() ?? [],
      blockHelp: STEP_KINDS,
      specs: () => loadable,
      mcp: { tools: () => deps.mcp?.tools(cwd) ?? NO_MCP, one: async (serverId, sig) => (deps.mcp ? deps.mcp.one(cwd, serverId, sig) : NO_MCP) },
      loaded, signal,
      note: (text) => log('note', { text }, runId),
    };
  };
  /** The item a tool name stands for, when this chat may call it by that name: its call is that name. `resolve` names any `mcp__x__y`, so a made-up server counts only while it is starting. */
  function knownItem(name: string): Item | undefined {
    if (offered.has(name) || hosted.has(name) || TOOLS.some((t) => t.name === name)) return undefined;
    const ctx = findCtx();
    const r = resolve(ctx, name);
    if ('error' in r || callOf(r.item, {})?.name !== name) return undefined;
    const { item } = r;
    return items(ctx).some((i) => i.id === item.id) || (item.server !== undefined && ctx.mcp.tools().startingIds?.includes(item.server)) ? item : undefined;
  }
  /** The MCP tool item a name stands for (live, from the cache, or of a starting server). The `--yes` deny and the implied load read it. */
  const mcpItem = (name: string): Item | undefined => {
    if (offered.has(name) || hosted.has(name)) return undefined;
    const r = resolve(findCtx(), name);
    return 'item' in r && r.item.server !== undefined && callOf(r.item, {})?.name === name ? r.item : undefined;
  };

  type Inner = { name: string; input: unknown } | { refuse: string };
  /**
   * `reins_call { id, input }` as the tool it stands for, or the words that refuse it; undefined for any other call. The one place that knows the proxy: the hooks, the card,
   * the `--yes` deny, the cost words and the call itself all read the inner tool. A fixed tool or a memory backend tool named in the id runs as itself (models wrap them by habit);
   * a loop tool is always loaded; anything else the id finds runs, and the load is implied (`agentCall`); a skill or a block is read, not called. A tool called by its real name
   * (`known`, the engine's check) is the same call without the proxy.
   */
  function unwrap(name: string, args: unknown): Inner | undefined {
    if (name !== 'reins_call') return knownItem(name) ? { name, input: args } : undefined;
    const a = (args && typeof args === 'object' ? args : {}) as { id?: unknown; input?: unknown };
    const id = typeof a.id === 'string' ? a.id.trim() : '';
    const input = a.input && typeof a.input === 'object' && !Array.isArray(a.input) ? a.input as Record<string, unknown> : {};
    const bare = id.replace(/^tool:/, '');
    if (bare !== name && (offered.has(bare) || hosted.has(bare))) return { name: bare, input };
    if (bare === name || TOOLS.some((t) => t.name === bare)) return { refuse: `${bare} is always loaded; call ${bare} directly.` };
    const r = resolve(findCtx(), id);
    if ('error' in r) return { refuse: r.text };
    return callOf(r.item, input) ?? { refuse: `${r.item.id} is read, not called. Read it with reins_load.` };
  }
  /**
   * The item a tool call concerns, for the engine's unloading of stale loads (`OpenOptions.itemOf`): `reins_load`, `reins_call` and a call by the tool's real name all
   * give the same id. A fixed or hosted tool named in a `reins_call` is no item (as `unwrap` reads it). `unloadable`: the item's row marks it (MCP and Reins tools, not skills or playbooks).
   */
  function itemOf(name: string, args: unknown): { id: string; load: boolean; unloadable: boolean } | undefined {
    const id = ((args as { id?: unknown } | null)?.id as string | undefined)?.trim?.() ?? '';
    let item: Item | undefined;
    if (name === 'reins_load' || name === 'reins_call') {
      const bare = id.replace(/^tool:/, '');
      if (name === 'reins_call' && (offered.has(bare) || hosted.has(bare) || TOOLS.some((t) => t.name === bare))) return undefined;
      const r = resolve(findCtx(), id);
      item = 'item' in r ? r.item : undefined;
    } else item = knownItem(name);
    // A support file of a skill is data, not its rules: a long one is cut like any result.
    const file = item?.id.startsWith('skill:') && typeof (args as { file?: unknown }).file === 'string';
    return item ? { id: item.id, load: name === 'reins_load' && !file, unloadable: unloadable(item) } : undefined;
  }
  /** The tool a call really is (for the hooks): the inner one for reins_call, else the call itself. */
  const innerOf = (name: string, args: unknown): { name: string; input: unknown } => {
    const u = unwrap(name, args);
    return u !== undefined && 'name' in u ? u : { name, input: args };
  };

  /** reins_find and reins_load: the table of kinds answers both (`finder.ts`); a find waits only for a starting server its words name, a load of an MCP tool waits for its own server only (a Stop ends both). */
  async function callLoader(name: string, args: unknown, signal: AbortSignal, ctx = findCtx(signal)): Promise<string> {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
    const text = (k: string) => (typeof a[k] === 'string' ? a[k] as string : undefined);
    await deps.agentTools?.ready?.(cwd);
    return name === 'reins_find' ? await find(ctx, text('query') ?? '', text('kind')) : (await loadItem(ctx, text('id') ?? '', text('file'))).text;
  }

  /**
   * reins_skill: one save into `<home>/skills` (`skill-save.ts`), then one `note` row. The row carries what the app needs to show and undo it:
   * `skill`, `action`, `file` (the one changed; SKILL.md for create), `dir` (the skill folder), and for a patch or an overwritten file `backup` (a copy of the old bytes in `<home>/skill-undo`). No `backup` on a created skill or file: undo removes it.
   */
  function callSkill(args: unknown, by?: 'review' | 'learn', lesson?: Lesson): string {
    const a = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
    const taken = [...deps.agentTools!.workflows(cwd), ...deps.agentTools!.templates()].map((p) => p.id);
    const name = typeof a.name === 'string' ? a.name : '';
    const file = a.action === 'patch' ? (typeof a.file === 'string' ? a.file : 'SKILL.md') : a.action === 'file' && typeof a.file === 'string' ? a.file : 'SKILL.md';
    const folder = homeSkillDir(dir, name);
    const target = folder && (a.action === 'patch' || a.action === 'file') ? path.join(folder, ...file.split('/')) : undefined;
    let before: Buffer | undefined;
    try { before = target && fs.lstatSync(target).isFile() ? fs.readFileSync(target) : undefined; } catch { /* a new file */ }
    // W40 (spec 2.3 step 5): the review does not make a second skill for a job a home skill covers.
    if (by === 'review' && (a.action === 'create' || a.action === 'playbook')) {
      const like = nearSkill(name, typeof a.description === 'string' ? a.description : '', homeSkillItems());
      if (like !== undefined) return `A skill like this exists: ${like}. Patch it instead.`;
    }
    if (by && a.action === 'patch' && before && typeof a.old_text === 'string' && typeof a.text === 'string') {
      const long = growthRefusal(before.toString('utf8'), a.old_text, a.text);
      if (long) return long;
    }
    const r = saveSkill(args, { home: dir, skills: deps.agentTools!.skills?.(cwd) ?? [], playbookNames: taken, has: (s) => !!deps.redactor?.has(s) });
    forgetSkills();
    if ('refused' in r) return r.refused;
    const row: Record<string, unknown> = { text: `Saved the skill ${r.name} (${r.action}).`, skill: r.name, action: r.action, file, dir: path.join(dir, 'skills', r.name), ...(by ? { by } : {}) };   // `by: 'review'`: the chat shows it inside the review's line
    try { row.sha = shaOf(fs.readFileSync(path.join(homeSkillDir(dir, r.name)!, ...file.split('/')))); } catch { /* no hash: the line shows no Undo */ }
    if (before) {
      try {
        const backup = path.join(dir, 'skill-undo', r.name, `${Date.now()}-${file.replace(/\//g, '__')}`);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.writeFileSync(backup, before);
        row.backup = backup;
      } catch { delete row.sha; /* the save is done; the row then has no undo (a sha with no backup would let undo remove the file) */ }
    }
    const learn = newId();
    const what = r.action === 'create' || r.action === 'playbook' ? newSkill(r.action === 'create' ? 'skill' : 'playbook', r.name) : skillFix(r.name, file);
    log('note', { ...row, ...(lesson ? { text: learnedWords(what, learn) } : {}), learn });
    // No hash, or an old file with no copy of it: nothing safe to undo (undo would remove the file).
    const undo = typeof row.sha === 'string' && (!before || row.backup) ? { skill: r.name, action: r.action, file, sha: row.sha, ...(row.backup ? { backup: row.backup as string } : {}) } satisfies SkillRow : null;
    learnLine({ id: learn, kind: 'skill', by: by ?? 'agent', what, undo, ...(lesson ? { why: lesson.why } : {}) });
    lesson?.saved();
    return r.saved;
  }

  /** One line of `<home>/learned.jsonl` for the row just logged (W40). The save is done already, so a failed write is not the tool's failure. */
  function learnLine(line: Omit<LearnLine, 'v' | 'at' | 'chat'>): void {
    try {
      appendLine(dir, { v: 1, at: Date.now(), ...line, what: redactText(line.what), chat: { session: id, seq: store.readLog(id).at(-1)!.seq } });
    } catch { /* the change then has no line and no Undo */ }
  }
  /** A backend tool of `hostConfig`: through the memory backend's own client; a Stop aborts the wait like any memory wait. */
  async function callBackend(name: string, args: unknown, by: 'agent' | 'review' = 'agent'): Promise<string> {
    const ac = new AbortController();
    memTurns.add(ac);
    let answer: string;
    try { answer = await deps.memory!.callTool(cwd, name, args, ac.signal); } catch (e) {
      // W58: memory is down. Told to both: a red row (one while it is down), and the same words as the result.
      if (!(e as { down?: boolean }).down) throw e;
      const words = `Memory failed. ${redactText(msg(e))}`;
      if (words !== memoryDown) log('watch', watchRow('died', 'memory', 'Memory', words) as unknown as Record<string, unknown>, runId);
      memoryDown = words;
      return words;
    } finally { memTurns.delete(ac); }
    memoryDown = '';
    const made = deps.memory!.storedId?.(answer);
    if (made) {
      const title = (args as { title?: unknown } | null)?.title;
      learnLine({ id: newId(), kind: 'note', by, what: `a note in this project's memory${typeof title === 'string' && title ? `: "${redactText(title).slice(0, 200)}"` : ''} (${made})`, undo: null });
    }
    return answer;
  }

  /** An MCP tool of `hostConfig`: through the pool's client. A Stop aborts the wait and the client tells the server to cancel; the process stays up for the other chats. A failure throws, and the engine reports it as the result. */
  const callMcp = (name: string, args: unknown): Promise<{ text: string; media: Media[]; show: true }> =>
    stoppable(async (signal) => {
      try {
        return { ...(await deps.mcp!.call(cwd, name, args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {}, signal)), show: true as const };
      } catch (e) {
        // W49 T9: a server that died under the call is told to both: a row in the chat, and the same words as the result.
        const died = (e as { died?: { what: string; last?: string } }).died;
        if (!died) throw e;
        const w = watchRow('died', `mcp:${name}`, died.what, e instanceof Error ? e.message : String(e), died.last ? { last: died.last } : {});
        log('watch', w as unknown as Record<string, unknown>, runId);
        return { text: w.words, media: [], show: true as const };
      }
    });

  /** The memory tool: the whole input is checked in code (a field next to `ops` is a refusal too), then one batch, then one memory row of what changed. */
  async function callMemory(args: unknown, lesson?: Lesson): Promise<string> {
    const files = deps.memoryFiles;
    if (!files) return 'There is no tool reins_memory.';
    const a = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    const r = Object.keys(a).some((k) => k !== 'ops') ? { refused: WORDS.shape } : await files.apply(cwd, a.ops).catch((e: unknown) => ({ refused: WORDS.write('the memory files', redactText(msg(e))) }));
    if ('refused' in r) return r.refused;
    if (!r.changes.length) return r.answer;
    const safe = r.changes.map((c) => ({ ...c, ...(c.text !== undefined ? { text: redactText(c.text) } : {}), ...(c.old !== undefined ? { old: redactText(c.old) } : {}) }));
    // One memory row per batch, so it carries the first line's id; each change has its own line.
    const ids = safe.map(() => newId());
    const by = lesson ? 'learn' : 'agent';
    log('memory', { op: 'file', by, changes: safe, learn: ids[0] }, runId);
    safe.forEach((c, i) => {
      const what = c.op === 'add' ? ruleAdded(c.target, c.text!) : c.op === 'replace' ? ruleChanged(c.target, c.old!, c.text!) : `a removed rule in ${c.target === 'user' ? 'About you' : 'This project'}: "${c.old}"`;
      // A change that holds a key is not kept in the log, so it cannot be put back from there.
      const clean = c.text === r.changes[i]!.text && c.old === r.changes[i]!.old;
      if (lesson) log('note', { text: learnedWords(what, ids[i]!), learn: ids[i], ...(c.op !== 'remove' ? { rule: c.text, scope: c.target } : {}) });   // before the line: the line's seq is the chat row with Undo
      learnLine({ id: ids[i]!, kind: 'memory', by, what, undo: clean ? c : null, ...(c.target === 'project' ? { cwd } : {}), ...(lesson ? { why: lesson.why } : {}) });
    });
    lesson?.saved();
    return r.answer;
  }

  async function callParallel(a: Record<string, unknown>): Promise<string> {
    const t = deps.agentTools!;
    const repo = await t.repoOf(cwd);
    if (repo === undefined) return NOT_GIT_WORDS;
    const cap = chatCap();
    const left = chatLeft();
    if (cap > 0) {
      if (spendUnknown()) return SPEND_UNKNOWN_WORDS;
      if (left! <= USD_EPSILON) return moneyWords(Math.max(left!, 0), cap);
    }
    if (holdsKey(JSON.stringify(a))) return KEY_IN_IDENTITY;   // before the checks: their words repeat a name
    const checked = checkTasks(a.tasks, { repo, cwd }, undefined, rolesOffered());
    if ('refused' in checked) return checked.refused;
    if (t.openRunOn(repo)) return BUSY_WORDS;
    const taskRole = (role: string | undefined) => { const r = roleRun(role ?? roleFor(roleList(), 'parallel')); return r ? { model: onRole(r), ...(r.effort ? { effort: r.effort } : {}) } : undefined; };
    const prev = await t.preview(cwd, specFromTasks(checked.tasks, { roleModel: taskRole }));
    const pv = prev.body as { error?: string; noCommit?: boolean; dirty?: string[]; check?: string; install?: string };
    if (prev.status !== 200) return `Not started: ${pv.error ?? 'Reins could not look at the project.'} Do the job in this chat.`;
    if (pv.noCommit) return NO_COMMIT_WORDS;
    if (pv.dirty?.length) return DIRTY_WORDS;
    const context = contextOf(store.readLog(id), redactText);
    // Each task runs on this chat's provider, model and effort (not the default provider): a chat on Reins' own loop fans out on it too.
    const own = store.getSession(id)!;
    // A task's own model, then its role (or the `parallel` default role), then the chat's.
    const tasks = checked.tasks.map((x) => ({ name: x.name, prompt: `${x.prompt}\n\nThe whole job, for context:\n${context}`, ...(x.role ? { role: x.role } : {}), ...(x.why ? { why: x.why } : {}), ...(x.model ? { model: x.model } : !taskRole(x.role) && own.model ? { model: `${own.engine}:${own.model}` } : {}), ...(!x.model && taskRole(x.role) ? {} : own.effort ? { effort: own.effort } : {}) }));
    const spec = {
      ...specFromTasks(tasks, { roleModel: taskRole, ...(pv.check !== undefined ? { check: pv.check } : {}), ...(pv.install !== undefined ? { install: pv.install } : {}) }),
      ...(left !== undefined ? { capUsd: left } : {}),   // no cap unless the user set one for the chat
    };
    const started = await t.start(cwd, spec, id);
    const sb = started.body as { id?: string; error?: string };
    if (started.status === 409) return sb.error === BUSY_WORDS ? BUSY_WORDS : DIRTY_WORDS;
    if (started.status !== 200 || !sb.id) return `Not started: ${sb.error ?? 'Reins could not start the tasks.'} Do the job in this chat.`;
    log('note', { text: `Started ${tasks.length} tasks in parallel: ${redactText(tasks.map((x) => x.name).join(', '))}.`, run: sb.id });
    return `Started ${tasks.length} tasks in parallel (run ${sb.id}), each in its own copy of the project${left !== undefined ? `, up to $${+left.toFixed(2)} in all` : ''}. Tell the user in one line and end your turn.`;
  }

  /**
   * reins_helpers: the tasks run at once, each on its own engine through `openSubagent` (approvals, hooks, rows under its step), and the answers come back in this
   * turn. A helper with files writes only those (the siblings' files are guarded); one without only reads. Each is held to an equal share of what the chat limit has left.
   */
  async function callHelpers(a: Record<string, unknown>): Promise<string> {
    const cap = chatCap();
    const left = chatLeft();
    if (cap > 0) {
      if (spendUnknown()) return SPEND_UNKNOWN_WORDS;
      if (left! <= USD_EPSILON) return moneyWords(Math.max(left!, 0), cap);
    }
    if (holdsKey(JSON.stringify(a))) return KEY_IN_IDENTITY;
    const checked = checkTasks(a.tasks, { repo: cwd, cwd }, HELPERS_LIMITS, rolesOffered());
    if ('refused' in checked) return checked.refused;
    const { tasks } = checked;
    for (const t of tasks) {
      const mine = t.files.flatMap(forms);
      const held = [...bgFiles.values()].flat().find(([g]) => filesOverlap(mine, [g]));
      if (held) return `Not started: ${t.files.join(', ')} belong to background helper ${held[1]} until it ends.`;
    }
    const background = a.background === true;
    // The chat goes on while a background set runs, so it keeps one equal share for itself.
    const share = left === undefined ? undefined : left / (tasks.length + (background ? 1 : 0));
    if (background && !deps.background) return 'Not started: background work is not available here. Call again without background, or do the job in this chat.';
    const first = helperSeq;
    helperSeq += tasks.length;
    // Background: no debit, no helpersCost, no run id on the notes; the set's cost goes on its item and `bg_ended`.
    const kids = new Set<SubagentOpened>();
    let stopped = false;
    const failed: string[] = [];   // W49 T9: the helpers that ended in an error, as "name: why"
    let spent = 0;
    let spentUnknown = false;
    const rid = background ? undefined : runId;
    const one = async (t: (typeof tasks)[number], i: number) => {
      const step = `helper-${first + i + 1}`;
      if (background) bgSteps.add(step);
      const policy: Policy = t.files.length
        ? { ...PLAIN, guards: tasks.filter((_, j) => j !== i).flatMap((x) => x.files.flatMap(forms)), writeOnly: t.files.flatMap(forms) }
        : { mode: 'read-only', guards: [], allowShell: false };
      let child: SubagentOpened | undefined;
      let text: string;
      let paid: { cost?: number; unknownCost?: boolean } = {};
      let broke: string | undefined;
      try {
        // A foreground helper obeys the sets that run in the background; a background set's own files are its own.
        // W34 (D8): with a role map, a helper's model is its own `model`, else its `role`, else the helpers role; an empty map changes nothing.
        const mapped = rolesOffered() !== undefined;
        child = await openSubagent({
          step, title: t.name, policy: () => (background ? policy : withBgGuards(policy)), ...(share !== undefined ? { usdRoom: () => share } : {}),
          ...(t.model ? { model: t.model } : {}),
          ...(!t.model && mapped && (t.role ?? roleFor(roleList(), 'helpers')) ? { role: (t.role ?? roleFor(roleList(), 'helpers'))! } : {}),
        }, undefined, callsOf(() => 'helper', !background));
        kids.add(child);
        if (stopped) throw new Error('The helpers were stopped before this one started.');
        const effort = child.role ? roleMap()[child.role]?.effort : undefined;
        const on = mapped && child.model ? ` on ${child.role ? `${child.role}: ` : ''}${child.model}${effort ? `, ${effort}` : ''}${t.why ? ` (why: ${redactText(t.why)})` : ''}` : '';
        const hr = deps.projectRules?.(cwd, 'helper');
        // W56: a helper has no reins_load, so the skills its task names go in front of its prompt. A user-only one is never sent.
        const texts: string[] = [];
        const sent: string[] = [];
        let used = 0;
        for (const name of t.skills ?? []) {
          const skill = findCtx().skills().find((s) => s.name === name && !s.userOnly);
          const got = skill && await skillText(skill, undefined, skillRoom(used, await child.session.skillMax?.()));
          used += got?.text.length ?? 0;
          texts.push(!got ? `The skill ${name} is not installed here.` : got.text);
          if (got && !got.error) sent.push(name);
        }
        log('note', { text: `Helper ${first + i + 1} (${redactText(t.name)}) started${on}.${hr?.ids.length ? ` Rules sent (${hr.ids.join(', ')}).` : ''}${sent.length ? ` Skills sent (${sent.join(', ')}).` : ''}` }, rid);
        const r = await child.session.turn([...(hr?.text ? [hr.text] : []), ...texts, helperPrompt(t, i, tasks.length)].join('\n\n---\n\n'));
        text = r.text;
        paid = r;
      } catch (e) {
        broke = redactText(msg(e));
        text = `Not finished: ${broke}`;
        failed.push(`${redactText(t.name)}: ${broke}`);
        paid = (e as { paid?: typeof paid } | null)?.paid ?? { unknownCost: true };
      } finally {
        if (child) kids.delete(child);
        await child?.session.close().catch(() => {});
        bgSteps.delete(step);
      }
      // As each lands, the parent's next call is judged with the room that is really left.
      const spentWords = paid.cost === undefined ? '' : `, $${+paid.cost.toFixed(4)}`;
      const doneWords = `Helper ${first + i + 1} (${redactText(t.name)}) ${broke === undefined ? `done${spentWords}` : `did not finish: ${broke.replace(/\.$/, '')}${spentWords}`}.`;
      log('note', { text: doneWords }, rid);
      if (background) {
        bgChat.note(item.id, doneWords);   // the item's last line in the helpers list
        spent += paid.cost ?? 0;
        if (paid.unknownCost || paid.cost === undefined) spentUnknown = true;
      } else {
        if (paid.cost !== undefined) { debit += paid.cost; helpersCost += paid.cost; }
        if (paid.unknownCost || paid.cost === undefined) helpersUnknown = true;
      }
      return { t, text, cost: paid.cost };
    };
    const handback = (results: Array<{ t: { name: string }; text: string; cost: number | undefined }>) =>
      results.map(({ t, text, cost }) => `${handbackText(t.name, 'helper', text)}\n(cost ${cost === undefined ? 'not known' : `$${+cost.toFixed(4)}`})`).join('\n\n');
    if (!background) return handback(await Promise.all(tasks.map(one)));

    const bgChat = deps.background!.forChat(id);
    const steps = tasks.map((_, i) => `helper-${first + i + 1}`);
    const item = bgChat.start({ kind: 'helpers', name: redactText(tasks.map((t) => t.name).join(', ')), cwd, outDir: outDirOf(), held: { stop: () => {
      stopped = true;
      for (const k of [...kids]) void k.session.close().catch(() => {});
      for (const s of steps) closeQuestions('the helpers were stopped', 'tool', s);
    } } });
    if (share !== undefined) bgMoney.set(item.id, share * tasks.length);
    bgFiles.set(item.id, tasks.flatMap((t) => t.files.flatMap(forms).map((g): [string, string] => [g, redactText(t.name)])));
    for (const t of tasks) if (t.files.length) log('note', { text: `Helper ${redactText(t.name)} owns ${redactText(t.files.join(', '))} until it ends.` });
    bgChat.note(item.id, `${tasks.length} helper${tasks.length === 1 ? '' : 's'} started.`);
    let unsaved: string | undefined;   // W58: the wake reads the answers from this file
    const work = Promise.all(tasks.map(one)).then((results) => {
      try { fs.appendFileSync(item.log, handback(results)); } catch (e) { unsaved = `the answers could not be saved: ${redactText(msg(e))}`; }
    }).finally(() => {
      bgFiles.delete(item.id);
      // W49 T9: a helper that failed is told to both: a row in the chat now, and the failure in the item's end (the wake message reads it).
      const why = stopped ? undefined : unsaved ?? (failed.length ? `a helper failed: ${failed[0]}` : undefined);
      const last = unsaved ?? failed[0]!;
      if (why) log('watch', watchRow('died', item.id, `Background helpers ${item.id}`, WATCH.failed(`Background helpers ${item.id}`, last), { last }) as unknown as Record<string, unknown>);
      deps.background!.end?.(item.id, { cost: spent, ...(spentUnknown ? { unknown: true } : {}), ...(stopped ? { why: 'stopped' } : why ? { why, failed: true } : {}) });
      bgMoney.delete(item.id);
    }).catch(() => {}).finally(() => { bgWork.delete(work); });
    bgWork.add(work);
    return `Started ${tasks.length} helpers in the background as ${item.id}.`;
  }

  /** Checks everything now and sets the one `after` slot; the playbook starts when the turn ends well (see startPlain). */
  function callPlaybook(a: Record<string, unknown>): string {
    const name = typeof a.name === 'string' ? a.name : '';
    const p = playbooks();
    const found = playbookLookup(name, { ...p, chatLeft: chatLeft(), hasCheck: !!deps.safety?.check(cwd) });
    if ('refused' in found) return found.refused;
    const task = typeof a.task === 'string' && a.task.trim() ? a.task.slice(0, 4000) : contextOf(store.readLog(id), redactText);
    if (holdsKey(name, task)) return KEY_IN_WORKFLOW;
    const label = found.entry.label ?? found.entry.id;
    if (p.templates.some((x) => x.id === found.entry.id)) {
      const info = deps.agentTools!.templateText(found.entry.id);
      if ('error' in info) return info.error;
      const x = templateWork({ id: found.entry.id, ...info }, task);
      if ('ack' in x) return x.ack.ok ? 'Not started.' : x.ack.error;
      after = async () => { x.announce(); await x.work(); };
    } else {
      const x = fileWork(p.workflows.find((w) => w.id === found.entry.id)!.path);
      if ('ack' in x) return x.ack.ok ? 'Not started.' : x.ack.error;
      after = x.work;
    }
    afterName = redactText(label);
    return `The playbook "${label}" starts when you end this turn.${filesNote(found.entry.files)}${found.entry.files?.length ? '\n\n' : ' '}End your turn now with one line for the user.`;
  }

  /** The run the chat's newest note names, while it has not ended (merging and gating count): what Stop reaches. */
  function attachedRun(): string | undefined {
    const t = deps.agentTools;
    const note = t ? [...store.readLog(id)].reverse().find((r) => r.type === 'note' && typeof (r.data as { run?: unknown } | null)?.run === 'string') : undefined;
    const rid = (note?.data as { run?: string } | undefined)?.run;
    const phase = rid === undefined ? undefined : t!.phase(rid);
    return rid !== undefined && phase !== undefined && !ENDED_PHASES.has(phase) ? rid : undefined;
  }

  function card(text: string, kind: 'steer' | 'now' | 'stop', command?: string, by?: 'tool'): Ack {
    return cardIn(text, kind, command, by, true);
  }

  /**
   * W48 park's stop card: this chat's own turn or run stops at a safe point. It never reaches the parallel run the chat's
   * note names (that would stop the whole run and halt its job); park pauses each task chat itself (final review non-blocking 11).
   */
  function parkStop(text: string): Ack {
    return cardIn(text, 'stop', undefined, undefined, false);
  }

  /** `reach`: a stop also stops the parallel run the chat's newest note names (the Stop button's reach). */
  function cardIn(text: string, kind: 'steer' | 'now' | 'stop', command: string | undefined, by: 'tool' | undefined, reach: boolean): Ack {
    if (closingP) return closingAck();
    if (kind !== 'stop' && !by) deps.wrote?.(id);
    const ordered = kind !== 'stop' && !by && !command ? orderIn(text) : undefined;
    if (ordered) return ordered;
    const attached = kind === 'stop' && reach ? attachedRun() : undefined;
    if (attached) deps.agentTools!.stopRun(attached);
    if (!busy) {
      const gone = kind !== 'stop' ? parkedAck() ?? providerGone() : undefined;
      if (gone) return gone;
      if (kind !== 'stop') return startPlain(text, true, undefined, [], command);
      const sq = [...pending].find(([, p]) => p.q.kind === 'switch' || p.q.kind === 'gate');
      if (!sq) return attached ? OK : conflict('Nothing is running, so there is nothing to stop.');
      settle(sq[0], sq[1].q.kind === 'gate' ? 'stop' : 'keep'); // the Composer shows Stop while the session waits; an idle gate is a parallel run's redirect card
      return OK;
    }
    if (kind === 'stop' && held) { held.abort(); return OK; } // queued for a slot: `route` only logs when there is no run
    const oldest = [...pending.values()][0];
    if (kind === 'stop' && oldest) {
      const k = oldest.q.kind;
      if (k === 'tool' || k === 'judge') route(text, 'stop', [], command, by);
      else if (k === 'trust' && run) void run.stop();
      settle(oldest.q.id, 'stop');
      return OK;
    }
    route(text, kind, [], command, by);
    return OK;
  }

  /** "skip" or "stop" typed to a running playbook is done here, by Reins; undefined: these are words for the agent. */
  function orderIn(text: string): Ack | undefined {
    const order = run ? ORDER.exec(text.trim())?.[1]?.toLowerCase() : undefined;
    return order === 'skip' ? skip() : order === 'stop' ? card('', 'stop') : undefined;
  }

  /** Skip: the run leaves the loop or step it is in and goes on. A tool question of the skipped step is answered no; an approval is never skipped. */
  function skip(): Ack {
    if (closingP) return closingAck();
    if (!run) return conflict('No playbook is running, so there is nothing to skip.');
    const q = [...pending.values()][0]?.q;
    if (q && (q.kind === 'budget' || q.kind === 'resume')) {
      if (q.human) return conflict('This step waits for your approval, and Skip cannot give it. Answer the question, or use Stop.');
      settle(q.id, 'skip');
      return OK;
    }
    if (q && q.kind !== 'tool') return conflict('The run waits for your answer, and Skip cannot answer it. Answer the question, or use Stop.');
    const no = run.skip();
    if (no) return conflict(no);
    store.saveSnapshot(runId!, withChose(run.snapshot()));
    if (q) settle(q.id, 'n The user skipped this step.');
    return OK;
  }

  function answer(qid: string, a: string): Ack {
    if (!pending.has(qid)) return conflict(`Question ${qid} is not open.`);
    // Parked: a run's resume question answered "resume" would start work; only the park item's Resume or Unpark does that (final review non-blocking 4).
    if (pending.get(qid)!.q.kind === 'resume' && /^resume\b/i.test(a.trim())) { const no = parkedAck(); if (no) return no; }
    settle(qid, a);
    return OK;
  }

  /**
   * `estimate` and `label` describe the target model (the server knows the provider's prices; the session does not).
   * A model switch retires the process; the next reply opens `--resume <same id>` on the new model (F1).
   */
  function settings(p: { autoApprove?: boolean; title?: string; model?: string; provider?: string; estimate?: number | undefined; label?: string; source?: 'table' | 'catalog'; effort?: string; effortLabel?: string; capUsd?: number; approve?: 'fence'; chatAuto?: boolean | null }): Ack {
    const from = store.getSession(id)!.model;
    // `provider`: the provider the model is on, when it is not the session's own. A model of the same name on another provider is still a switch.
    const moving = p.provider !== undefined && p.provider !== store.getSession(id)!.engine;
    const switching = p.model !== undefined && (moving || p.model !== (from ?? ''));
    if ((switching || p.effort !== undefined) && !checkEnv().installed(store.getSession(id)!.engine)) return conflict(missingProviderWords(store.getSession(id)!.engine));
    if (moving) {
      if (closingP) return closingAck();
      const why = providerRefusal(p.provider!);
      if (why) return conflict(why);
    }
    const leveling = p.effort !== undefined && p.effort !== store.getSession(id)!.effort;
    if (leveling) {
      if (closingP) return closingAck();
      if (busy) return conflict('Change the reasoning when the session is idle.');
    }
    let check: SwitchCheck;
    if (switching) {
      if (closingP) return closingAck();
      if ([...pending.values()].some((x) => x.q.kind === 'switch')) return conflict('Answer the switch question first.');
      check = switchCheck({
        busy, detached: detachedRuns(store.readLog(id)).length > 0, hasSession: !!store.getSession(id)!.engineSessionId,
        used: contextSize(store.readLog(id)), target: p.model!, ...(p.label !== undefined ? { label: p.label } : {}),
        estimate: p.estimate, ...(p.source !== undefined ? { source: p.source } : {}),
        limits: limits(),
      });
      if (check && 'refuse' in check) return conflict(check.refuse);
    }
    const patch = { ...(p.autoApprove !== undefined ? { autoApprove: p.autoApprove } : {}), ...(p.title !== undefined ? { title: p.title } : {}) };
    if (p.autoApprove !== undefined) store.putSetting('autoApprove', p.autoApprove);
    if (p.title !== undefined) store.updateSession(id, { title: p.title });
    // The chat's own limit has no column: the row is the record (the newest one wins, `chatCap`).
    // This chat's own approval rule is a row, never `putSetting`. Ending a rule that is not there writes nothing.
    // A person stepping in (`null`) ends only an "approve all" rule: an "Ask me" job keeps asking for the life of its chat.
    const ruled = p.chatAuto === null ? chatAuto === true : p.chatAuto !== undefined;
    if (ruled) chatAuto = p.chatAuto ?? undefined;
    const logged = { ...patch, ...(p.capUsd !== undefined ? { capUsd: p.capUsd } : {}), ...(ruled ? { chatAuto: p.chatAuto } : {}) };
    if (Object.keys(logged).length) log('settings', logged);
    if (p.approve === 'fence') ownFence = true;
    if (leveling) applyEffort(p.effort!, p.effortLabel ?? p.effort!);
    if (switching) {
      const to = p.model!;
      // ponytail: a switch card waits with no timeout; any new work closes it without switching; a server stop leaves it to recover.ts.
      if (check && 'ask' in check) void ask({ id: questionId(), kind: 'switch', ...check.ask }).then((a) => { if (a === 'switch') applySwitch(from, to, p.label, p.provider); });
      else applySwitch(from, to, p.label, p.provider);
    }
    return OK;
  }

  /**
   * The work after a stop, for a limited time: the run cuts a command in flight at 10 minutes and an op of a copy of a built-in block at 11 (core `BUILTIN_GRACE_MS`),
   * so a worker still going after WORKER_WAIT_MS is stuck. It is left behind and the engine below is closed (that ends a turn in flight).
   * ponytail: the stuck work is not killed, only not waited for; a server stop ends the process anyway.
   */
  async function workerEnded() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([worker, new Promise<void>((res) => { timer = setTimeout(res, deps.workerWaitMs ?? WORKER_WAIT_MS); timer.unref(); })]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The background helper sets after a stop, until each has booked its cost: the store closes after a server stop. A stuck one ends by itself after STOP_WAIT_MS, cost not known. */
  async function bgEnded() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled([...bgWork]), new Promise<void>((res) => { timer = setTimeout(res, STOP_WAIT_MS + 500); })]);
    clearTimeout(timer);
  }

  // While it runs, message, card, /run and /resume are 409, so no turn can start between the stop and the engine closing.
  async function endSession() {
    if (busy) stopping = true;   // at once: a turn or run that ends during the awaits below must already see the session closing
    bgHooks.abort();
    runClosers();
    stopBg();
    learnAbort.abort();
    clearTimeout(learnTimer);
    await reviewStop?.();
    await reviewing;
    await learning?.catch(() => {});
    closeQuestions('the session was closed', 'switch');
    if (!busy) closeQuestions('the session was closed'); // an idle session's open gate must not outlive Clean
    if (busy) {
      held?.abort();
      stopping = true;
      memAbort();
      const stopped = run ? run.stop() : applyStop();
      closeQuestions('the session was closed');
      await stopped;
      await workerEnded();
    }
    await opening?.catch(() => {});   // an open still in flight finishes first, so its process is closed too
    await live?.close().catch(() => {});
    live = undefined;
    await retiring;
    await bgEnded();
    if (status === 'closed') return;
    closed = true;
    log('closed', {});
    refresh();
    deps.memory?.release();
    void deps.mcp?.release(cwd);
    workCopies.clear();
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
  }
  const close = () => (closingP ??= endSession().finally(() => { closingP = undefined; }));

  // Server stop. Only a gate, budget, usd, switch or resume question detaches a run (driveRun returns on its null answer;
  // a run's switch closed this way pauses it at its model step). Anything else, a tool or judge question or a turn in
  // flight, is stopped first, or the run would go on with the next step.
  // ponytail: a RUN command in flight is waited for, as in /close; there is no cancel.
  async function shutdown() {
    if (busy) stopping = true;   // at once: a turn or run that ends during the awaits below must already see the session closing
    bgHooks.abort();
    runClosers();
    stopBg();
    learnAbort.abort();
    clearTimeout(learnTimer);
    await reviewStop?.();
    await reviewing;
    await learning?.catch(() => {});
    if (busy) {
      stopping = true;
      memAbort();
      // Detach only when nothing is open but detaching questions and no instruction is at work: a track at a gate has none in flight, and a model step
      // waiting on its switch question is the one instruction that question stands for (so it counts as waiting, not working).
      const open = [...pending.values()];
      const detaches = open.length > 0 && open.every((p) => ['gate', 'budget', 'resume', 'switch', 'usd'].includes(p.q.kind))
        && (run?.inflight() ?? 0) <= open.filter((p) => p.q.kind === 'switch').length;
      const stopped = detaches ? undefined : run ? run.stop() : applyStop();
      closeQuestions('the server stopped');
      await stopped;
      await workerEnded();
    }
    await opening?.catch(() => {});
    await live?.close().catch(() => {});
    live = undefined;
    await retiring;
    await bgEnded();
  }

  return {
    id,
    info: () => store.getSession(id)!,
    status: () => status,
    /** The questions open now (what the CLI's status and the chat view show). */
    open: () => [...pending.values()].map(({ q }) => ({ id: q.id, kind: q.kind, prompt: q.prompt, ...(q.plain !== undefined ? { plain: q.plain } : {}) })),
    runTool, message, btw, setGoal, card, skip, parkStop, answer, settings, compress, runFile, runPrompt, resume, close, shutdown, template, checkNow, choose, warm, coolIfUnused,
    /** A question from outside a turn (the parallel run's redirect). The answer comes back; null when it was closed. */
    question: (q: Omit<Question, 'id'>) => ask({ ...q, id: questionId() }),
    /** Spec 9.4: `ok`, `missing` or `gone`, with the words, for the state the UI reads. */
    providerStatus: () => providerStatus(store.getSession(id)!.engine, checkEnv().installed),
    /** Why the session cannot move to `provider` now (spec 9.3), or undefined when it can; the session is not touched. */
    providerRefusal: (provider: string) => (providerStatus(store.getSession(id)!.engine, checkEnv().installed).status === 'ok' ? providerRefusal(provider) : missingProviderWords(store.getSession(id)!.engine)),
    idle: () => worker,
    /** `reins ask`: no review for this chat (`--no-review`). */
    reviewOff: () => { reviewOff = true; },
    reviewHold: () => { reviewHold = true; },
    /** True while a review runs (one is started first when due). */
    reviewNow: reviewSoon,
    /** Resolves when the review that runs now has ended. */
    reviewDone: () => reviewing ?? Promise.resolve(),
    /** W40: one learn pass now; resolves when it has ended. */
    learnNow,
  };
}
