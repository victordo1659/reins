// The loader's one table: every kind of thing the agent can find, load and call (`reins_find`, `reins_load`, `reins_call`) and the
// suggestions on each message are rows of `SOURCES`. The rows read only what `FindCtx` hands them, so this file imports no session code.
import type { AgentToolSpec } from '@reins/core';
import { playbookLookup, type Playbook } from './agent-tools.js';
import type { Offered, Seen } from './mcp/pool.js';
import type { Skill } from './skills.js';

export interface Item {
  id: string;
  kind: string;
  name: string;
  /** One line of what it is, as find and the hint show it. */
  line: string;
  /** The searched text: name, description and server words. */
  words: string;
  /** Words that bring the item up when they stand in a message (SKILL.md or mod manifest data). */
  triggers?: string[];
  /** The server of an MCP tool: its own exact name, and the server a load waits for. */
  server?: string;
}

export interface FindCtx {
  /** The skills the agent may use. */
  skills(): Skill[];
  readSkill(name: string, file?: string): Promise<string>;
  playbooks(): Playbook[];
  /** What the chat has left for a playbook's budget and whether a test command exists; none means no cap and a check is there. */
  check?: { chatLeft?: number; hasCheck: boolean };
  blocks(): Array<{ id: string; label: string; description: string }>;
  /** The loadable Reins tools this chat may use. */
  specs(): AgentToolSpec[];
  mcp: { tools(): Seen; one(serverId: string, signal: AbortSignal): Promise<Seen> };
  /** The ids loaded in this chat. */
  loaded: Set<string>;
  signal: AbortSignal;
  /** A short line for the chat (the wait note). */
  note?(text: string): void;
}

/** A refusal a row's `load` gives: its words go to the agent and the item is not marked loaded. */
export class Refuse extends Error {}

export interface Source {
  kind: string;
  /** `[one, many]`, for the counts line. */
  label: [string, string];
  list(ctx: FindCtx): Item[];
  load(ctx: FindCtx, item: Item, file?: string): Promise<string>;
  /** The real tool call a loaded item stands for. None: it is read, not called. */
  call?(item: Item, input: Record<string, unknown>): { name: string; input: Record<string, unknown> };
  /** An item this row can load that `list` does not show (a server that is still starting), from its id. */
  pending?(ctx: FindCtx, id: string): Item | undefined;
  /** Words about this row's own state (servers starting or failed), shown under a find. */
  notes?(ctx: FindCtx): string[];
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const first = (s: string) => collapse(s).split(/(?<=\.)\s/)[0]!;
const money = (n: number) => `$${+n.toFixed(2)}`;
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const waiting = (server: string) => `Waiting for MCP server ${server} to start.`;
const callWords = (id: string, input: string) => `Call it with reins_call { id: "${id}", input: ${input} }.`;

const DEFS: Array<Omit<Source, 'list'> & { list(ctx: FindCtx): Array<Omit<Item, 'id' | 'kind'>> }> = [
  {
    kind: 'skill', label: ['skill', 'skills'],
    list: (ctx) => ctx.skills().filter((s) => !s.userOnly).map((s) => ({ name: s.name, line: s.description, words: `${s.name} ${s.description}`, ...(s.triggers && { triggers: s.triggers }) })),
    load: (ctx, item, file) => ctx.readSkill(item.name, file),
  },
  {
    kind: 'playbook', label: ['playbook', 'playbooks'],
    list: (ctx) => ctx.playbooks().filter((p) => !p.broken).map((p) => ({ name: p.id, line: p.purpose ?? p.label ?? p.id, words: `${p.id} ${p.label ?? ''} ${p.purpose ?? ''}`, ...(p.triggers && { triggers: p.triggers }) })),
    async load(ctx, item) {
      const looked = playbookLookup(item.name, { templates: [], workflows: ctx.playbooks(), chatLeft: ctx.check?.chatLeft, hasCheck: ctx.check?.hasCheck ?? true });
      if ('refused' in looked) throw new Refuse(looked.refused);
      const p = looked.entry;
      return [
        `${p.id}: ${(p.purpose ?? p.label ?? p.id).replace(/\.$/, '')}. Needs: ${p.needs === 'check' ? 'a test command' : 'nothing'}. Budget: ${p.usd === undefined ? 'none' : money(p.usd)}.`,
        ...(p.steps ? ['', `Steps of ${p.id} (follow them in this chat, or run it as a run):`, p.steps] : []),
        '', `Run it with reins_call { id: "${item.id}", input: {} }.`,
      ].join('\n');
    },
    call: (item, input) => ({ name: 'reins_run_playbook', input: { ...input, name: item.name } }),
  },
  {
    kind: 'mcp', label: ['MCP server', 'MCP servers'],
    list: (ctx) => ctx.mcp.tools().tools.map((o) => ({ name: o.name, line: first(o.description), words: `${o.name} ${o.description} ${o.server}`, server: o.server, ...(o.triggers && { triggers: o.triggers }) })),
    pending(_ctx, id) {
      const m = /^(?:mcp:)?(mcp__(.+?)__.+)$/.exec(id);
      return m ? { id: `mcp:${m[1]}`, kind: 'mcp', name: m[1]!, line: '', words: '', server: m[2]! } : undefined;
    },
    async load(ctx, item) {
      let seen = ctx.mcp.tools();
      let t: Offered | undefined = seen.tools.find((o) => o.name === item.name);
      if (!t) {
        ctx.note?.(waiting(item.server!));
        seen = await ctx.mcp.one(item.server!, ctx.signal);
        t = seen.tools.find((o) => o.name === item.name);
      }
      if (!t) throw new Refuse(seen.notes.join(' ') || (seen.starting.length ? `MCP server ${item.server} is still starting. Try again in a moment.` : `MCP server ${item.server} has no tool ${item.name}.`));
      return `${t.description}\n\nInput schema:\n${JSON.stringify(t.inputSchema)}\n\n${callWords(item.id, '{...}')}`;
    },
    call: (item, input) => ({ name: item.name, input }),
    notes(ctx) {
      const { notes, starting } = ctx.mcp.tools();
      return [...(starting.length ? [`Not searched yet, still starting: ${starting.join(', ')}.`] : []), ...new Set(notes)];
    },
  },
  {
    kind: 'tool', label: ['Reins tool', 'Reins tools'],
    list: (ctx) => ctx.specs().map((s) => ({ name: s.name, line: first(s.description), words: `${s.name} ${s.description}` })),
    async load(ctx, item) {
      const s = ctx.specs().find((x) => x.name === item.name)!;
      return `${s.description}\n\nInput schema:\n${JSON.stringify(s.schema)}\n\n${callWords(item.id, '{...}')}`;
    },
    call: (item, input) => ({ name: item.name, input }),
  },
  {
    kind: 'block', label: ['block', 'blocks'],
    list: (ctx) => ctx.blocks().map((b) => ({ name: b.id, line: first(b.description) || b.label, words: `${b.id} ${b.label} ${b.description}` })),
    async load(ctx, item) {
      const b = ctx.blocks().find((x) => x.id === item.name)!;
      return `${b.label}: ${collapse(b.description)}`;
    },
  },
];

/** The table: each row's items get their kind and their id (`<kind>:<name>`) here, so a row writes neither. */
export const SOURCES: Source[] = DEFS.map((d) => ({ ...d, list: (ctx) => d.list(ctx).map((r) => ({ ...r, id: `${d.kind}:${r.name}`, kind: d.kind })) }));

const rowOf =(item: Item): Source => SOURCES.find((r) => r.kind === item.kind)!;

/** Every item of every row, in table order. */
export const items = (ctx: FindCtx): Item[] => SOURCES.flatMap((r) => r.list(ctx));

const LINE_MAX = 100;
const FIND_MAX = 8;
const SUGGEST_MAX = 5;

/** `<id>: <one line>`: the one formatter of find and of the hint. */
const lineOf = (i: Item): string => {
  const line = collapse(i.line);
  return `${i.id}: ${line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 3)}...` : line}`;
};

// BM25 (k1 1.2, b 0.75), built on each call over the items' words. ponytail: no index kept; keep it for the life of the chat if a find takes over 50 ms.
// ponytail: a short English list; add other languages' function words if users write in them and see noise.
const STOP = new Set('what does have this that with from your into about there their they them then than when where which while will would could should also just only some more most very much many such these those been being were here want need please make like tell know help thanks look good does didn doesn isn aren wasn line work thing things'.split(' '));
const K1 = 1.2;
const B = 0.75;
interface Hit { item: Item; score: number; named: boolean; trigger: boolean; strong: boolean }

/** True when `needle`'s words stand in `hay` in the same order, side by side. */
const stands = (hay: string[], needle: string[]) => needle.length > 0 && hay.some((_, i) => needle.every((w, j) => hay[i + j] === w));

/** Scores every item against `text`. `whole`: the exact-name rule is the whole text (find); else the text holds the name (a message). `triggers`: read each item's trigger words. */
function scan(list: Item[], text: string, whole: boolean, triggers: boolean): Hit[] {
  const msg = wordsOf(text);
  const q = [...new Set(msg)];
  const docs = list.map((i) => wordsOf(i.words));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = list.length;
  const avg = docs.reduce((s, d) => s + d.length, 0) / (n || 1) || 1;
  const whole1 = text.toLowerCase().trim();
  // A word counts toward the floor only when it says something: not a common function word, and in at most 1 item of 10 (or 2 items, for a small catalog).
  // Measured on the owner's home (336 skills, ~250 MCP tools): "what does" in a plain question brought up five long MCP tool texts under the old half-of-items bar.
  const rare = new Set(q.filter((w) => w.length >= 4 && !STOP.has(w) && ((df.get(w) ?? n) * 10 < n || (df.get(w) ?? n) <= 2)));
  return list.map((item, i) => {
    const tf = new Map<string, number>();
    for (const w of docs[i]!) tf.set(w, (tf.get(w) ?? 0) + 1);
    let score = 0;
    for (const w of q) {
      const f = tf.get(w);
      if (!f) continue;
      const d = df.get(w)!;
      score += Math.log(1 + (n - d + 0.5) / (d + 0.5)) * (f * (K1 + 1)) / (f + K1 * (1 - B + B * docs[i]!.length / avg));
    }
    const names = [item.id, item.name, ...(item.server ? [item.server] : [])];
    // The floor reads the name and the one line only: a long MCP tool text holds common words by sheer size (dogfood: a 2k-word video tool matched "reply single word").
    const short = new Set(wordsOf(`${item.name} ${item.line}`));
    return {
      item, score,
      named: names.some((x) => (whole ? x.toLowerCase() === whole1 : stands(msg, wordsOf(x)))),
      trigger: triggers && (item.triggers ?? []).some((t) => stands(msg, wordsOf(t))),
      strong: [...rare].filter((w) => short.has(w)).length >= 2,
    };
  });
}

/** Triggers first, then exact names (both in table order), then the rest by score; the sort is stable. */
const tier = (h: Hit) => (h.trigger ? 0 : h.named ? 1 : 2);
const byRank = (a: Hit, b: Hit) => tier(a) - tier(b) || (tier(a) === 2 ? b.score - a.score : 0);

/** The items `reins_find` shows for `query` (at most `limit`), as lines; `kind` narrows to one row. Never waits, never asks. */
export function find(ctx: FindCtx, query: string, kind?: string, limit = FIND_MAX): string {
  const rows = SOURCES.filter((r) => kind === undefined || r.kind === kind);
  const pool = rows.flatMap((r) => r.list(ctx));
  const state = rows.flatMap((r) => r.notes?.(ctx) ?? []);
  const lines = (list: Item[]) => list.map((i) => `${lineOf(i)}${ctx.loaded.has(i.id) ? ' (loaded)' : ''}`);
  let out: string[];
  if (!query.trim()) {
    if (kind === undefined) return 'Give a few words to search for, or a kind to list.';
    out = [...lines(pool.slice(0, limit)), `${pool.length} ${rows[0]?.label[1] ?? 'items'} in all.`];
  } else {
    const hits = scan(pool, query, true, false).filter((h) => h.score > 0).sort(byRank);
    out = hits.length ? lines(hits.slice(0, limit).map((h) => h.item)) : [`No item matches "${query.slice(0, 60)}". Use other words${kind === undefined ? ' or a kind' : ''}.`];
    if (hits.length > limit) out.push(`${hits.length - limit} more match; use more words or a kind.`);
  }
  return [...out, ...state].join('\n');
}

/** Loads an item by its id (or a bare name that only one item has). The text is what the agent reads; `error` means a refusal, and the item is then not marked loaded. */
export async function loadItem(ctx: FindCtx, id: string, file?: string): Promise<{ item?: Item; text: string; error?: true }> {
  const all = items(ctx);
  let hit = all.filter((i) => i.id === id);
  if (!hit.length) hit = all.filter((i) => i.name === id);
  if (hit.length > 1) return { text: `More than one item is named "${id}": ${hit.map((i) => i.id).join(', ')}. Use the full id.`, error: true };
  const item = hit[0] ?? SOURCES.map((r) => r.pending?.(ctx, id)).find((x) => x !== undefined);
  if (!item) return { text: `There is no item "${id}". Find one with reins_find.`, error: true };
  try {
    const text = await rowOf(item).load(ctx, item, file);
    ctx.loaded.add(item.id);
    return { item, text };
  } catch (e) {
    if (e instanceof Refuse) return { item, text: e.message, error: true };
    throw e;
  }
}

/** The real tool call an item stands for; undefined when it has none (a skill, a block). */
export const callOf = (item: Item, input: Record<string, unknown>) => rowOf(item).call?.(item, input);

/**
 * The items that fit a user's message: triggers first, then exact names, then the rest by the score `find` uses. An item passes the floor
 * when a trigger matches, the message holds its exact id, name or server, or its name and one line share 2 telling words with the message
 * (4+ letters, not a function word, in few items; a raw BM25 number means nothing across catalogs of other sizes). At most 5; none when nothing passes. `skip`: ids not to suggest again.
 */
export function suggest(text: string, list: Item[], skip: ReadonlySet<string>): Item[] {
  // A path or a file name in the message names a file of the project, not an installed item (dogfood: "packages/server/src/mcp/pool.ts" matched a video tool's "media pool" and "server").
  // Split on spaces, not one regex over the text: a pasted 60k-character blob made a backtracking regex hang the server.
  const words = text.split(/\s+/).filter((t) => !/[\\/]|\w\.[a-z0-9]{1,5}\W*$/i.test(t)).join(' ');
  return scan(list, words, false, true)
    .filter((h) => (h.trigger || h.named || h.strong) && !skip.has(h.item.id))
    .sort(byRank).slice(0, SUGGEST_MAX).map((h) => h.item);
}

/** The note that goes in front of the user's message. */
export const hintOf = (list: Item[]): string =>
  `[Reins note, not from the user] These installed items may fit this message. Load one with reins_load if it fits; if not, ignore this note.\n${list.map((i) => `- ${lineOf(i)}`).join('\n')}`;

/** The row in the chat. */
export const suggestNote = (list: Item[]): string => `Suggested: ${list.map((i) => i.id).join(', ')}.`;

/** The counts line of the prompt: only rows above 0, in table order. `count` replaces a row's item count (MCP is counted by servers). Empty when nothing is installed. */
export function countsLine(ctx: FindCtx, count: Record<string, number> = {}): string {
  const parts = SOURCES.map((r) => ({ n: count[r.kind] ?? r.list(ctx).length, label: r.label })).filter((c) => c.n > 0).map((c) => `${c.n} ${c.n === 1 ? c.label[0] : c.label[1]}`);
  return parts.length ? `Installed here: ${parts.join(', ')}. None is loaded. Find one with reins_find (a few words, a kind if you know it), load it with reins_load, call a loaded tool with reins_call.` : '';
}
