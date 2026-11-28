import { runCommand } from './commands.js';

// W24 hooks: a command run at a checkpoint the loop already has, with the hook contract other agent apps use (JSON on stdin; exit 2 or a block answer blocks).
// This file only matches, runs and reads the answer. The session decides where each event is called and what a block does there.

export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SessionStart'] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface Hook {
  event: HookEvent;
  /** The name of the mod it came from, for the words that say which hook spoke. */
  label: string;
  command: string;
  /** A regex on the tool name (the two tool events only). None, "" or "*": every tool. */
  matcher?: string;
  /** Seconds. None: no timer. */
  timeout?: number;
  /** The published copy of the mod folder: `{dir}` in the command. */
  dir?: string;
}

export interface HookCall {
  event: HookEvent;
  sessionId: string;
  cwd: string;
  env: () => NodeJS.ProcessEnv;
  redactAll: (text: string) => string;
  /** Stop: ends the running hook at once and drops the answer. */
  signal: AbortSignal;
  tool?: string;
  input?: unknown;
  output?: string;
  prompt?: string;
  source?: 'startup' | 'resume';
}

export interface HookAnswer {
  /** Why the call or message must not go on. Only the events that can block ever set it. */
  block?: string;
  /** Text to add (UserPromptSubmit, SessionStart, PostToolUse). */
  context?: string;
  /** The hook that set `block`, or the last that added `context`. */
  by?: string;
  /** One line each for a hook that failed where a failure does not block. */
  notes: string[];
}

const CAN_BLOCK: HookEvent[] = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'];
const CAN_ADD: HookEvent[] = ['UserPromptSubmit', 'SessionStart', 'PostToolUse'];
const TOOL_EVENTS: HookEvent[] = ['PreToolUse', 'PostToolUse'];

/** Whether a hook runs for this event and tool. A matcher that is not a regex matches nothing. */
export function matches(h: Hook, event: HookEvent, tool?: string): boolean {
  if (h.event !== event) return false;
  if (!TOOL_EVENTS.includes(event) || h.matcher === undefined || h.matcher === '' || h.matcher === '*') return true;
  try {
    return new RegExp(`^(?:${h.matcher})$`).test(tool ?? '');
  } catch {
    return false;
  }
}

/** `[hook name] text`: how a hook's words are put in a result. */
export const tag = (by: string, text: string) => `[hook ${by}] ${text}`;

/** A copy with every string redacted: no key reaches a child. */
const hide = (v: unknown, red: (t: string) => string): unknown =>
  typeof v === 'string' ? red(v) : Array.isArray(v) ? v.map((x) => hide(x, red)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hide(x, red)])) : v;

function readJson(stdout: string): Record<string, unknown> | undefined {
  const all = stdout.trim();
  if (!all) return undefined;
  for (const s of [all, all.split(/\r?\n/).at(-1)!]) {
    try {
      const v: unknown = JSON.parse(s);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // not JSON: the next try, then plain text
    }
  }
  return undefined;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const firstLine = (s: string) => s.trim().split(/\r?\n/)[0]!.trim();

/** Runs the hooks of one event one after another, in the order given; the first block ends it. Never throws. */
export async function runHooks(hooks: Hook[], o: HookCall, run: typeof runCommand = runCommand): Promise<HookAnswer> {
  const answer: HookAnswer = { notes: [] };
  const payload = JSON.stringify(hide({
    hook_event_name: o.event, session_id: o.sessionId, cwd: o.cwd,
    ...(o.tool !== undefined ? { tool_name: o.tool } : {}), ...(o.input !== undefined ? { tool_input: o.input } : {}),
    ...(o.output !== undefined ? { tool_response: o.output } : {}), ...(o.prompt !== undefined ? { prompt: o.prompt } : {}),
    ...(o.source ? { source: o.source } : {}),
  }, o.redactAll));
  const adds: string[] = [];
  for (const h of hooks) {
    if (!matches(h, o.event, o.tool)) continue;
    if (o.signal.aborted) return { notes: [] };
    const command = h.dir === undefined ? h.command : h.command.replaceAll('{dir}', `"${h.dir}"`);
    let r: { exitCode: number; stdout: string; stderr: string };
    try {
      r = await run(command, { cwd: o.cwd, env: o.env, input: payload, apart: true, timeoutMs: h.timeout === undefined ? Infinity : h.timeout * 1000, signal: o.signal });
    } catch (e) {
      r = { exitCode: 127, stdout: '', stderr: e instanceof Error ? e.message : String(e) };
    }
    if (o.signal.aborted) return { notes: [] };
    const say = (t: string) => o.redactAll(t);
    let reason: string | undefined;
    if (r.exitCode === 2) {
      reason = say(text(r.stderr) ?? `Blocked by the hook ${h.label}.`);
    } else if (r.exitCode !== 0) {
      const why = firstLine(r.stderr) || firstLine(r.stdout);
      const words = say(`The hook ${h.label} failed (exit ${r.exitCode})${why ? `: ${why}` : ''}.`);
      if (o.event === 'PreToolUse') reason = words;
      else answer.notes.push(words);
    } else {
      const json = readJson(r.stdout);
      if (json) {
        const spec = (json.hookSpecificOutput ?? {}) as Record<string, unknown>;
        if (json.decision === 'block') reason = say(text(json.reason) ?? `Blocked by the hook ${h.label}.`);
        else if (spec.permissionDecision === 'deny') reason = say(text(spec.permissionDecisionReason) ?? `Blocked by the hook ${h.label}.`);
        const more = text(spec.additionalContext);
        if (more && CAN_ADD.includes(o.event)) { adds.push(say(more)); answer.by = h.label; }
      } else if (o.event === 'UserPromptSubmit' || o.event === 'SessionStart') {
        const more = text(r.stdout);
        if (more) { adds.push(say(more)); answer.by = h.label; }
      }
    }
    if (reason !== undefined && CAN_BLOCK.includes(o.event)) {
      answer.block = reason;
      answer.by = h.label;
      break;
    }
  }
  if (adds.length) answer.context = adds.join('\n');
  return answer;
}
