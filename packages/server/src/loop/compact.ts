// Compaction (spec 4.8, 4.12c): which part of the history is kept as it is (the tail), what the rest is shown as to the model that summarises it
// (the head, with old long tool results cut), and the history that follows. Pure; the engine makes the call and writes the file.
import { flattenRounds } from './pairs.js';
import { AGENTS_MAX, SKILL_MAX } from './system.js';
import type { Block, Msg } from './types.js';

/** One estimate for every size in this file: characters / 4, rounded up. Not exact (no tokenizer); the figures it gives are said to be estimates. */
export const CHARS_PER_TOKEN = 4;
/** The tail kept as it is: at most this share of the window, and at most this many tokens. */
export const TAIL_SHARE = 0.2;
export const TAIL_MAX_TOKENS = 25_000;
/** A tool result in the head longer than this many characters is cut to one line. */
export const STUB_OVER = 500;

const argsChars = (a: unknown): number => {
  try {
    return (typeof a === 'string' ? a : JSON.stringify(a))?.length ?? 0;
  } catch {
    return 0;
  }
};
const mediaChars = (m: { tokens: number }): number => m.tokens * CHARS_PER_TOKEN;
const blockChars = (b: Block): number =>
  b.type === 'tool_call' ? b.name.length + argsChars(b.args)
    : b.type === 'tool_result' ? b.content.length + (b.media ?? []).reduce((n, m) => n + mediaChars(m), 0)
      : b.type === 'media' ? mediaChars(b.media)
        : b.text.length;
const msgChars = (m: Msg): number => m.blocks.reduce((n, b) => n + blockChars(b), 0);

/** Estimated tokens of a list of messages (history only: the system prompt and tool list are not counted). */
export const tokensOf = (msgs: Msg[]): number => Math.ceil(msgs.reduce((n, m) => n + msgChars(m), 0) / CHARS_PER_TOKEN);

/** Tokens the tail may take: min(20 % of the window, 25,000). A window that is not known leaves only the 25,000. */
export const tailBudget = (windowTokens?: number): number =>
  Math.min(windowTokens !== undefined && Number.isFinite(windowTokens) && windowTokens > 0 ? Math.floor(windowTokens * TAIL_SHARE) : Infinity, TAIL_MAX_TOKENS);

/** The clear trigger never passes this share of the window (a window that is not known leaves the setting). 0 stays off. */
export const CLEAR_WINDOW_SHARE = 0.75;
/** Some providers refuse a request when input plus max output passes the window: the trigger also keeps this many tokens of margin beyond the max output. */
export const CLEAR_OUTPUT_MARGIN = 2_000;
export function clearPoint(setting: number, windowTokens?: number, maxOutput?: number): number {
  if (!(setting > 0 && windowTokens !== undefined && Number.isFinite(windowTokens) && windowTokens > 0)) return setting;
  const room = maxOutput !== undefined && Number.isFinite(maxOutput) && maxOutput > 0 ? Math.floor(windowTokens - maxOutput - CLEAR_OUTPUT_MARGIN) : 0;
  // a max output that leaves no room (room <= 0) is a bad figure; 0 would also mean "off", so the rule is skipped
  return Math.min(setting, Math.floor(windowTokens * CLEAR_WINDOW_SHARE), room > 0 ? room : Infinity);
}

/** After a clear the chat may grow by this share of the clear point before the next one. */
export const CLEAR_GROW_SHARE = 0.45;
/**
 * The size at which the next clear starts. `left` is what the last clear left (0: none yet). A long chat of messages, calls and rules can still be over the
 * clear point after a clear; without room to grow every call then cleared one more result and sent the whole chat uncached, at 12 to 25 times the price.
 * Never past what the window allows (`clearPoint`); a window that is not known gets no extra room.
 */
export function nextClear(point: number, left: number, windowTokens?: number, maxOutput?: number): number {
  const cap = clearPoint(Number.MAX_SAFE_INTEGER, windowTokens, maxOutput);
  if (point <= 0 || left <= 0 || cap === Number.MAX_SAFE_INTEGER) return point;
  return Math.max(point, Math.min(cap, left + Math.floor(point * CLEAR_GROW_SHARE)));
}

/** A user message that no tool call is answered in: where a tail may start. */
const plain = (m: Msg): boolean => m.role === 'user' && !m.blocks.some((b) => b.type === 'tool_result');

/**
 * Where the kept tail starts (an index into `history`, which is paired: spec 4.12b), or undefined when there is nothing before it to summarise.
 * The tail is as much of the end as fits the budget; when that starts inside a tool round the start moves BACK to the user message that began
 * it, so a round is never split and the tail may run over the budget by one round. The tail always holds the last user message and all that
 * follows it (the very last round), however big that is.
 */
export function chooseCut(history: Msg[], windowTokens?: number): number | undefined {
  const room = tailBudget(windowTokens) * CHARS_PER_TOKEN;
  let at = history.length;
  let used = 0;
  while (at > 0 && used + msgChars(history[at - 1]!) <= room) used += msgChars(history[--at]!);
  let cut = Math.min(at, history.length - 1);
  while (cut > 0 && !plain(history[cut]!)) cut--;
  return cut > 0 ? cut : undefined;
}

/** What replaces a long result. */
export const stubText = (chars: number): string => `[tool result cut by compaction, was ${chars} characters]`;

/** The messages before `keepFrom` with every tool result over STUB_OVER characters cut to one line (ids and pairing kept); the rest as they are. */
export function stubOldResults(msgs: Msg[], keepFrom: number): Msg[] {
  return msgs.map((m, i) => {
    if (i >= keepFrom || !m.blocks.some((b) => b.type === 'tool_result' && b.content.length > STUB_OVER)) return m;
    return { ...m, blocks: m.blocks.map((b): Block => (b.type === 'tool_result' && b.content.length > STUB_OVER ? { ...b, content: stubText(b.content.length) } : b)) };
  });
}

/** Mid-turn clearing: the newest tool results kept whole whatever the size, and the trigger-to-target ratio (cut to about half, so the cache breaks once per big step). */
export const CLEAR_KEEP_TOKENS = 30_000;
export const CLEAR_TARGET_SHARE = 0.55;
/** The protected newest results are at most this share of the trigger, so a small window can reach its target. */
export const CLEAR_KEEP_SHARE = 0.2;
/** The loaded skills and playbooks kept are at most this share of the trigger: at the default it holds a skill of SKILL_MAX with its cut note and file list. */
export const CLEAR_RULES_SHARE = 0.3;

/** The most characters of one skill the model gets, from its clear point (`clearPoint`): SKILL_MAX at most, under the share that clearing keeps, and AGENTS_MAX where the window can bear it. */
export function skillLimit(point: number): number {
  const chars = (share: number) => Math.floor(point * share) * CHARS_PER_TOKEN;
  return Math.min(SKILL_MAX, Math.max(chars(CLEAR_KEEP_SHARE), Math.min(AGENTS_MAX, chars(CLEAR_RULES_SHARE))));
}

/** What replaces a tool result cleared in the middle of a turn. It is told once, here, that the agent may run the tool again. */
export const clearedText = (chars: number): string => `[old tool result cleared by Reins to keep the context small, was ${chars} characters; run the tool again if you need it]`;

/** What stands for the image or file of a result whose short text stays. */
export const MEDIA_CLEARED = '[what it showed was cleared by Reins to keep the context small; run the tool again if you need to see it]';
/** A result worth clearing: long text, or an image or file (its text is one line, its size is not). */
const bigResult = (b: Block): boolean => b.type === 'tool_result' && (b.content.length > STUB_OVER || !!b.media?.length);

/** What the host knows of a tool call: the loadable item it concerns (`id`), whether the call loads it, and whether a load of it may be unloaded (a tool that is called, not read). */
export interface LoadInfo { id: string; load: boolean; unloadable: boolean }
/** A load is stale when no call in this many of the newest assistant messages concerns its item. */
export const STALE_MESSAGES = 8;

/** What replaces the result of a stale load: it names the item, so the agent knows what went and how to get it back. */
export const unloadedText = (id: string, chars: number): string => `[Reins unloaded ${id} to keep the context small (was ${chars.toLocaleString('en-US')} characters). Load it again with reins_load before you call it.]`;

/** What replaces the newest copy of a loaded skill or playbook that is too long to keep: its rules are not over because its text went. */
export const lostRulesText = (id: string, chars: number): string => `[Reins cleared the text of ${id} to keep the context small (was ${chars.toLocaleString('en-US')} characters). You still have to follow it: load it again with reins_load before you go on with its work.]`;

/**
 * When `tokensOf(msgs)` is over `trigger`, the same messages with the bodies of the OLDEST tool results (over STUB_OVER characters, media dropped) replaced
 * by `clearedText` until the size is at or under trigger * CLEAR_TARGET_SHARE (`seen`: the size the provider reported for the last call, and the estimate of the history it was sent); the newest CLEAR_KEEP_TOKENS of results are never touched. Ids, pairing,
 * calls and every other block stay. With `dropThinking` (the Messages wire, probed against the real API in W29 T: it accepts a tool loop with older thinking
 * missing) the thinking blocks of those same old rounds go too, counted in the same target; the newest rounds keep theirs. Otherwise `msgs` itself. Pure: the caller keeps the result, so later calls share the cleared prefix and stay cached.
 * `start` (see `nextClear`) is the size a clear waits for when it is over `trigger`; how far it cuts is still measured from `trigger`.
 * `items` (tool call id -> what the host knows of it) adds unloading: a load of an unloadable item (see `LoadInfo`) is skipped while a call in the newest STALE_MESSAGES assistant messages
 * concerns the same item, and is cleared with `unloadedText` when it is stale. When that walk cut at least one block (the cache breaks on this call anyway) every other stale load over
 * STUB_OVER characters is unloaded too, at any age. A walk that cut nothing returns `msgs` itself.
 */
export function clearOldResults(msgs: Msg[], trigger: number, seen?: { real: number; est: number }, dropThinking = false, items?: ReadonlyMap<string, LoadInfo>, start = trigger): Msg[] {
  const est = tokensOf(msgs);
  // The provider's own count is the truth when known: what the last call reported plus the estimate of what came after it. Never under the plain estimate.
  const real = seen && seen.real > 0 ? Math.max(est, seen.real + Math.max(0, est - seen.est)) : est;
  if (trigger <= 0 || real <= Math.max(trigger, start)) return msgs;
  // Real tokens per estimated token at the last call (code runs near 3 characters per token): the cut is measured in the same unit as the trigger.
  const ratio = seen && seen.real > 0 && seen.est > 0 ? Math.max(1, seen.real / seen.est) : 1;
  let need = (real - Math.floor(trigger * CLEAR_TARGET_SHARE)) / ratio;
  // ponytail: the system prompt and tools count toward `seen.real` but are never cut; on a window where they alone pass ~40% the clear still refires.
  let keep = Math.min(CLEAR_KEEP_TOKENS, Math.floor(trigger * CLEAR_KEEP_SHARE)) * CHARS_PER_TOKEN;
  const out = [...msgs];
  const sized = (b: Block) => (b.type === 'tool_result' || b.type === 'tool_call' ? blockChars(b) : 0);
  // The newest results and call inputs are walked first to find where the protected stretch ends: messages at or after mi stay.
  let mi = msgs.length;
  for (; mi > 0 && keep > 0; mi--) keep -= msgs[mi - 1]!.blocks.reduce((n, b) => n + sized(b), 0);
  const bigArg = (b: Block) => b.type === 'tool_call' && isObj(b.args) && Object.values(b.args).some((v) => typeof v === 'string' && v.length > STUB_OVER);
  // The items the newest assistant messages call or load: a load of one of them is in use.
  const used = new Set<string>();
  for (let i = msgs.length - 1, n = 0; i >= 0 && n < STALE_MESSAGES; i--) {
    if (msgs[i]!.role !== 'assistant') continue;
    n++;
    for (const b of msgs[i]!.blocks) if (b.type === 'tool_call') used.add(items?.get(b.id)?.id ?? '');
  }
  /** The item id of a result that is the load of an unloadable item. */
  const loadOf = (b: Block): string | undefined => {
    const x = b.type === 'tool_result' ? items?.get(b.id) : undefined;
    return x?.load && x.unloadable ? x.id : undefined;
  };
  const stale = (b: Block): string | undefined => {
    const id = loadOf(b);
    return id !== undefined && !used.has(id) ? id : undefined;
  };
  // A skill or a playbook that was loaded is rules to follow, not data that was read once: the newest copy of each stays (W67), up to CLEAR_RULES_SHARE of the trigger.
  const rules = new Set<string>();
  const argsOf = new Map(msgs.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool_call' ? [[b.id, JSON.stringify(b.args)] as const] : []))));
  const copies = new Set<string>();
  const tooLong = new Map<string, string>();
  let room = Math.floor(trigger * CLEAR_RULES_SHARE) * CHARS_PER_TOKEN;
  for (let i = msgs.length - 1; i >= 0; i--) for (const b of msgs[i]!.blocks) {
    const x = b.type === 'tool_result' ? items?.get(b.id) : undefined;
    if (b.type !== 'tool_result' || !x?.load || x.unloadable) continue;
    const key = argsOf.get(b.id) ?? x.id;
    if (copies.has(key)) continue;
    copies.add(key);
    if (b.content.length > room) { tooLong.set(b.id, x.id); continue; }
    rules.add(b.id);
    room -= b.content.length;
  }
  let cut = false;
  for (let i = 0; i < mi && need > 0; i++) {
    const m = msgs[i]!;
    // A message of nothing but thinking is kept as it is (an empty message is not valid on every wire).
    const thinks = dropThinking && m.role === 'assistant' && m.blocks.some((b) => b.type === 'thinking') && m.blocks.some((b) => b.type !== 'thinking');
    if (!thinks && !m.blocks.some((b) => bigArg(b) || bigResult(b))) continue;
    out[i] = {
      ...m,
      blocks: m.blocks.flatMap((b): Block[] => {
        if (need <= 0) return [b];
        let next: Block;
        if (thinks && b.type === 'thinking') {
          need -= Math.ceil((b.text.length + (b.signature?.length ?? 0)) / CHARS_PER_TOKEN);
          cut = true;
          return [];
        } else if (b.type === 'tool_result' && b.content.length <= STUB_OVER && b.media?.length) {
          next = { type: 'tool_result', id: b.id, content: `${b.content}\n${MEDIA_CLEARED}`, ...(b.isError ? { isError: true } : {}) };
        } else if (b.type === 'tool_result' && b.content.length > STUB_OVER) {
          if (rules.has(b.id)) return [b];
          const gone = stale(b);
          if (gone === undefined && loadOf(b) !== undefined) return [b]; // a load in use keeps its text
          next = { type: 'tool_result', id: b.id, content: gone !== undefined ? unloadedText(gone, b.content.length) : tooLong.has(b.id) ? lostRulesText(tooLong.get(b.id)!, b.content.length) : clearedText(b.content.length), ...(b.isError ? { isError: true } : {}) };
        } else if (b.type === 'tool_call' && bigArg(b)) next = { ...b, args: Object.fromEntries(Object.entries(b.args as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' && v.length > STUB_OVER ? clearedArg(v) : v])) };
        else return [b];
        need -= Math.ceil((blockChars(b) - blockChars(next)) / CHARS_PER_TOKEN);
        cut = true;
        return [next];
      }),
    };
  }
  if (!cut) return msgs;
  // The cache breaks on this call anyway: every other stale load goes too, whatever its age.
  if (!items) return out;
  const goes = (b: Block): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result' && b.content.length > STUB_OVER && stale(b) !== undefined;
  return out.map((m) => (!m.blocks.some(goes) ? m : {
    ...m,
    blocks: m.blocks.map((b): Block => (goes(b) ? { type: 'tool_result', id: b.id, content: unloadedText(stale(b)!, b.content.length), ...(b.isError ? { isError: true } : {}) } : b)),
  }));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What replaces a long string in an old tool call's input: the size and the first line, so the agent still sees what the call was. Thinking blocks are never touched. */
export const clearedArg = (s: string): string => `[cleared by Reins, was ${s.length.toLocaleString('en-US')} characters; first line: ${s.split('\n', 1)[0]!.slice(0, 80)}]`;

/** What the model that summarises is told. Plain words; it is data, not code. */
export const SUMMARY_SYSTEM =
  'You write the summary of an earlier part of a conversation between a user and a coding agent. The summary replaces that part, and the agent '
  + 'will carry on from it, so it must be enough to continue the work without the original. Write plain notes, no greeting and no questions. '
  + 'Cover: what the user asked for; every rule, correction and wish of the user that still holds, in the user\'s own words; the id of each skill or playbook '
  + 'the work follows, and that it must be loaded again with reins_load before the work goes on; what was done; the files that were read, changed or made; the decisions taken and why; and what is left to do. '
  + 'Keep exact names, paths, commands and error messages that matter. Do not call any tool. Do not carry on the work yourself.';

/** The head as the text of one user message: each message labelled, tool calls and results as plain text. No tool blocks, so it is valid on any wire. */
export function transcript(head: Msg[]): string {
  const lines: string[] = [];
  for (const m of head) {
    const flat = flattenRounds([m])[0];
    if (!flat) continue;
    const who = m.blocks.some((b) => b.type === 'tool_result') ? 'Tool results' : m.role === 'user' ? 'User' : 'Assistant';
    lines.push(`${who}: ${flat.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n')}`);
  }
  return `${lines.join('\n\n')}\n\nWrite the summary of the conversation above.`;
}

/** The start of the summary message the next request carries. */
export const SUMMARY_PREFIX = 'Summary of the earlier conversation: ';

/**
 * The history after a compaction: the tail with the summary as the first text of its first message. The tail starts at a user message, so
 * the summary joins it and no two user messages follow each other; a tail that does not (never made by `chooseCut`) gets a user message of its own.
 */
export function withSummary(summary: string, tail: Msg[]): Msg[] {
  const note: Block = { type: 'text', text: SUMMARY_PREFIX + summary };
  const [first, ...rest] = tail;
  if (first?.role === 'user') return [{ ...first, blocks: [note, ...first.blocks] }, ...rest];
  return [{ role: 'user', blocks: [note] }, ...tail];
}
