// The API agent loop, parts 1 to 5 (spec 4.1 to 4.6, 4.11, 4.12): one model call per step, cost, retries, errors, interrupt, the per-reply call cap, the file
// tools behind path confinement and `checkTool`, the shell tool (shell.ts), the user's approval for the shell and for paths outside the project, the
// cards that arrive during a turn, the system prompt, and the conversation file (store.ts) that a session opened with its id reads back,
// and the USD limits (`usdRoom`, `maxUsd`), held before every model call; and part 6 (compact.ts): compaction by hand, and once when an answer
// says the conversation is too long.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mark as trace } from '../trace.js';
import { Readable } from 'node:stream';
import { checkTool, msysPath, silenceWatch, USD_UNKNOWN, type WatchRow, type Accepts, type Decision, type Media, type Engine, type EngineEvent, type EngineProbe, type EngineSession, type OpenOptions, type ToolRequest, type TurnResult } from '@reins/core';
import { CARD_CONTEXT_LIMIT, noLoneSurrogate, nonceOf, wrapCard } from '../cards.js';
import { stopsReins } from '../proc.js';
import type { EngineHost, ProviderManifest, SendWithKey, Wire } from '../mods/types.js';
import { canLogIn, noKeyWords } from '../run-checks.js';
import { keepWatch } from '../keep.js';
import { SETTINGS } from '../settings.js';
import { CHARS_PER_TOKEN, chooseCut, clearOldResults, clearPoint, type LoadInfo, nextClear, skillLimit, stubOldResults, SUMMARY_SYSTEM, tokensOf, transcript, withSummary } from './compact.js';
import { read as readMedia, put as putMedia } from '../media.js';
import { callCost, priceOf, USD_EPSILON } from './cost.js';
import { forWire } from './media.js';
import { callsOf, flattenRounds, INTERRUPTED, pairUp, resultBlock, type Call } from './pairs.js';
import { confine, type FsLike } from './paths.js';
import { bodyOf, classify, fallbackWhy, resetMsOf, resetWords, retryDelay, sleep as realSleep, STALL_MS, TRIES, WORDS, type ErrorClass } from './retry.js';
import { openConversation, type StoreFs } from './store.js';
import { bodyLine, countLine, sizeLines } from './sizes.js';
import { LOAD_MAX, readInstructions, systemPrompt, type PromptParts } from './system.js';
import { loneFile } from './shell-guard.js';
import { checkInput, cutText, noTool, offered, shellToolName, toolSpecs, type Target, type ToolCtx, type ToolOut } from './tools.js';
import type { Block, Extra, ModelRequest, Msg, NativeOpen, ToolSpec, Usage, WireEvent } from './types.js';
import { MAX_CALL_MS, MAX_REPLY } from './wire-util.js';

// The pairing rules moved to pairs.ts; callers and tests still import `pairUp` from here.
export { pairUp };

const REPLY_TOO_LONG = 'The reply was longer than Reins accepts and was cut off.';
/** W66: the shortest time between two pieces of a reply shown while it is written. */
const LIVE_TEXT_MS = 80;
const REPLY_TOO_SLOW = 'The reply took longer than Reins waits and was cut off.';
/** See `keepWarm`: how often, the last moment it still helps, how many times in one wait (36 minutes), and the smallest cached prompt worth it. */
export const WARM_EVERY_MS = 4.5 * 60_000;
const WARM_LATEST_MS = 4.9 * 60_000;
export const WARM_MAX = 8;
const WARM_MIN_TOKENS = 20_000;
const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
const DENIED = 'Denied by the user in Reins.';
const CARD_CUT = ' […cut]';
const PATH_CHANGED = 'Blocked by Reins: the path changed while the question was open.';
const USD_USED_UP = 'The USD budget is used up.';
/** The words of the wires for a reply that ended because it reached the model's output limit. */
const OUTPUT_LIMIT = new Set(['length', 'max_tokens', 'max_output_tokens']);
const REPLY_CUT = '[Reins: this reply stopped in the middle, because it reached the output limit of the model. Ask it to go on.]';
const CALL_CUT = 'Your reply reached the output limit of the model, so this call was cut in the middle and did not run. Do not send the same call again: send less at once, in smaller calls (for a long file, Write the first part and add the rest with Edit).';
/** A result over SPILL_AT characters goes to a file; the agent gets the first SPILL_HEAD and the last SPILL_TAIL (above the p99 of real results, 13.6k). */
const SPILL_AT = 20_000;
const SPILL_HEAD = 8000;
const SPILL_TAIL = 4000;

/** The clock and the dice of the retry back-off, and the platform and fs the tools see, for tests. */
export interface LoopDeps {
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  platform?: NodeJS.Platform;
  fs?: FsLike;
  /** The fs the conversation file is written and read with. */
  convFs?: StoreFs;
  /** What one reply may come to before it is cut off: bytes of text, thinking and tool arguments, and milliseconds from start to end of one call (tests make them small). */
  limits?: { replyBytes?: number; callMs?: number };
  /** What the provider's protocol can carry (its `accepts`), the last place a session looks; none means text only. */
  protocolAccepts?: Accepts;
}

/** A tool input larger than this (in characters, strings and keys together) is shown in the public event as a preview. */
const PUBLIC_MAX = 1024 * 1024;
const PREVIEW_CHARS = 4096;
const PREVIEW_ITEMS = 100;

/** The size of a value in characters, counted up to a little over PUBLIC_MAX (it stops counting there). */
function weigh(v: unknown, sum = { n: 0 }): number {
  if (sum.n > PUBLIC_MAX) return sum.n;
  if (typeof v === 'string') sum.n += v.length;
  else if (Array.isArray(v)) for (const x of v) weigh(x, sum);
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      sum.n += k.length;
      weigh(x, sum);
    }
  }
  else sum.n += 8;
  return sum.n;
}

/**
 * The same shape with every long string cut to its first 4,096 characters (redacted, the cut never ends on the start of a key) and "[N more
 * characters]" after it, and more than 100 entries of a list or object left out. Short strings are redacted whole. Not a full-size copy.
 */
function preview(v: unknown, red: (t: string, max?: number) => string, redAll: (t: string) => string): unknown {
  if (typeof v === 'string') {
    if (v.length <= PREVIEW_CHARS) return redAll(v);
    // Twice the shown length is redacted, so a key at the cut is seen whole; the cut itself is the redaction-safe one.
    return `${red(v.slice(0, PREVIEW_CHARS * 2), PREVIEW_CHARS)} [${v.length - PREVIEW_CHARS} more characters]`;
  }
  if (Array.isArray(v)) {
    const head = v.slice(0, PREVIEW_ITEMS).map((x) => preview(x, red, redAll));
    return v.length > PREVIEW_ITEMS ? [...head, `[${v.length - PREVIEW_ITEMS} more items]`] : head;
  }
  if (typeof v === 'object' && v !== null) {
    const entries = Object.entries(v);
    const out: Record<string, unknown> = {};
    for (const [k, x] of entries.slice(0, PREVIEW_ITEMS)) Object.defineProperty(out, redAll(k.slice(0, PREVIEW_CHARS)), { value: preview(x, red, redAll), enumerable: true, writable: true, configurable: true });
    if (entries.length > PREVIEW_ITEMS) out['[more]'] = `${entries.length - PREVIEW_ITEMS} more entries`;
    return out;
  }
  return v;
}

/**
 * What one tool call comes to before it runs: a result already (a refusal, an input error), or the function that runs it. `ask` is set when the
 * user must say yes first (the shell, a path outside the project): such a call is never in the parallel batch. `same` names what the question was
 * about (tool, real path, root, class, scope): after the yes the call is prepared again and must come to the same, or it does not run.
 */
type Prep = { text: string; isError: true; denied: boolean } | { run: () => Promise<ToolOut>; parallel: boolean; ask?: ToolRequest; same?: string };
const plain = (text: string, denied = false): Prep => ({ text, isError: true, denied });

/**
 * `unknownUsage`: the stream carried no usage, so the cost of the call is unknown. `cutOff`: the call was ended by Reins for its size or its time;
 * `blocks` then hold only that notice (never the partial), and the cost is unknown. `limited`: the model stopped at its output limit, not at its end.
 */
type Reply = { blocks: Block[]; usage: Usage; extra?: Extra; unknownUsage?: boolean; cutOff?: string; limited?: true; extraUsd?: number; sources?: unknown[] };

const textOf = (blocks: Block[]) => blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');

export function loopEngine(p: ProviderManifest, wire: Wire, h: EngineHost, deps: LoopDeps = {}): Engine {
  const keyState = () => h.key?.(p).state;
  return {
    id: p.id,
    // No request is made: only whether a key is there to send.
    probe: async (): Promise<EngineProbe> => ({
      installed: true,
      loggedIn: keyState() !== 'missing',
      capabilities: { midTurnSteer: 'none', preToolDeny: true, resume: true },
      problems: [],
    }),
    open: async (opts) => openSession(p, wire, h, opts, deps),
  };
}

function openSession(p: ProviderManifest, wire: Wire, h: EngineHost, opts: OpenOptions, deps: LoopDeps): EngineSession {
  const sleep = deps.sleep ?? realSleep;
  const random = deps.random ?? Math.random;
  const sessionId = opts.sessionId ?? randomUUID();
  const cwd = opts.cwd ?? process.cwd();
  const model = opts.model ?? h.model ?? p.defaultModel;
  const effort = opts.effort ?? h.effort ?? p.defaultEffort;
  const info = p.models.find((m) => m.id === model);
  const platform = deps.platform ?? process.platform;
  // Taken once: the tool list and the way every guard reads a command must not change under an open chat.
  const gitBash = platform === 'win32' && (opts.windowsShell ?? h.settings?.windowsShell) === 'bash';
  const toolsOn = info?.tools !== false;
  // ponytail: core's OpenOptions has no `native` yet, so it is read through `NativeOpen`; the session's `ask` (K1a) sets it, and the result's `sources` is typed the same way.
  const native = (opts as OpenOptions & NativeOpen).native;
  // What this model takes as media: its own list, else the provider's, else the protocol's, else nothing (media goes as notes).
  const accepts: Accepts = info?.accepts ?? p.accepts ?? deps.protocolAccepts ?? {};
  // Base64 by sha, kept for the life of the session so a retry does not read or encode again.
  // ponytail: kept for the life of the chat; drop the cache if a long chat of big files uses too much memory.
  const b64 = new Map<string, string>();
  // Shas that went out in a call that worked, and shas a provider refused (notes from then on). In memory only: a reopened chat tries the refused media once more.
  const took = new Set<string>();
  const refused = new Set<string>();
  // Calls a guard has already refused once (the keep guard: the same call again runs). One set per engine, handed to every tool's `refuse`.
  const warned = new Set<string>();
  let keepWatching: ReturnType<typeof keepWatch> | undefined;
  // What this chat has read (Write and Edit refuse an unread existing file). In memory only: a resumed chat starts empty, so its first Write or Edit of an old file needs one Read.
  const reads = new Map<string, number>();
  // The Reins agent tools the host answers (onAgentTool); a loop tool of the same name wins. None when tools are off or the host cannot answer.
  const hostTools = toolsOn && opts.onAgentTool ? (opts.agentTools ?? []).filter((a) => !offered(platform, gitBash).some((t) => t.name === a.name)) : [];
  // The memory backend's tools and guidance (`hostConfig('reins')`), asked at each turn. Same rule: a loop name wins, then a Reins agent tool.
  let backend: { tools: ToolSpec[]; guidance?: string } | undefined;
  const listed = () => [...hostTools, ...(backend?.tools ?? [])];
  const login = canLogIn(p);
  const noKey = () => noKeyWords({ label: p.label, keyEnv: p.auth?.keyEnv ?? [], login });
  // The card marker of this session: in its system prompt (trust note) and on every card it is sent.
  const nonce = nonceOf(h.home, sessionId);
  /** This chat's spilled tool output, beside its conversation file. */
  const outDir = path.join(h.home, 'conversations', `${sessionId}.out`);
  const onApprove = opts.onApprove ?? h.onApprove;
  const red = (t: string, max?: number) => (h.redact ? h.redact(t, max) : max === undefined ? t : t.slice(0, max));
  /** A whole text redacted, with no trim of an ending that could be the start of a key. */
  const redAll = (t: string) => (h.redactAll ? h.redactAll(t) : red(t));
  /** A copy of a tool input for the events: strings redacted whole (through its JSON text, where a key is found in its escaped form too). */
  const publicInput = (input: unknown): unknown => {
    try {
      // An input that is big is shown as a preview, never copied whole: the copy would cost as much memory again, several times over.
      if (weigh(input) > PUBLIC_MAX) return preview(input, red, redAll);
      const json = JSON.stringify(input);
      return json === undefined ? input : JSON.parse(redAll(json));
    } catch {
      return redAll(String(input).slice(0, PREVIEW_CHARS));
    }
  };

  // A session id that is not one Reins made throws here, before the disk is touched. A fresh session writes no file until its first reply.
  const convo = openConversation(h.home, sessionId, { fs: deps.convFs, redactAll: redAll, holdsSecret: h.holdsSecret, provider: p.id });
  let loaded: ReturnType<typeof convo.load> | undefined;
  if (opts.sessionId) {
    // One session owns a conversation at a time: the lock is taken before the file is read and kept until `close`.
    convo.lock();
    try {
      loaded = convo.load(p.protocol, opts.cuts);
    } catch (e) {
      convo.release();
      throw e;
    }
  }
  let history: Msg[] = loaded?.msgs ?? [];
  /** What the host says each tool call concerns (`itemOf`), by call id: asked once per call, on first need. Plain data for `clearOldResults`. */
  const itemsByCall = new Map<string, LoadInfo>();
  const askedCalls = new Set<string>();
  const itemsOfHistory = (msgs: Msg[]): ReadonlyMap<string, LoadInfo> | undefined => {
    if (!opts.itemOf) return undefined;
    for (const m of msgs) for (const b of m.blocks) {
      if (b.type !== 'tool_call' || askedCalls.has(b.id)) continue;
      askedCalls.add(b.id);
      try {
        const x = opts.itemOf(b.name, b.args);
        if (x) itemsByCall.set(b.id, x);
      } catch {
        // The host could not say: the call is no load, and today's age rule applies to its result.
      }
    }
    return itemsByCall;
  };
  /** Tells the host which items a clear just unloaded: the loads whose result changed (a load of an unloadable item only ever changes into the unload note). */
  const tellUnloaded = (before: Msg[], after: Msg[]) => {
    const old = new Map<string, string>();
    for (const m of before) for (const b of m.blocks) if (b.type === 'tool_result') old.set(b.id, b.content);
    const ids = new Set<string>();
    for (const m of after) for (const b of m.blocks) {
      const x = b.type === 'tool_result' && old.get(b.id) !== b.content ? itemsByCall.get(b.id) : undefined;
      if (x?.load && x.unloadable) ids.add(x.id);
    }
    if (ids.size) opts.onUnload!([...ids]);
  };
  // The running total of USD; undefined = unknown (an unpriced call, or a resumed session whose total was not kept), and it stays so.
  // What Reins counted (`costBase`) is the baseline a turn's cost is measured from. What was paid is the file's sum: when it is larger, a call
  // was paid that the Run never counted (a turn that threw), and the next turn is charged for it. The larger of the two is the running total.
  // A file whose total is unknown (a lost line) cannot say what was paid after the base: the base is kept, and `unknownTail` makes a USD limit refuse.
  const fileTotal: number | undefined = loaded ? loaded.total : 0;
  const counted = opts.costBase;
  let unknownTail = false;
  let total: number | undefined;
  if (counted === undefined) total = fileTotal;
  else if (fileTotal === undefined) {
    total = counted;
    unknownTail = true;
  } else total = Math.max(counted, fileTotal);
  const fileTotals = loaded?.totals ?? {};
  const countedBy = opts.costBaseByModel;
  const totals: Record<string, number> = countedBy ? { ...countedBy } : { ...fileTotals };
  // Per model the larger too. A model the Run has no figure for starts at the file's, so its past spend is in the total but not in this turn's split.
  let baseBy: Record<string, number> = countedBy ? { ...countedBy } : { ...totals };
  if (countedBy) for (const [m, t] of Object.entries(fileTotals)) { totals[m] = Math.max(totals[m] ?? 0, t); baseBy[m] ??= t; }
  // What Reins counted before the turn now running; moves only when a turn resolves, so a turn that rejects leaves its spend for the next one.
  let base = counted ?? total;
  // What `maxUsd` counts from: the total when this session opened, so it holds across turns (it is not reset by a new turn).
  const openTotal = total;

  // What the priced calls of this engine cost, apart from the running total (which an unpriced call makes unknown for good), and where the last result left it.
  let known = 0;
  let knownBase = 0;
  let unknownMark = 0; // `unknownCalls` at the last result: the subtotal is given when a call went unknown since then (an unknown base alone gives none)
  const knownBy: Record<string, number> = {};
  let knownBaseBy: Record<string, number> = {};

  let turnEvents: EngineEvent[] = [];
  const emit = (e: EngineEvent) => {
    turnEvents.push(e);
    h.onLive(e);
  };

  let turnAbort: AbortController | undefined;
  let closed = false;

  // REINS_SIZES=1: the first call of this chat is told on stderr (sizes.ts). `sizeBody`: its body is still to be told; `bodyChars`: how long it was.
  let sizeNext = process.env.REINS_SIZES === '1';
  let sizeBody = false;
  let bodyChars = 0;
  const tellSizes = (lines: string[]) => void process.stderr.write(`${lines.join('\n')}\n`);

  /**
   * Writes to the conversation file (a fresh session takes its lock with the first write). A write that fails (disk, permissions, a key the
   * redaction missed) never fails the turn: one `hook` event tells the host, and nothing more is written this session. History in memory carries
   * on. It is not an `error` event: the session treats that as a dead engine and drops it.
   */
  let lost = false;
  // Something is in the file that a reopen reads (a reply, or the note of a call that may have been paid): the host keeps this session's id.
  let kept = false;
  // Calls whose cost was not known, counted since the session opened: a turn that ends in an error with a new one in it has an unknown spend to hand over.
  let unknownCalls = 0;
  /** `e` with the unknown spend of the calls made since `since` on it (`paid`), unless it already carries what was spent. */
  const carryUnknown = (e: unknown, since: number): unknown => {
    if (unknownCalls > since && e instanceof Error && !(e as { paid?: unknown }).paid) Object.assign(e, { paid: { unknownCost: true } });
    return e;
  };
  // The last mark this engine wrote: the lines that follow it belong to that message, so an edit can leave them out (W57).
  let marked: number | undefined;
  const save = (write: () => void) => {
    if (lost || closed || convo.failed) return;
    try {
      convo.lock();
      const message = opts.mark?.();
      if (message !== undefined && message !== marked) {
        convo.appendMark(message);
        marked = message;
      }
      write();
      kept = true;
    } catch (e) {
      lost = true;
      emit({ type: 'hook', event: 'conversation-save', decision: 'failed', reason: red(e instanceof Error ? e.message : String(e), 300) });
    }
  };

  /** Answers every tool call that has no result with the interrupted stub, in the history and in the events. */
  const stubUnanswered = (by?: AbortSignal) => {
    const r = pairUp(history);
    history = r.msgs;
    // `stopped`: a Stop cut the call (the abort signal fired), so the app says "stopped", not "failed"
    for (const c of r.stubbed) emit({ type: 'tool_result', tool: c.name, output: INTERRUPTED, id: c.id, error: true, ...(by?.aborted ? { stopped: true as const } : {}) });
  };

  /** What a failed call says (spec 4.9 table). */
  const finalError = (cls: ErrorClass, e: unknown): Error => {
    const status = (e as { status?: number } | undefined)?.status;
    const resetMs = resetMsOf(e);
    const why = fallbackWhy(e, cls);
    // The words stay as they are; the host reads the rest (spec D2). `partial` is added by the turn's catch.
    return Object.assign(finalWords(cls, e), { cls, ...(status !== undefined ? { status } : {}), ...(resetMs !== undefined ? { resetMs } : {}), ...(why ? { why } : {}) });
  };
  const finalWords = (cls: ErrorClass, e: unknown): Error => {
    const err = e instanceof Error ? e : new Error(String(e));
    const status = (e as { status?: number }).status;
    let what = '';
    if (cls === 'network') what = `Cannot reach ${new URL(p.baseUrl).host}: ${red(err.message, 500).replace(/\.$/, '')}.`;
    else if (cls === 'refused') {
      // A login that ended during this turn (the refresh was refused): send says "no key"; the user needs the login words.
      if (login && h.key?.(p).state === 'missing') return new Error(noKey());
      what = red(err.message, 500);
    }
    else if (cls === 'auth') {
      // A login provider: the same words as no login (the sub ended, or the login is not for this model), then what the provider said.
      if (login) return Object.assign(new Error(`${noKey()} ${red(bodyOf(err.message), 500)}`.trim()), { cls });
      what = p.auth?.keyEnv[0] ?? 'a key';
    }
    else if (cls === 'notFound') what = model;
    else if (cls === 'context') return new Error(`${WORDS.context.say(p.label, status, model)} The provider said: ${red(bodyOf(err.message), 500)}`);
    else if (cls === 'limit' && resetMsOf(e)) return new Error(`${p.label} says your plan's usage limit is reached. It resets ${resetWords(resetMsOf(e)!)}. The provider said: ${red(bodyOf(err.message), 500)}`);
    else if (cls === 'bad' || cls === 'unpaired' || cls === 'limit') what = red(bodyOf(err.message), 500);
    return new Error(WORDS[cls].say(p.label, status, what));
  };

  /**
   * One try of one model call. 'stalled' and 'cancelled' are not errors. A drop mid-reply throws: nothing of the partial reply is kept.
   * `seen.started` is set once the provider has answered 200 (the body began): from then on a failure may have been billed. `seen.bytes`: what it wrote.
   * A reply over the byte cap, or a call over the time cap (which a stream of comments does not extend: only the stall timer is re-armed by bytes),
   * ends as a `cutOff` reply: the notice stands for it, never the partial text.
   */
  async function callOnce(req: ModelRequest, outer: AbortSignal, seen: { started: boolean; bytes: number }, live = false): Promise<Reply | 'stalled' | 'cancelled'> {
    // W66: what the person sees while the model writes. Without the host's stream redactor nothing is shown early: a key may come in two pieces.
    const safe = live && h.onText ? h.redactStream?.() : undefined;
    let unsaid = '';
    let saidAt = 0;
    let later: ReturnType<typeof setTimeout> | undefined;
    // In steps, not per token: the redactor looks at the key files on every push. What waits goes out by a timer, not with the next event:
    // a model that goes on to write a long tool call sends none until the call is whole, and the text stood cut in the middle of a word.
    const say = (flush: boolean) => {
      if (!safe || unsaid === '') return;
      const wait = LIVE_TEXT_MS - (Date.now() - saidAt);
      if (!flush && wait > 0) {
        later ??= setTimeout(() => { later = undefined; try { say(true); } catch { /* the whole text still comes */ } }, wait);
        return;
      }
      clearTimeout(later);
      later = undefined;
      saidAt = Date.now();
      const piece = safe.push(unsaid);
      unsaid = '';
      if (piece !== '') tellText(piece);
    };
    let whole = false;
    const ac = new AbortController();
    const stop = () => ac.abort();
    outer.addEventListener('abort', stop, { once: true });
    if (outer.aborted) ac.abort();
    let stalled = false;
    let cut: string | undefined;
    const cutOff = (words: string) => {
      cut ??= words;
      ac.abort();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; ac.abort(); }, STALL_MS);
    };
    arm();
    // W49 T9: no byte for a while shows "No output for N s" on the chat (the stall rule below still ends the call). The wire's chunks, and the answer's headers, are bytes.
    const sil = silenceOf();
    const sw = sil ? silenceWatch({ key: `model:${++modelCalls}`, what: `The model call (${p.label})`, showMs: sil.showMs, row: tell }) : undefined;
    const clock = setTimeout(() => cutOff(REPLY_TOO_SLOW), deps.limits?.callMs ?? MAX_CALL_MS);
    const maxBytes = deps.limits?.replyBytes ?? MAX_REPLY;
    const count = (t: string) => {
      seen.bytes += Buffer.byteLength(t);
      if (seen.bytes > maxBytes) cutOff(REPLY_TOO_LONG);
    };
    const notice = (): Reply => ({ blocks: [{ type: 'text', text: cut! }], usage: NO_USAGE, unknownUsage: true, cutOff: cut! });
    const send = h.send;
    const watched = send ? { send: (async (...a: Parameters<SendWithKey>) => { const body = a[2]?.body; if (sizeBody && typeof body === 'string') { sizeBody = false; bodyChars = body.length; tellSizes([bodyLine(body)]); } trace('request sent');const res = await send(...a); seen.started = true; sw?.touch(); trace('first byte'); return res; }) as SendWithKey } : {};
    try {
      const blocks: Block[] = [];
      let usage: Usage | undefined;
      let unknownUsage = false;
      let extraUsd: number | undefined;
      let done: Extract<WireEvent, { type: 'done' }> | undefined;
      for await (const ev of wire.call(req, p, { ...h, ...watched, heartbeat: () => { h.heartbeat?.(); arm(); sw?.touch(); } }, ac.signal)) {
        if (cut) break;
        if (ev.type === 'text' || ev.type === 'thinking') count(ev.text);
        else if (ev.type === 'tool_call') count(ev.args);
        if (cut) break;
        const last = blocks.at(-1);
        if (ev.type === 'text') unsaid += ev.text;
        say(ev.type !== 'text');
        if (ev.type === 'text') {
          if (last?.type === 'text') last.text += ev.text;
          else blocks.push({ type: 'text', text: ev.text });
        } else if (ev.type === 'thinking') {
          // A signature ends the block it belongs to; text after a signed block starts a new one.
          const open = last?.type === 'thinking' && last.signature === undefined ? last : undefined;
          if (open) {
            open.text += ev.text;
            if (ev.signature !== undefined) open.signature = ev.signature;
          } else blocks.push({ type: 'thinking', text: ev.text, ...(ev.signature !== undefined ? { signature: ev.signature } : {}) });
        } else if (ev.type === 'tool_call') {
          blocks.push({ type: 'tool_call', id: ev.id, name: ev.name, args: ev.args, ...(ev.extra ? { extra: ev.extra } : {}) });
        } else if (ev.type === 'usage') {
          usage = ev.usage;
          unknownUsage = ev.unknown === true;
          extraUsd = ev.extraUsd;
        } else done = ev;
      }
      if (outer.aborted) return 'cancelled';
      if (cut) return notice();
      if (stalled) return 'stalled';
      if (!done || !usage) throw new Error('the reply ended before it was complete');
      whole = true;
      return { blocks, usage, ...(done.stop !== undefined && OUTPUT_LIMIT.has(done.stop) ? { limited: true as const } : {}), ...(unknownUsage ? { unknownUsage } : {}), ...(done.extra ? { extra: done.extra } : {}), ...(extraUsd ? { extraUsd } : {}), ...(done.sources ? { sources: done.sources } : {}) };
    } catch (e) {
      if (outer.aborted) return 'cancelled';
      if (cut) return notice();
      if (stalled) return 'stalled';
      throw e;
    } finally {
      clearTimeout(timer);
      clearTimeout(clock);
      sw?.end();
      outer.removeEventListener('abort', stop);
      clearTimeout(later);
      if (safe && !whole) tellText();   // a Stop, a stall or a drop: nothing of this try is kept, so nothing of it stays on screen
    }
  }
  const tellText = (piece?: string) => { try { h.onText?.(piece); } catch { /* the host's own problem */ } };

  /**
   * A finished call is paid for and counted, whatever happens next. Returns what it cost; undefined when that is not known, and the total is then
   * unknown for good. `unknownUsage`: the call carried no usage (or it failed after the provider began to answer), so its cost is not known.
   */
  function charge(usage: Usage, unknownUsage = false, extraUsd = 0): number | undefined {
    const price = priceOf(p, model);
    const cost = price && !unknownUsage ? callCost(price, usage) + extraUsd : undefined;
    // A cost that is not a number (a usage with a NaN in it) is no cost: the total becomes unknown, never a NaN that no comparison catches.
    const spent = cost !== undefined && Number.isFinite(cost) ? cost : undefined;
    if (spent === undefined) unknownCalls++;
    else {
      known += spent;
      knownBy[model] = (knownBy[model] ?? 0) + spent;
    }
    if (total !== undefined) {
      if (spent === undefined) total = undefined;
      else {
        total += spent;
        totals[model] = (totals[model] ?? 0) + spent;
      }
    }
    return spent;
  }

  // The time of the last call told: no two calls of this engine share one, so `<conversation id>:<at>` names a call.
  let lastAt = 0;
  /** Tells the host about one counted call (W55) and gives its time, for the saved line. No `usage`: its tokens are not known. */
  function report(spent: number | undefined, usage: Usage | undefined, size?: { used?: number; window?: number }): number {
    const at = (lastAt = Math.max(Date.now(), lastAt + 1));
    try {
      h.onCall?.({
        id: `${sessionId}:${at}`, at, provider: p.id, model,
        ...(usage ? { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite } : {}),
        ...(spent !== undefined ? { cost: spent } : {}),
        ...size,
      });
    } catch {
      /* the host's own problem */
    }
    return at;
  }

  /**
   * A call that failed after the provider began to answer (a drop, a stall, a protocol error) may have been billed for its input at least: its cost
   * is unknown, not 0. The total becomes unknown now (so a retry under a USD limit is not sent), and the file says so (so a reopened session knows).
   * A failure before any 200 (a refused connection, a 4xx, a 5xx) is not this: nothing was billed.
   */
  function loseSpend() {
    charge(NO_USAGE, true);
    const at = report(undefined, undefined);
    save(() => convo.appendUnknownSpend(model, at));
  }

  /** What the last whole reply left in the provider's cache, for the estimate below; nothing after a compaction (the prompt is new). */
  let cached = { model: '', tokens: 0 };
  /** The last request that got a whole reply, as it went out, and when it was sent. */
  let lastSent: { req: ModelRequest; at: number } | undefined;
  let warmOff = false;
  /**
   * The provider forgets a prompt 5 minutes after its last use, and a tool often works longer (a render, a test run, helpers): the next call then paid for
   * the whole chat again, at 25 times the price of a read. So while the turn waits, the last request goes again for 0 tokens just before that.
   * Any failure ends it quietly for this chat: the next real call says what is wrong. Gives the stop.
   */
  function keepWarm(signal: AbortSignal, noRoom: () => string | undefined): () => void {
    const sent = lastSent;
    if (!sent || warmOff || !wire.warm || p.keepWarm !== true || cached.tokens < WARM_MIN_TOKENS) return () => {};
    const by = model;
    let t: ReturnType<typeof setTimeout> | undefined;
    let used = sent.at;
    let left = WARM_MAX;
    let over = false;
    const wait = () => {
      if (over || left-- <= 0) return;
      t = setTimeout(() => void ping(), Math.max(0, used + WARM_EVERY_MS - Date.now()));
      t.unref?.();
    };
    const ping = async () => {
      // Too late (the computer slept, the reply itself took long): it would pay for the whole prompt, maybe for nothing.
      if (over || signal.aborted || model !== by || Date.now() - used > WARM_LATEST_MS || noRoom()) return;
      used = Date.now();
      try {
        const usage = await wire.warm!(sent.req, p, h, signal);
        const spent = charge(usage);
        const at = report(spent, usage);
        save(() => convo.appendSpend({ model, ...usage, ...(spent !== undefined ? { cost: spent } : {}), at }));
        if (usage.cacheRead > usage.cacheWrite) wait();
        else warmOff = true;   // it wrote the prompt instead of reading it: that is what this is meant to save
      } catch { if (!signal.aborted) warmOff = true; }
    };
    wait();
    return () => { over = true; clearTimeout(t); };
  }
  /** The size the last clear of old results left, so the next one waits for the chat to grow (`nextClear`). 0: none since the chat opened or was compacted. */
  let clearedTo = 0;
  /**
   * A call the user stopped after the provider began to answer: it is billed, but the count comes at the end of a stream that was cut. It is counted
   * by estimate (characters / 4; the part known to be cached at that price), not as unknown: then a chat with a USD limit would end at every Stop.
   */
  function chargeStopped(req: ModelRequest, bytes: number) {
    const fixed = (req.system ?? '').length + (req.systemTail ?? '').length + (req.tools ? JSON.stringify(req.tools).length : 0);
    const prompt = tokensOf(req.messages) + Math.ceil(fixed / CHARS_PER_TOKEN);
    // A summary call has a prompt of its own, which the chat's cache does not hold.
    const cacheRead = cached.model === model && req.system !== SUMMARY_SYSTEM ? Math.min(cached.tokens, prompt) : 0;
    const usage: Usage = { ...NO_USAGE, input: prompt - cacheRead, cacheRead, output: Math.ceil(bytes / CHARS_PER_TOKEN) };
    const spent = charge(usage);
    const at = report(spent, usage);
    save(() => convo.appendSpend({ model, ...usage, ...(spent !== undefined ? { cost: spent } : {}), at }));
  }

  /** The money fields of a result: what was spent since the last one, the totals, the split by model. Moves the baseline up to now. */
  function costFields(): Pick<TurnResult, 'cost' | 'total' | 'totals' | 'models' | 'unknownCost'> {
    const split = Object.fromEntries(Object.entries(totals).map(([m, t]) => [m, t - (baseBy[m] ?? 0)] as const).filter(([, c]) => c > 0));
    // An unknown total says so (`unknownCost`): the Run, the receipt and the app tell "not known" from "nothing spent".
    // The priced calls of the turn stay known when another call in it was not: their subtotals do not depend on the running total.
    const part = Object.fromEntries(Object.entries(knownBy).map(([m, t]) => [m, t - (knownBaseBy[m] ?? 0)] as const).filter(([, c]) => c > 0));
    const fields = total !== undefined
      ? { cost: total - base!, total, totals: { ...totals }, models: split, ...(unknownTail ? { unknownCost: true as const } : {}) }
      : { ...(unknownCalls > unknownMark && known > knownBase ? { cost: known - knownBase, models: part } : {}), unknownCost: true as const };
    unknownMark = unknownCalls;
    base = total;
    baseBy = { ...totals };
    knownBase = known;
    knownBaseBy = { ...knownBy };
    return fields;
  }

  /**
   * Spec 4.9: tries again what is worth it, with the waits of the table; the final error is the table's words.
   * `repair`: an `unpaired` 400 flattens the tool rounds once and goes again. `again`: a `context` 400 calls it (it compacts, at most once for the
   * whole turn); 'ok' = the history is smaller, go again; undefined = it will not, so the final error. Without either the class is a final error.
   */
  async function callWithRetry(
    first: ModelRequest,
    signal: AbortSignal,
    beforeSend: () => string | undefined,
    how: { live?: boolean; repair?: boolean; again?: () => Promise<'ok' | 'cancelled' | { stop: string } | undefined> } = {},
  ): Promise<Reply | 'cancelled' | { stop: string }> {
    let req = first;
    let tries = 0;
    let stalls = 0;
    let repaired = false;
    let sent = false;
    // 2.6: after a `bad` refusal of a request with media, one more try with notes for `forced`; `first` is the refusal, kept as the turn's error if that fails too.
    let forced: Set<string> | undefined;
    let refusal: { cls: ErrorClass; e: unknown } | undefined;
    for (;;) {
      // Every request that goes out is judged against the live budget: the room may have gone while this one backed off, stalled or was repaired.
      if (sent) {
        const stop = beforeSend();
        if (stop) return { stop };
      }
      sent = true;
      let out: Reply | 'stalled' | 'cancelled';
      const seen = { started: false, bytes: 0 };
      let wired = { msgs: req.messages, sent: new Set<string>() };
      try {
        // Inside the retry, so every try (after a flatten or a compaction too) is built from the history as it is now. The history keeps refs.
        wired = await forWire(req.messages, accepts, { read: (sha) => readMedia(h.home, sha, signal), red, redAll, cache: b64, noted: forced ? new Set([...refused, ...forced]) : refused });
        const whole = { ...req, messages: wired.msgs };
        const at = Date.now();
        out = await callOnce(whole, signal, seen, how.live);
        if (how.live && typeof out === 'object') lastSent = { req: whole, at };
      } catch (e) {
        if (seen.started) loseSpend();
        const cls = classify(e);
        if (forced) throw finalError(refusal!.cls, refusal!.e);
        if (cls === 'consent') throw e; // the session asks the user; not rewritten
        if (cls === 'unpaired') {
          // A 400 about a tool id, and the history was already sanitized: the same request would be refused again. So once, at once, every tool
          // round goes as plain text (the file is not touched; the session keeps the flat history). The same answer twice is the final error.
          if (repaired || !how.repair) throw finalError(cls, e);
          repaired = true;
          history = flattenRounds(pairUp(history).msgs);
          req = { ...req, messages: history };
          continue;
        }
        if (cls === 'context') {
          const again = how.again ? await how.again() : undefined;
          if (again === undefined) throw finalError(cls, e);
          if (again !== 'ok') return again;
          req = { ...req, messages: history };
          continue;
        }
        if (cls === 'bad' && wired.sent.size) {
          // The media this request has that no call took yet; with none new (the request grew over many screenshots), all but the last message's.
          const fresh = [...wired.sent].filter((s) => !took.has(s));
          const lastShas = new Set(req.messages.at(-1)?.blocks.flatMap((b) => (b.type === 'media' ? [b.media.sha] : b.type === 'tool_result' ? (b.media ?? []).map((m) => m.sha) : [])));
          const pick = fresh.length ? fresh : [...wired.sent].filter((s) => !lastShas.has(s));
          if (pick.length) {
            forced = new Set(pick);
            refusal = { cls, e };
            continue;
          }
        }
        if (!WORDS[cls].retry || ++tries >= (opts.oneTry?.() ? 1 : TRIES)) throw finalError(cls, e);
        await sleep(retryDelay(tries, (e as { retryAfter?: string }).retryAfter, random), signal);
        if (signal.aborted) return 'cancelled';
        continue;
      }
      if (out === 'stalled') {
        if (seen.started) loseSpend();
        if (stalls++ >= 1) throw new Error(WORDS.stall.say(p.label, undefined, ''));
        continue;
      }
      if (out !== 'cancelled') {
        for (const s of wired.sent) took.add(s);
        if (forced) {
          // The second try worked: only now are they recorded as not taken, and the chat says so.
          for (const s of forced) refused.add(s);
          emit({ type: 'hook', event: 'media-refused', decision: 'notes', reason: `${p.label} refused the attachments (${finalError(refusal!.cls, refusal!.e).message}). Reins sent them as notes instead, so the AI did not see them.` });
        }
      } else if (seen.started) chargeStopped(req, seen.bytes);
      return out;
    }
  }

  /** W49 T9: the silence limits, when the host listens: the live line after `showMs` with no output, the stop after `stopMs` (0: never). */
  const silenceOf = (): { showMs: number; stopMs: number } | undefined => {
    const s = h.settings;
    return h.watch && s?.silenceShowSecs ? { showMs: s.silenceShowSecs * 1000, stopMs: (s.silenceStopSecs ?? 0) * 1000 } : undefined;
  };
  const tell = (w: WatchRow) => { try { h.watch?.(w); } catch { /* the host's own problem */ } };
  let modelCalls = 0;

  /** A call to a Reins agent tool: always asked (the session's onApprove decides, no card for most), never in the parallel batch, run through onAgentTool. */
  function hostPrep(c: Call, input: unknown): Prep {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return plain(`The input of ${c.name} must be a JSON object.`);
    return {
      parallel: false,
      ask: { tool: c.name, input, id: c.id, agent: c.name },
      same: c.name,
      run: async () => {
        try {
          const got = await opts.onAgentTool!(c.name, input);
          // `show` rides on the answer (K0a1 adds it to the onAgentTool type; read here through a cast until then).
          return typeof got === 'string' ? { text: got } : { text: got.text, ...(got.media?.length ? { media: got.media } : {}), ...((got as { show?: true }).show === true ? { show: true as const } : {}) };
        } catch (e) {
          return { text: `${c.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
        }
      },
    };
  }

  /**
   * Spec 4.5 steps 1 to 4 for one call, in order: the tool table, the input, confinement, `checkTool`, then whether it would have to ask.
   * It runs nothing. Any exception is a deny (fail closed, as the CLI's hooks do).
   */
  function prepare(c: Call, entry: { input: unknown; bad?: string }, ctx: ToolCtx): Prep {
    try {
      if (entry.bad !== undefined) return plain(entry.bad);
      // Only what this platform offers: a model that calls the other platform's shell gets "no such tool", as for any invented name.
      const tool = toolsOn ? offered(platform, gitBash).find((t) => t.name === c.name) : undefined;
      // `known`: a found tool called by its real name is answered by the host too (only with onAgentTool, which hostPrep needs).
      if (!tool) return listed().some((a) => a.name === c.name) || (toolsOn && opts.onAgentTool && opts.known?.(c.name)) ? hostPrep(c, entry.input) : plain(noTool(c.name, platform, toolsOn, listed().map((t) => t.name), gitBash), true);
      const wrong = checkInput(tool, entry.input);
      if (wrong) return plain(wrong);
      const args = entry.input as Record<string, unknown>;
      const refused = tool.refuse?.(args, { home: ctx.home, cwd: ctx.cwd, platform, gitBash, shellGuard: h.settings?.shellWriteGuard ?? SETTINGS.shellWriteGuard.default, ...(opts.keep ? { keep: opts.keep } : {}), warned });
      if (refused) return plain(refused, true);
      // Before any question: a command that would end this server leaves a chat with no result and no trace, with auto-approve on.
      const self = tool.class === 'shell' ? stopsReins(String(args.command)) : undefined;
      if (self) return plain(self, true);
      let target: Target | undefined;
      let inside = true;
      if (tool.path) {
        // A read may open this chat's spilled output (4.1); a write may not.
        const at = confine((args[tool.path.arg] as string | undefined) ?? '.', { cwd: ctx.cwd, home: ctx.home, platform, ...(ctx.fs ? { fs: ctx.fs } : {}), ...(tool.class === 'read' ? { open: outDir } : {}) });
        if (!at.ok) return plain(at.reason, true);
        inside = at.inside;
        target = { abs: at.abs, root: at.root, ...(inside ? {} : { scope: at.abs }), ...(tool.class === 'read' ? { open: outDir } : {}) };
      }
      if (tool.class !== 'read') {
        // The path as the model wrote it, then the real path the tool would open: a guard holds for both.
        // The shell's words are read from the folder it runs in (`workdir`, which checkTool reads): as written, then the real folder.
        const real = target ? { ...args, file_path: target.abs, ...(tool.class === 'shell' && args.workdir !== undefined ? { workdir: target.abs } : {}) } : undefined;
        const why = checkTool(ctx.policy(), tool.name, args, ctx.cwd) ?? (real ? checkTool(ctx.policy(), tool.name, real, target!.root) : null);
        if (why) return plain(why, true);
      }
      if (!tool.run) return plain(`Blocked by Reins: ${tool.name} cannot run.`, true);
      const run = tool.run.bind(tool);
      // Only now, after every check above: the shell and a path outside the folder need the user's yes. The tool gets the input as the model wrote it.
      const ask: ToolRequest | undefined = !inside || tool.class === 'shell' ? { tool: tool.name, input: entry.input, id: c.id, ...(inside ? {} : { reason: `outside the project (${target!.abs})` }) } : undefined;
      return {
        parallel: tool.class === 'read' && !ask,
        ...(ask ? { ask, same: JSON.stringify([tool.name, target?.abs, target?.root, inside, target?.scope]) } : {}),
        run: async () => {
          // The keep guard's watch: a shell command can replace a reference file with no word of it in the text, so the file itself is looked at.
          const watch = tool.class === 'shell' && opts.keep && (h.settings?.shellWriteGuard ?? SETTINGS.shellWriteGuard.default) !== false ? (keepWatching ??= keepWatch(opts.keep, () => ctx.cwd)) : undefined;
          let before: string | undefined;
          try { before = watch?.before(); } catch { /* a watch that fails must not fail the command */ }
          let out: ToolOut;
          try {
            out = await run(args, ctx, target ?? { abs: ctx.cwd, root: ctx.cwd });
          } catch (e) {
            out = { text: `${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
          }
          let after: string | undefined;
          try { after = watch?.after(); } catch { /* as above */ }
          if (after) emit({ type: 'hook', event: 'keep-guard', tool: tool.name, decision: 'changed', reason: after });
          const notes = [before, after].filter(Boolean).join('\n\n');
          return notes ? { ...out, text: `${out.text}\n\n${notes}`, ...(out.full !== undefined ? { full: `${out.full}\n\n${notes}` } : {}) } : out;
        },
      };
    } catch (e) {
      return plain(`Blocked by Reins: internal error (${red(e instanceof Error ? e.message : String(e), 200)}).`, true);
    }
  }

  /**
   * Git Bash prints `/c/x` for `c:/x`, so a file tool's path argument is read that way there. Done to the parsed input, so the rules, the hooks,
   * the guards, the question and the tool all see one path; the history keeps what the model wrote.
   */
  function winPaths(name: string, input: unknown): unknown {
    const arg = gitBash ? offered(platform, gitBash).find((t) => t.name === name)?.path?.arg : undefined;
    const v = arg ? (input as Record<string, unknown> | null)?.[arg] : undefined;
    if (typeof v !== 'string') return input;
    const to = /^\/[a-z]$/i.test(v) ? `${v[1]}:/` : msysPath(v);   // a bare `/c` is the drive here, not a flag
    return to === v ? input : { ...(input as object), [arg!]: to.replace(/^[a-z](?=:)/, (d) => d.toUpperCase()) };
  }

  /**
   * Spec 4.1 and 6.3, asked before each model call: why this call must not be sent, or undefined. The room is the run's now (`usdRoom`) less
   * what this turn has spent; `maxUsd` is what this session may spend since it opened. A limit with a model that has no price, or a total
   * that is unknown (an unpriced call, a lost reply), cannot be held, so the call is not sent: unknown is never counted as zero.
   */
  function usdStop(): string | undefined {
    const room = opts.usdRoom?.();
    const cap = opts.maxUsd;
    if (room === undefined && cap === undefined) return undefined;
    // A figure that is not a number (a NaN room from the host, an infinite cap) cannot be held either: every comparison with it would be false.
    if ([room, cap, total, base, openTotal].some((x) => x !== undefined && !Number.isFinite(x))) return USD_USED_UP;
    const limit = Math.round(Math.min(room ?? Infinity, cap ?? Infinity) * 1e6) / 1e6;
    if (!priceOf(p, model)) return `${model} has no price, so Reins cannot hold the $${limit} budget. Add a price in Settings > Providers, or remove the budget.`;
    if (total === undefined || base === undefined || openTotal === undefined || unknownTail) return USD_UNKNOWN;
    if (room !== undefined && room - (total - base) <= USD_EPSILON) return USD_USED_UP;
    if (cap !== undefined && total - openTotal >= cap - USD_EPSILON) return USD_USED_UP;
    return undefined;
  }

  /**
   * Spec 4.8: one call on the same model summarises the head of the history (old long tool results cut); the tail stays as it is; the history
   * becomes the summary and the tail. Honours the budget first, like any call. The boundary goes into the file only after the summary call
   * returned (a call that fails, stops or is cancelled leaves the file and the history as they were). The boundary line is the first message of the
   * new history with the summary as its `summary` block, and the rest of the tail follows as lines of their own, so the file loads from the boundary
   * to exactly the history in memory. A copied reply carries a usage of nothing (cost 0): its spend is in the line it was first written in, and
   * a reply with no usage would make the total of the file unknown.
   */
  async function compactNow(signal: AbortSignal, trigger: 'manual' | 'overflow'): Promise<{ before: number; after: number } | 'none' | 'cancelled' | { stop: string }> {
    const stop = usdStop();
    if (stop) return { stop };
    const paired = pairUp(history).msgs;
    const cut = chooseCut(paired, info?.context);
    if (cut === undefined) return 'none';
    const head = stubOldResults(paired, cut).slice(0, cut);
    // ponytail: a head larger than the window makes the summary call itself too long (its own final error); the user starts a new session.
    const req: ModelRequest = {
      model,
      system: SUMMARY_SYSTEM,
      messages: [{ role: 'user', blocks: [{ type: 'text', text: transcript(head) }] }],
      ...(info?.maxOutput !== undefined ? { maxOutput: info.maxOutput } : {}),
    };
    const reply = await callWithRetry(req, signal, usdStop);
    if (reply === 'cancelled' || 'stop' in reply) return reply;
    if (reply.cutOff) {
      loseSpend();
      throw new Error(reply.cutOff);
    }
    // The call finished: it is paid for and counted, whatever happens next.
    const spent = charge(reply.usage, reply.unknownUsage);
    // No size: this call read a summary request, not the chat.
    const at = report(spent, reply.unknownUsage ? undefined : reply.usage);
    const said = textOf(reply.blocks).trim();
    if (said === '') {
      // Paid, and nothing to put it on: its usage goes to the file BEFORE the text is judged, and the error carries what was spent to the Run.
      save(() => convo.appendSpend({ model, ...reply.usage, ...(spent !== undefined ? { cost: spent } : {}), at }));
      throw Object.assign(new Error(`${p.label} sent an empty summary, so the conversation was not compressed.`), { paid: costFields() });
    }
    const next = withSummary(said, paired.slice(cut));
    const before = tokensOf(history);
    const after = tokensOf(next);
    save(() => {
      convo.appendSummary(next[0]!, p.protocol, { model, ...reply.usage, ...(spent !== undefined ? { cost: spent } : {}), at });
      for (const m of next.slice(1)) convo.appendMsg(m, p.protocol, m.role === 'assistant' ? { model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } : undefined);
    });
    history = next;
    if (opts.onUnload) {
      // A load whose text went into the summary is no longer loaded, unless the kept part holds it too.
      const items = itemsOfHistory(paired);
      const loadsIn = (msgs: Msg[]) => new Set(msgs.flatMap((m) => m.blocks.flatMap((b) => { const x = b.type === 'tool_result' ? items?.get(b.id) : undefined; return x?.load ? [x.id] : []; })));
      const kept = loadsIn(paired.slice(cut));
      const gone = [...loadsIn(paired.slice(0, cut))].filter((x) => !kept.has(x));
      if (gone.length) opts.onUnload(gone);
    }
    cached = { model: '', tokens: 0 };
    clearedTo = 0;
    emit({ type: 'compacted', trigger, before, after });
    return { before, after };
  }

  /** The chat's size after a call; a reply with no usage has none. */
  const sizeOf = (usage: Usage, unknown: boolean) => (unknown ? undefined : usage.input + usage.cacheRead + usage.cacheWrite + usage.output);

  async function runTurn(text: string, media: Media[], ac: AbortController): Promise<TurnResult> {
    const signal = ac.signal;
    const max = h.settings?.maxCallsPerTurn ?? SETTINGS.maxCallsPerTurn.default;
    // Where this turn began in the history; a compaction in the turn makes the index mean nothing, and then nothing is cut back (Infinity).
    let mark = history.length;
    turnEvents = [];
    // Written to the file with the first reply, not before: a turn that got no reply at all leaves no trace there either.
    // No empty text part next to media (some providers refuse one); the refs ride in the message, never their bytes.
    const userMsg: Msg = { role: 'user', blocks: [...(text === '' && media.length ? [] : [{ type: 'text' as const, text }]), ...media.map((m): Block => ({ type: 'media', media: m }))] };
    let userSaved = false;
    let shrunk = false;
    history.push(userMsg);
    let calls = 0;
    let finished = 0;
    let lastUsage: Usage | undefined;
    /** The search result blocks of this turn's native search calls, handed to the caller on the result (spec D1's url check). */
    const sources: unknown[] = [];
    /** The prompt size the provider reported for the last call, and the estimate of the history that call was sent (see clearOldResults). */
    let seen: { real: number; est: number } | undefined;
    let lastUnknown = false;
    const unknownAtStart = unknownCalls;
    // Each turn, not once: a tool added while the chat is open is offered at the next turn (the host answers from its cache when warm).
    backend = { tools: [] };
    if (toolsOn && opts.onAgentTool && h.hostConfig) {
      try {
        const taken = new Set([...offered(platform, gitBash).map((t) => t.name), ...hostTools.map((t) => t.name)]);
        trace('host tools');
        const cfg = await h.hostConfig('reins');
        trace('host tools done');
        backend = { tools: (cfg?.tools ?? []).filter((t) => !taken.has(t.name)), ...(cfg?.guidance ? { guidance: cfg.guidance } : {}) };
      } catch {
        // The backend is down: the turn goes on without its tools.
      }
    }
    // Once per turn, not per model call: the project's files as the file tools would read them.
    const parts: PromptParts = {
      cwd,
      platform,
      tools: toolsOn ? [...offered(platform, gitBash).map((t) => t.name), ...listed().map((t) => t.name)] : [],
      nonce,
      workRules: opts.workRules,
      guidance: [opts.guidance ?? '', backend.guidance ?? ''],
      instructions: opts.instructions === false ? [] : readInstructions({ cwd, home: h.home, platform, fs: deps.fs, redact: red, redactAll: redAll, names: p.instructions }),
      skills: opts.skills,
      memory: opts.memory,
    };
    const { system, tail } = systemPrompt(parts);

    /**
     * `error`: the turn failed (an `error` event, which the session reads as a dead engine). `budget`: the turn stopped because a USD limit cannot
     * be held; that is a normal stop, so it is one `hook` event and no `error`, and the engine and its conversation stay (spec 6.3).
     */
    const finish = (text: string, error?: string, budget = false): TurnResult & { sources?: unknown[] } => {
      if (error) emit({ type: 'error', message: error });
      if (budget) emit({ type: 'hook', event: 'usd-stop', decision: 'stopped', reason: text });
      if (lastUsage) {
        // A reply with no usage has no size: the row says the model and leaves `used` out, so the context is unknown (a switch asks), never 0.
        const used = sizeOf(lastUsage, lastUnknown);
        emit({ type: 'usage', model, ...(used !== undefined ? { used } : {}), ...(info?.context !== undefined ? { window: info.context } : {}) });
      }
      return {
        text,
        ...costFields(),
        ...(error || budget ? { isError: true } : {}),
        ...(budget ? { budgetStop: true } : {}),
        ...(sources.length ? { sources } : {}),
        events: turnEvents,
      };
    };

    /** The turn ends here because no call may be sent: answered tool calls stay, a turn with no reply at all leaves no trace (its text is sent again). */
    const stopForBudget = (words: string): TurnResult => {
      stubUnanswered();
      if (finished === 0) history = history.slice(0, mark);
      return finish(words, undefined, true);
    };

    /** Stopped before the first reply: the message stays in the history, so the file gets it too. Without it a reopened chat has no file, or has forgotten the message. */
    const keepUser = () => {
      if (!userSaved) save(() => { userSaved = true; convo.appendMsg(userMsg, p.protocol); });
    };

    let closingAsked = false;
    let cool = () => {};
    try {
      for (;;) {
        cool();
        if (signal.aborted) {
          stubUnanswered(signal);
          keepUser();
          return finish('');
        }
        // Before the call, not after it: a call that would start with no room is not sent.
        const stop = usdStop();
        if (stop) return stopForBudget(stop);
        if (++calls > max && max > 0) {
          const words = `Reins stopped this reply after ${max} model calls (the per-reply limit in Settings).`;
          stubUnanswered();
          // An error result carries its words as its text: that is what a Run shows ("the subagent's reply was an error (...)").
          return finish(words, words);
        }
        // Kept in memory for the rest of the session (the file still has the whole results), so later calls send the same cleared prefix and stay cached.
        const paired = pairUp(history).msgs;
        const point = clearPoint(h.settings?.clearResultsAt ?? SETTINGS.clearResultsAt.default, info?.context, info?.maxOutput);
        history = clearOldResults(paired, point, seen, p.dropOldThinking === true, itemsOfHistory(paired), nextClear(point, clearedTo, info?.context, info?.maxOutput));
        const cleared = history !== paired;
        if (cleared) clearedTo = tokensOf(history);
        if (opts.onUnload && history !== paired) tellUnloaded(paired, history);
        const sentEst = tokensOf(history);
        const req: ModelRequest = {
          model,
          system,
          systemTail: tail,
          messages: history,
          ...(toolsOn ? { tools: [...toolSpecs(platform, gitBash), ...listed()] } : {}),
          ...(effort ? { effort } : {}),
          ...(info?.maxOutput !== undefined ? { maxOutput: info.maxOutput } : {}),
          ...(native ? { native } : {}),
        };
        const sized = sizeNext;
        if (sized) {
          sizeNext = false;
          sizeBody = true;
          tellSizes(sizeLines(parts, req));
        }
        const reply = await callWithRetry(req, signal, usdStop, {
          live: true,
          repair: true,
          // A "too long" answer compacts once in the whole turn, however many calls the turn makes; a second one is the final error.
          again: async () => {
            if (shrunk) return undefined;
            shrunk = true;
            seen = undefined;
            const done = await compactNow(signal, 'overflow');
            if (done === 'cancelled' || done === 'none' || 'stop' in done) return done === 'none' ? undefined : done;
            // The tail, which holds this turn's user message, was written to the file with the boundary.
            userSaved = true;
            mark = Infinity;
            return 'ok';
          },
        });
        if (reply === 'cancelled') {
          stubUnanswered(signal);
          keepUser();
          return finish('');
        }
        if ('stop' in reply) return stopForBudget(reply.stop);

        // The call finished: it is paid for and counted, whatever happens next.
        finished++;
        lastUsage = reply.usage;
        lastUnknown = reply.unknownUsage === true;
        cached = { model, tokens: reply.usage.cacheRead + reply.usage.cacheWrite };
        seen = lastUnknown ? undefined : { real: reply.usage.input + reply.usage.cacheRead + reply.usage.cacheWrite, est: sentEst };
        if (cleared && seen) clearedTo = Math.max(clearedTo, seen.real);
        const spent = charge(reply.usage, reply.unknownUsage, reply.extraUsd);
        const used = sizeOf(reply.usage, lastUnknown);
        if (sized) tellSizes([countLine(lastUnknown ? undefined : reply.usage, bodyChars)]);
        const at = report(spent, lastUnknown ? undefined : reply.usage, { ...(used !== undefined ? { used } : {}), ...(info?.context !== undefined ? { window: info.context } : {}) });
        if (reply.sources) sources.push(...reply.sources);

        // Tool-call arguments arrive as JSON text; a block keeps them parsed when they are, as the text when they are not.
        // Keyed by the block itself: two calls with the same id (a broken provider) never share an input.
        const parsed = new Map<Block, { input: unknown; bad?: string }>();
        // At the output limit the last call may be cut before its first argument: that reads as a call with none.
        const lastCall = reply.limited ? reply.blocks.filter((b) => b.type === 'tool_call').at(-1) : undefined;
        const blocks = reply.blocks.map((b): Block => {
          if (b.type !== 'tool_call') return b;
          try {
            const input: unknown = JSON.parse(b.args as string);
            const parsedBlock = { ...b, args: input };
            parsed.set(parsedBlock, { input: winPaths(b.name, input), ...(b === lastCall && b.args === '{}' ? { bad: CALL_CUT } : {}) });
            return parsedBlock;
          } catch (e) {
            parsed.set(b, { input: b.args, bad: reply.limited ? CALL_CUT : `Your arguments were not valid JSON: ${(e as Error).message}. Call the tool again.` });
            return b;
          }
        });
        const assistant: Msg = { role: 'assistant', blocks, ...(reply.extra ? { extra: reply.extra } : {}) };
        history.push(assistant);
        save(() => {
          if (!userSaved) {
            userSaved = true;
            convo.appendMsg(userMsg, p.protocol);
          }
          // The reply and its spend are one line.
          convo.appendMsg(assistant, p.protocol, { model, ...reply.usage, ...(spent !== undefined ? { cost: spent } : {}), at });
        });
        // Cut off by Reins: the notice is the reply (in the history and the file), its cost is unknown, and the turn ends as an error.
        if (reply.cutOff) return finish(reply.cutOff, reply.cutOff);

        // The loop has already joined the stream's deltas into whole messages, so a key split across deltas is whole here and one redaction finds it.
        // History keeps the raw text: the next request goes to the provider that wrote it.
        const thought = redAll(blocks.flatMap((b) => (b.type === 'thinking' ? [b.text] : [])).join(''));
        if (thought !== '') emit({ type: 'thinking', tokens: Math.ceil(thought.length / 4), text: thought });
        const asked = callsOf(blocks);
        const wrote = redAll(textOf(blocks));
        // The person must see that the text ends in the middle. The note is not in the history: the model did not write it.
        const said = reply.limited && !asked.length ? `${wrote}${wrote === '' ? '' : '\n\n'}${REPLY_CUT}` : wrote;
        if (said !== '') emit({ type: 'text', text: said });
        tellText();   // after the row, so the text never blinks away
        if (!asked.length) {
          // The model is done: the host may add its closing notes (the big-job playbook note) and give it one more round, once per turn.
          let closing: string[] = [];
          if (!closingAsked) {
            closingAsked = true;
            try {
              const got: unknown = opts.hostNotes?.(true);
              if (Array.isArray(got)) closing = got.filter((x): x is string => typeof x === 'string' && x !== '');
            } catch {
              closing = [];
            }
          }
          if (signal.aborted) return finish(said);
          // The host may go on once the closing notes are done (the goal judge): a string is a user message, a throw is none.
          let pushed = closing;
          if (!closing.length && opts.onDone) {
            try {
              const more = await opts.onDone(said, signal);
              if (typeof more === 'string' && more !== '' && !signal.aborted) {
                pushed = [more];
                // A goal turn may run for hours: one more compaction is allowed for each round.
                shrunk = false;
              }
            } catch {
              pushed = [];
            }
          }
          if (!pushed.length) return finish(said);
          const more: Msg = { role: 'user', blocks: pushed.map((t): Block => ({ type: 'text', text: t })) };
          history.push(more);
          save(() => convo.appendMsg(more, p.protocol));
          continue;
        }

        cool = keepWarm(signal, usdStop);
        // The event shows a redacted copy of the input; the tool is given the arguments as they came.
        for (const c of asked) emit({ type: 'tool_call', tool: c.name, input: publicInput(parsed.get(c)!.input), id: c.id });
        if (signal.aborted) {
          stubUnanswered(signal);
          return finish('');
        }
        const seenLater = new Map<string, number>();
        const ctx: ToolCtx = { reads, seenLater, cwd, home: h.home, policy: opts.policy, signal, redact: red, redactAll: redAll, platform, gitBash, holdsSecret: h.holdsSecret, env: h.shellEnv, redactStream: h.redactStream, background: h.background, outDir, putMedia: (buf, name) => putMedia(h.home, Readable.from([buf]), name, redAll), ...(deps.fs ? { fs: deps.fs } : {}) };
        // Settles when the turn is aborted: a tool that does not look at the signal (a stuck read) is no longer waited for, and its late answer is dropped.
        const aborted = new Promise<'aborted'>((ok) => {
          if (signal.aborted) ok('aborted');
          else signal.addEventListener('abort', () => ok('aborted'), { once: true });
        });
        // W49 T9: each call has its own stop (so a silent call can be ended alone) and its own silence watch; `alive` is what its output touches.
        const perCall = new Map<string, { ac: AbortController; touch?: () => void }>();
        const ctxFor = (c: Call): ToolCtx => {
          if (!silenceOf()) return ctx;
          const e = perCall.get(c.id) ?? { ac: new AbortController() };
          perCall.set(c.id, e);
          return { ...ctx, signal: AbortSignal.any([signal, e.ac.signal]), alive: () => e.touch?.() };
        };
        // The call that was asked for runs inside its silence watch: a quiet call shows the live line, and a long silence ends this call alone (the agent reads why as its result).
        const guarded = (c: Call, r: Prep): Prep => {
          const sil = silenceOf();
          const e = perCall.get(c.id);
          if (!('parallel' in r) || !sil || !e) return r;
          const inner = r.run;
          r.run = async () => {
            let tripped: (o: ToolOut) => void = () => {};
            const silent = new Promise<ToolOut>((ok) => { tripped = ok; });   // settles only when the call is stopped for silence
            const sw = silenceWatch({ key: c.id, what: `The ${c.name} call`, showMs: sil.showMs, stopMs: sil.stopMs, row: tell, onStop: (w) => { tripped({ text: w.words, isError: true }); e.ac.abort(new Error(w.words)); } });
            e.touch = sw.touch;
            try { return await Promise.race([inner(), silent]); } finally { sw.end(); perCall.delete(c.id); }
          };
          return r;
        };
        const runIt = async (r: { run: () => Promise<ToolOut> }): Promise<ToolOut | undefined> => {
          // Nothing starts once the turn is aborted (a synchronous Write would be done before the race could look at the signal).
          if (signal.aborted) return undefined;
          const out = await Promise.race([r.run(), aborted]);
          return out === 'aborted' || signal.aborted ? undefined : out;
        };
        const results: Block[] = [];
        /** A long result that is a loaded skill or playbook. */
        const rules = (c: Call, text: string): boolean => {
          if (text.length <= SPILL_AT) return false;
          try { const x = opts.itemOf?.(c.name, c.args); return !!x?.load && !x.unloadable; } catch { return false; }
        };
        /**
         * A result over SPILL_AT (redacted) goes whole to `<outDir>/<call id>.txt`; the agent gets its head, its tail and the path. A tool that pages
         * itself is left as it is, and so is a loaded skill or playbook (`rules`): the agent has to follow all of it, and its loader has bounded it. undefined: not spilled (small, pages, or the file could not be written), so the usual cut applies.
         * `out`: a tool that cut its own text (the shell) gives the whole of it here, or says how much is gone; `text` may have a hook's words after it.
         */
        const spill = (c: Call, text: string, out?: ToolOut): string | undefined => {
          const full = redAll(out?.full !== undefined ? out.full + text.slice(out.text.length) : text);
          if (full.length <= (rules(c, full) ? LOAD_MAX : SPILL_AT) || (toolsOn ? offered(platform, gitBash).find((t) => t.name === c.name) : undefined)?.pages) return undefined;
          try {
            const file = path.join(outDir, `${c.id.replace(/[^\w.-]/g, '_')}.txt`);
            fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
            fs.writeFileSync(file, full, { mode: 0o600 });
            // The note sits at the cut: the first hidden line is the one the head ends in, the last is the one the tail starts in (both partly shown, so Read gets them whole).
            const head = full.slice(0, SPILL_HEAD);
            const tail = full.slice(-SPILL_TAIL);
            const lines = (s: string) => s.split('\n').length;
            const a = lines(head);
            const b = lines(full) - lines(tail) + 1;
            const command = c.name === shellToolName(platform, gitBash) ? (c.args as { command?: unknown } | null)?.command : undefined;
            const lone = typeof command === 'string' ? loneFile(command) : undefined;
            const isFile = lone ? ` This is a file: Read ${path.resolve(cwd, ...(gitBash ? lone.map(msysPath) : lone))} shows it in pages without a cut.` : '';
            if (out?.lost) return `${head}\n[Reins: the middle of this output is not shown here. Its start and its end, more than you see here, are in ${file}; Read or Grep that. ${out.lost} more characters from the middle were not saved: run the command again with its output narrowed, or send it to a file, before you rely on what is missing.${isFile}]\n${tail}`;
            return `${head}\n[Reins: ${full.length - SPILL_HEAD - SPILL_TAIL} characters (lines ${a} to ${b} of ${lines(full)}) are not shown here. The whole output is in ${file}; Read it with offset ${a} and limit ${b - a + 1}, or Grep it, before you rely on what is missing.${isFile}]\n${tail}`;
          } catch {
            return undefined;
          }
        };
        /** The result enters the conversation and the events once, redacted and capped (spec 8.3 choke point 3). A refusal also says so as events. */
        const settle = (c: Call, text: string, isError: boolean, denied = false, out?: ToolOut) => {
          const { media, show } = out ?? {};
          const shown = spill(c, text, out) ?? cutText(red, redAll, text, rules(c, text) ? LOAD_MAX : undefined);
          if (denied) {
            emit({ type: 'refusal', reason: shown });
            emit({ type: 'hook', event: 'pre-tool', tool: c.name, decision: 'deny', reason: shown });
          }
          emit({ type: 'tool_result', tool: c.name, output: shown, id: c.id, ...(isError ? { error: true as const } : {}), ...(isError && signal.aborted ? { stopped: true as const } : {}), ...(media?.length ? { media } : {}), ...(show && media?.length ? { show } : {}) });
          results.push(resultBlock(c.id, shown, isError, media));
        };
        /**
         * Puts the question to the user (spec 4.5 step 4) and gives the answer; undefined when the turn was aborted first (the question is void:
         * the host closes it when the turn ends, and a late answer is dropped). The raw input goes to the host. A failure or a malformed answer is a deny.
         */
        const askUser = async (c: Call, req: ToolRequest): Promise<Decision | undefined> => {
          let d: Decision;
          try {
            const answer = Promise.resolve().then(() => onApprove(req));
            answer.catch(() => {}); // a rejection after the abort has no one to tell
            const got = await Promise.race([answer, aborted]);
            if (got === 'aborted' || signal.aborted) return undefined;
            if (got?.behavior !== 'allow' && got?.behavior !== 'deny') throw new Error('the answer was not allow or deny');
            d = got;
          } catch (e) {
            d = { behavior: 'deny', message: `Blocked by Reins: internal error (${red(e instanceof Error ? e.message : String(e), 200)}).` };
          }
          emit({ type: 'hook', event: 'approve', tool: c.name, decision: d.behavior, ...(d.message ? { reason: redAll(d.message) } : {}) });
          // The event itself may have interrupted the turn (a host listening for it): then the answer does not count.
          return signal.aborted ? undefined : d;
        };
        /**
         * W24 hooks, raced with the abort like a tool wait (Stop does not wait for the hook's command). A hook that throws blocks (fail closed).
         * Only called when the host has the member, so with no hook this path is as it was. `undefined` = pass; `stopped` = the turn was stopped.
         */
        const stopped = Symbol('stopped');
        const hookWait = async <T extends string | { ask: string } | undefined>(ask: () => Promise<T>): Promise<T | typeof stopped | string> => {
          try {
            const answer = Promise.resolve().then(ask);
            answer.catch(() => {});
            const got = await Promise.race([answer, aborted]);
            return got === 'aborted' || signal.aborted ? stopped : got;
          } catch (e) {
            return `Blocked by Reins: internal error (${red(e instanceof Error ? e.message : String(e), 200)}).`;
          }
        };
        const preHook = (c: Call) => hookWait(() => h.preTool!(c.name, parsed.get(c)!.input, c.id, signal));
        /** The result with a hook's words added, or as it was; undefined when stopped. */
        const postHook = async (c: Call, out: ToolOut): Promise<string | undefined> => {
          const more = await hookWait(() => h.postTool!(c.name, parsed.get(c)!.input, out.text, signal));
          if (more === stopped) return undefined;
          if (more === undefined) return out.text;
          emit({ type: 'hook', event: 'post-tool', tool: c.name, decision: 'block', reason: cutText(red, redAll, more) });
          return `${out.text}\n\n${more}`;
        };
        // The host's gate (the restore point on a plain chat): nothing above ran a hook or a tool yet. A Stop does not wait for it; a throw is the same as done.
        if (opts.beforeTools) {
          const gate = Promise.resolve().then(opts.beforeTools).then(() => undefined, () => undefined);
          if ((await Promise.race([gate, aborted])) === 'aborted' || signal.aborted) {
            stubUnanswered(signal);
            return finish('');
          }
        }
        const ready = asked.map((c) => guarded(c, prepare(c, parsed.get(c)!, ctxFor(c))));
        if (ready.every((r) => 'run' in r && r.parallel)) {
          // Only reads inside the folder: all at once, the results in the model's order. A call that was cut short by an interrupt does not count.
          // A PreToolUse hook is asked first, one call at a time in the model's order; a blocked call is not run.
          const why: Array<string | undefined> = [];
          const userNo = new Set<Call>();
          if (h.preTool) for (const c of asked) {
            let w = await preHook(c);
            if (w === stopped) break;
            if (w && typeof w === 'object') {
              // A rule asks: a person answers, in the model's order, before the batch runs; the others still run.
              const d = await askUser(c, { tool: c.name, input: parsed.get(c)!.input, id: c.id, reason: w.ask, human: true });
              if (!d) break;
              if (d.behavior === 'allow') w = undefined;
              else { userNo.add(c); w = d.message || DENIED; }
            }
            why.push(w);
          }
          if (!h.preTool || why.length === asked.length) {
            const outs = await Promise.all(ready.map((r, i) => (why[i] === undefined ? runIt(r as { run: () => Promise<ToolOut> }) : undefined)));
            for (let i = 0; i < asked.length; i++) {
              const c = asked[i]!;
              if (why[i] !== undefined) { settle(c, why[i]!, true, !userNo.has(c)); continue; }
              const out = outs[i];
              if (!out) continue;
              const text = h.postTool ? await postHook(c, out) : out.text;
              if (text === undefined) break;
              settle(c, text, out.isError === true, false, out);
            }
          }
        } else {
          // Anything else, one by one in the model's order; each call is judged just before it runs, not at the start of the batch.
          for (let i = 0; i < asked.length; i++) {
            if (signal.aborted) break;
            let r = i === 0 ? ready[0]! : guarded(asked[i]!, prepare(asked[i]!, parsed.get(asked[i]!)!, ctxFor(asked[i]!)));
            if ('run' in r) {
              let rule: string | undefined;
              if (h.preTool) {
                const why = await preHook(asked[i]!);
                if (why === stopped) break;
                if (typeof why === 'object') rule = why.ask;
                else if (why !== undefined) {
                  settle(asked[i]!, why, true, true);
                  continue;
                }
              }
              // A rule that asks always shows a card, for any tool (a read too), and a person answers it.
              const req: ToolRequest | undefined = rule !== undefined ? { ...(r.ask ?? { tool: asked[i]!.name, input: parsed.get(asked[i]!)!.input, id: asked[i]!.id }), reason: rule, human: true } : r.ask;
              if (req) {
                const d = await askUser(asked[i]!, req);
                if (!d) break;
                // A user's no is not a guard refusal: no `refusal` event, so the receipt does not count it.
                if (d.behavior !== 'allow') {
                  settle(asked[i]!, d.message || DENIED, true);
                  continue;
                }
              }
              if (r.ask) {
                // The user answered about the call as it was. Time has passed: judge it again from the start (the path, the policy, the word scan)
                // and run only a call that is the same question. Reins, not the user, refuses a call that is not.
                const fresh = guarded(asked[i]!, prepare(asked[i]!, parsed.get(asked[i]!)!, ctxFor(asked[i]!)));
                if (!('run' in fresh)) {
                  settle(asked[i]!, fresh.text, true, true);
                  continue;
                }
                if (fresh.same !== r.same) {
                  settle(asked[i]!, PATH_CHANGED, true, true);
                  continue;
                }
                r = fresh;
              }
              try { h.beforeTool?.(asked[i]!.name, parsed.get(asked[i]!)!.input, asked[i]!.id); } catch { /* the host's own problem */ }
              const out = await runIt(r);
              if (!out) break;
              const text = h.postTool ? await postHook(asked[i]!, out) : out.text;
              if (text === undefined) break;
              settle(asked[i]!, text, out.isError === true, false, out);
            } else settle(asked[i]!, r.text, true, r.denied);
          }
        }
        // The completed results enter the history first: whatever the cards do, they are not lost.
        const message: Msg = { role: 'user', blocks: results };
        if (results.length) history.push(message);
        if (signal.aborted) {
          // What did finish happened for real: it is kept. The calls it does not answer are stubbed again when the file is read.
          if (results.length) save(() => convo.appendMsg(message, p.protocol));
          stubUnanswered(signal);
          return finish('');
        }
        for (const [abs, at] of seenLater) reads.set(abs, at);
        // Spec 4.5 step 6: the cards queued while the tools ran go in the same user message as the results, after them. An aborted batch leaves them queued.
        // A host that throws, or answers with anything but a list of texts, delivers no card.
        // A card is its text, or its text and the media that ride with it (a steer with attachments).
        let cards: Array<{ text: string; media: Media[] }> = [];
        try {
          const got: unknown = opts.pendingCards?.();
          if (Array.isArray(got)) {
            cards = got.flatMap((x): Array<{ text: string; media: Media[] }> => {
              if (typeof x === 'string') return [{ text: x, media: [] }];
              const o = x as { text?: unknown; media?: unknown } | null;
              return o && typeof o.text === 'string' ? [{ text: o.text, media: Array.isArray(o.media) ? (o.media as Media[]) : [] }] : [];
            });
          }
        } catch {
          cards = [];
        }
        emit({ type: 'hook', event: 'post-tool', tool: asked.at(-1)!.name, decision: cards.length ? 'card' : 'pass' });
        // ponytail: a card is never cut to nothing (at least 500 characters of text), so more than about 20 cards in one round go over the 10,000
        // characters of CARD_CONTEXT_LIMIT. A person types few; a bounded drain (the host handing over only what fits) would belong to the host.
        const budget = Math.max(500, Math.floor(CARD_CONTEXT_LIMIT / Math.max(cards.length, 1)) - 400);
        const wrapped = cards.flatMap(({ text: card, media }): Block[] => {
          emit({ type: 'card_delivered', card, channel: 'mid-turn' });
          return [{ type: 'text', text: wrapCard(card.length > budget ? noLoneSurrogate(card.slice(0, budget)) + CARD_CUT : card, nonce) }, ...media.map((m): Block => ({ type: 'media', media: m }))];
        });
        if (wrapped.length) {
          const placed = results.length > 0;
          results.push(...wrapped);
          if (!placed) history.push(message);
        }
        // Reins' own notes (not the user's): plain text after the results and cards. A host that throws gives none.
        let notes: string[] = [];
        try {
          const got: unknown = opts.hostNotes?.();
          if (Array.isArray(got)) notes = got.filter((x): x is string => typeof x === 'string' && x !== '');
        } catch {
          notes = [];
        }
        if (notes.length && results.length) results.push(...notes.map((text): Block => ({ type: 'text', text })));
        if (message.blocks.length) save(() => convo.appendMsg(message, p.protocol));
      }
    } catch (e) {
      stubUnanswered(signal);
      // A turn that got no reply at all leaves no trace: its text is sent again by whoever retries it, or the session tells it with the next message.
      if (finished === 0) history = history.slice(0, mark);
      // `partial`: a call of this turn finished, so the host goes on from the history instead of sending the text again (spec D2).
      if (e instanceof Error) Object.assign(e, { partial: finished > 0 });
      // A host that moves to a fallback model retires this engine, and what the turn's finished calls cost goes with it: the error carries it (and the baseline moves, so it is counted once).
      if (e instanceof Error && (e as { why?: unknown }).why && !(e as { paid?: unknown }).paid && (total !== undefined ? total - base! > 0 : known > knownBase)) Object.assign(e, { paid: costFields() });
      // Spend nobody knows (a call that failed after the provider began to answer) rides on the error: a Run counts it, and a second engine
      // (a subagent) does not start as if nothing was spent. A known sum is carried by the next turn's cost, as before.
      throw carryUnknown(e, unknownAtStart);
    } finally {
      cool();
    }
  }

  /** The start of a turn or a compaction: refuses when closed, busy or without a key; the abort of the work that follows. */
  function begin(): AbortController {
    if (closed) throw new Error('the session is closed');
    if (turnAbort) throw new Error('a turn is already running');
    if (h.key?.(p).state === 'missing') throw new Error(noKey());
    return (turnAbort = new AbortController());
  }

  return {
    sessionId,
    holdsSpend: () => kept,
    // With clearing off the window still bounds a skill, so the default setting stands in.
    skillMax: () => skillLimit(clearPoint(h.settings?.clearResultsAt || SETTINGS.clearResultsAt.default, info?.context, info?.maxOutput)),
    async turn(text, media) {
      const ac = begin();
      try {
        return await runTurn(text, media ?? [], ac);
      } finally {
        turnAbort = undefined;
      }
    },
    // Runs as a turn does: one at a time (a second call while one runs is refused), and `interrupt` cancels it.
    async compact() {
      const ac = begin();
      turnEvents = [];
      const unknownAtStart = unknownCalls;
      try {
        const done = await compactNow(ac.signal, 'manual');
        if (typeof done === 'object' && 'stop' in done) {
          emit({ type: 'hook', event: 'usd-stop', decision: 'stopped', reason: done.stop });
          return { text: done.stop, ...costFields(), isError: true, budgetStop: true, events: turnEvents };
        }
        return { text: done === 'none' ? 'Nothing to compress yet: the conversation is short.' : '', ...costFields(), events: turnEvents };
      } catch (e) {
        throw carryUnknown(e, unknownAtStart);
      } finally {
        turnAbort = undefined;
      }
    },
    async interrupt() {
      turnAbort?.abort();
    },
    events: {
      // ponytail: live events go to EngineHost.onLive, as the CLI engine's do; nothing reads this stream.
      async *[Symbol.asyncIterator]() {},
    },
    async close() {
      closed = true;
      turnAbort?.abort();
      convo.release();
    },
  };
}
