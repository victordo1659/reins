import type { Policy } from './compile.js';
import type { Media } from './media.js';
import { checkTool } from './policy.js';

export interface EngineProbe {
  installed: boolean;
  version?: string;
  loggedIn: boolean | 'unknown';
  capabilities: {
    midTurnSteer: 'native' | 'hook' | 'none';
    preToolDeny: boolean;
    resume: boolean;
  };
  problems: string[];
}

export interface ToolRequest {
  tool: string;
  input: any;
  /** The provider's id for this tool call, when it names one. */
  id?: string;
  /** Why Reins asks, shown on the card ("outside the project"). Absent: the plain card. */
  reason?: string;
  /** The bare name of a Reins agent tool, set by the protocol's engine. */
  agent?: string;
  /** A rule asks: only a person answers (no auto-approve, fence or `--yes`). */
  human?: true;
}

export interface Decision {
  behavior: 'allow' | 'deny';
  message?: string;
}

/** One tool the host answers through `onAgentTool`: its name, words for the model and JSON input schema. */
export interface AgentToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  /** Plain words for the approval card, with `{field}` holes filled from the input (like a loop tool's `words`). */
  words?: string;
  /** The tool only reads: the host runs it without asking. */
  readOnly?: true;
}

export interface OpenOptions {
  cwd?: string;
  sessionId?: string;
  /** The seq of the chat's newest message row, kept in the conversation file beside what is written for it (W57). */
  mark?: () => number | undefined;
  /** The log rows edits replaced, as `from <= seq < to`: what was written for them is not read back. */
  cuts?: Array<{ from: number; to: number }>;
  model?: string;
  /** This process's reasoning level, when it differs from the engine's own (a subagent block's `reasoning:`). */
  effort?: string;
  /** The provider's running cost total that Reins last counted for this session; undefined = not known. */
  costBase?: number;
  /** The per-model running totals Reins last counted for this session; undefined = not known. */
  costBaseByModel?: Record<string, number>;
  readOnly?: boolean;
  /** Windows: the shell this chat has. None: the engine's own setting. */
  windowsShell?: 'powershell' | 'bash';
  /**
   * The engine's done point (after the closing notes): the host may answer with a user message and the turn goes on, or undefined to end it.
   * Not asked for an aborted turn, a cut-off reply or a budget stop. A throw counts as undefined.
   */
  onDone?: (text: string, signal: AbortSignal) => Promise<string | undefined>;
  /** The paths (absolute) of files the chat must not overwrite blind; the refusing tools read it (the keep guard). */
  keep?: () => string[];
  /** false: the engine reads no project instruction files (a one-off judge must not be steered by a repo file). */
  instructions?: false;
  /** true: a failed reply call gets one try, not the table's (the first call after a switch back to the primary). */
  oneTry?: () => boolean;
  policy: () => Policy;
  onApprove?: (req: ToolRequest) => Promise<Decision>;
  /** A card is its text, or its text and the media that ride with it (a steer with attachments). */
  pendingCards?: () => Array<string | { text: string; media: Media[] }>;
  /** W20: Reins' own notes for the agent after a tool round (plain text, not a user card); none: no notes. Asked with `true` once when the model gives its final answer: notes then earn one more round. */
  hostNotes?: (final?: boolean) => string[];
  /** The provider's own cap on this process's spend (a subagent's room); undefined = none. */
  maxUsd?: number;
  /** Live: the USD the run still allows now (the workflow's and the open slice's, the smaller), or undefined for no limit. */
  usdRoom?: () => number | undefined;
  /** Rules for the agent, appended to the notes the protocol hands it. */
  guidance?: string;
  /** Runs a Reins agent tool by its bare name and answers in words. Absent: the agent gets no such tools. */
  onAgentTool?: (name: string, args: unknown) => Promise<string | { text: string; media?: Media[] }>;
  /** The Reins agent tools the host answers through `onAgentTool`, with their input schemas. */
  agentTools?: AgentToolSpec[];
  /** True for a name the host can answer through `onAgentTool` though it is not in `agentTools` (a found tool called by its real name). Only honoured with `onAgentTool`. */
  known?: (name: string) => boolean;
  /**
   * The loadable item a tool call concerns, for the engine's clearing of old results: its id, whether the call loads it, and whether a load of it may be
   * unloaded when no call uses it any more (a tool that is called, not a skill that is read). undefined: not an item. Asked once per call, by call content only.
   */
  itemOf?: (tool: string, args: unknown) => { id: string; load: boolean; unloadable: boolean } | undefined;
  /** Called with the ids of the items whose load the clearing just unloaded, so the host's "loaded" state follows the history. */
  onUnload?: (ids: string[]) => void;
  /** Awaited once per tool batch, after the tool_call events and before any hook or tool runs; a Stop does not wait for it. A throw is the same as done. */
  beforeTools?: () => Promise<void>;
  /** The work rules for an engine that brings none of its own. */
  workRules?: string;
  /** The counts line (what is installed, and how to find it), placed after the project files and before the memory; taken once at open. */
  skills?: string;
  /** The memory block, placed after the guidance; taken once at open. */
  memory?: string;
}

export type EngineEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; tool: string; input: any; id?: string }
  | { type: 'tool_result'; tool: string; output: any; id?: string; error?: true; stopped?: true; media?: Media[]; show?: true }
  | { type: 'refusal'; reason: string }
  | { type: 'card_delivered'; card: string; channel: 'mid-turn' | 'next-turn' }
  | { type: 'cost'; usd: number }
  | { type: 'error'; message: string }
  // The agent's running thinking estimate for this turn; `text` is the finished summary, when the provider sends it (a row without it is a count only).
  | { type: 'thinking'; tokens: number; text?: string }
  // The parent context after a successful turn: tokens used, and the model's window when the provider knows it.
  // `used` is absent when the reply carried no usage: the size of the context is then not known (never 0).
  | { type: 'usage'; model: string; used?: number; window?: number }
  // The provider compressed the context in place; before and after are its own figures (after leaves the system prompt out, so it is a lower bound).
  | { type: 'compacted'; trigger: string; before?: number; after?: number }
  // One adapter-side control call (a hook or an approval), so every call lands in the run log.
  | { type: 'hook'; event: string; tool?: string; decision: string; reason?: string };

export interface TurnResult {
  text: string;
  cost?: number;
  /** The provider's raw running total after this turn. */
  total?: number;
  /** This turn's cost per model (sums to `cost` when known). */
  models?: Record<string, number>;
  /** The provider's raw per-model running totals after this turn. */
  totals?: Record<string, number>;
  /** What this turn spent, or part of it, is NOT known (a reply with no usage, a lost reply): `cost` leaves it out, and a USD limit cannot be held from here on. */
  unknownCost?: true;
  /** The provider reported an error that no interrupt asked for. */
  isError?: boolean;
  /** The engine ended the reply because a USD limit cannot be held (reached, or its spend or price is unknown): the Run pauses on the USD card. */
  budgetStop?: boolean;
  events?: EngineEvent[];
}

export interface EngineSession {
  readonly sessionId: string;
  /** Test seam (fake engine): the memory block this session was opened with. */
  readonly memory?: string;
  /** True once this session has written an account of its spend that a reopen of `sessionId` reads (even if every call so far failed): the host then keeps the id. */
  holdsSpend?(): boolean;
  /** The most characters of one skill this session's model gets; none: the host's default. */
  skillMax?(): number | undefined | Promise<number | undefined>;
  /** A rejection may carry `paid` (`cost`, `total`, `totals`, `models`: what was spent before it failed, e.g. a paid compaction); the Run counts it. */
  turn(text: string, media?: Media[]): Promise<TurnResult>;
  /** Compress the conversation in place, as one turn; a provider without one cannot compress. */
  compact?(): Promise<TurnResult>;
  interrupt(): Promise<void>;
  events: AsyncIterable<EngineEvent>;
  close(): Promise<void>;
}

export interface Engine {
  /** A provider id; any string (the engines are registered by the server, not listed here). */
  readonly id: string;
  probe(): Promise<EngineProbe>;
  open(opts: OpenOptions): Promise<EngineSession>;
}

export interface ScriptedTurn {
  events?: Array<{
    type: 'text' | 'tool_call' | 'agent_tool' | 'tool_result' | 'refusal' | 'cost' | 'error' | 'usage';
    /** usage: the model the reply ran on and the context it used. */
    model?: string;
    used?: number;
    tool?: string;
    /** agent_tool: the bare name of the Reins tool (`tool` is the full name the protocol uses). */
    agent?: string;
    input?: any;
    output?: any;
    reason?: string;
    text?: string;
    usd?: number;
    message?: string;
  }>;
  text: string;
  cost?: number;
  total?: number;
  totals?: Record<string, number>;
  models?: Record<string, number>;
  unknownCost?: true;
  isError?: boolean;
  budgetStop?: boolean;
  /** turn() rejects with this message. */
  reject?: string;
  /** The rejection carries this as `paid` (what was spent, or not known, before it failed). */
  paid?: Pick<TurnResult, 'cost' | 'total' | 'totals' | 'models' | 'unknownCost'>;
  /** Awaited before the turn resolves: a turn in flight. */
  hold?: () => Promise<void>;
}

// A module counter: two opens in one millisecond must not share an id.
let sessions = 0;

export class FakeEngine implements Engine {
  readonly id = 'fake';
  receivedTexts: string[] = [];
  /** Test seam: the media each turn came with (undefined for a turn with none), beside `receivedTexts`. */
  receivedMedia: Array<Media[] | undefined> = [];
  recordedPolicyChecks: Array<{ tool: string; input: any; policy: Policy }> = [];
  interrupted = false;
  interrupts = 0;
  opens: OpenOptions[] = [];
  /** Test hook: runs before each scripted tool call, i.e. while the turn is in flight. */
  onToolCall?: (tool: string) => void;

  private script: ScriptedTurn[];
  private currentTurnIndex = 0;

  constructor(script: ScriptedTurn[] = []) {
    this.script = [...script];
  }

  async probe(): Promise<EngineProbe> {
    return {
      installed: true,
      version: 'fake-1.0',
      loggedIn: true,
      capabilities: {
        midTurnSteer: 'hook',
        preToolDeny: true,
        resume: true,
      },
      problems: [],
    };
  }

  async open(opts: OpenOptions): Promise<EngineSession> {
    const sessionId = `fake-sess-${++sessions}`;
    this.opens.push(opts);

    return {
      sessionId,
      memory: opts.memory,
      turn: async (text: string, media?: Media[]): Promise<TurnResult> => {
        this.receivedTexts.push(text);
        this.receivedMedia.push(media);
        const scripted = this.script[this.currentTurnIndex++] || {
          text: text.includes('REINS: pass |') ? 'REINS: pass' : 'REINS: done',   // a check is told to say pass or fail
        };

        const turnEvents: EngineEvent[] = [];

        await scripted.hold?.();
        if (scripted.reject !== undefined) throw Object.assign(new Error(scripted.reject), scripted.paid ? { paid: scripted.paid } : {});

        if (scripted.events) {
          for (const ev of scripted.events) {
            if (ev.type === 'agent_tool') {
              const req: ToolRequest = { tool: ev.tool!, input: ev.input, agent: ev.agent! };
              // No approver is a deny: the tool never runs unasked.
              const d: Decision = opts.onApprove ? await opts.onApprove(req) : { behavior: 'deny', message: 'not approved' };
              if (d.behavior !== 'allow') {
                turnEvents.push({ type: 'tool_result', tool: ev.tool!, output: d.message ?? 'denied', error: true });
              } else if (!opts.onAgentTool) {
                turnEvents.push({ type: 'tool_result', tool: ev.tool!, output: 'no such tool', error: true });
              } else {
                turnEvents.push({ type: 'tool_call', tool: ev.tool!, input: ev.input });
                const got = await opts.onAgentTool(ev.agent!, ev.input);
                const answer = typeof got === 'string' ? { text: got } : got;
                turnEvents.push({ type: 'tool_result', tool: ev.tool!, output: answer.text, ...(answer.media ? { media: answer.media } : {}) });
              }
            } else if (ev.type === 'tool_call') {
              this.onToolCall?.(ev.tool!);
              const policy = opts.policy();
              this.recordedPolicyChecks.push({
                tool: ev.tool!,
                input: ev.input,
                policy,
              });

              const reason = checkTool(policy, ev.tool!, ev.input, opts.cwd ?? '');
              if (reason) {
                turnEvents.push({ type: 'refusal', reason });
                continue;
              }

              turnEvents.push(ev as EngineEvent);

              // Drain pending cards mid-turn
              if (opts.pendingCards) {
                const pending = opts.pendingCards();
                for (const c of pending) {
                  turnEvents.push({
                    type: 'card_delivered',
                    card: typeof c === 'string' ? c : c.text,
                    channel: 'mid-turn',
                  });
                }
              }
            } else {
              turnEvents.push(ev as EngineEvent);
            }
          }
        }

        return {
          text: scripted.text,
          cost: scripted.cost,
          ...(scripted.total !== undefined ? { total: scripted.total } : {}),
          ...(scripted.totals ? { totals: scripted.totals } : {}),
          ...(scripted.models ? { models: scripted.models } : {}),
          ...(scripted.unknownCost ? { unknownCost: true as const } : {}),
          ...(scripted.isError ? { isError: true } : {}),
          ...(scripted.budgetStop ? { budgetStop: true } : {}),
          events: turnEvents,
        };
      },

      interrupt: async (): Promise<void> => {
        this.interrupted = true;
        this.interrupts++;
      },

      events: {
        [Symbol.asyncIterator]: async function* (this: any) {
          // not used in tests
        },
      },

      close: async (): Promise<void> => {},
    };
  }
}
