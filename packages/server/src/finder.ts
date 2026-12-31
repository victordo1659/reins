// The loader's one table: every kind of thing the agent can find, load and call (`reins_find`, `reins_load`, `reins_call`) and the
// suggestions on each message are rows of `SOURCES`. The rows read only what `FindCtx` hands them, so this file imports no session code.
import type { AgentToolSpec } from '@reins/core';
import { filesNote, playbookLookup, type Playbook } from './agent-tools.js';
import { STEPS_DIFFER } from './skill-save.js';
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
  /** A playbook's skills (its `skills:` lines): the hint and the load name them. */
  uses?: string[];
  /** Not in the names block: found, suggested and loaded as any other item. */
  unlisted?: true;
}

export interface FindCtx {
  /** The skills the agent may use. */
  skills(): Skill[];
  readSkill(name: string, file?: string): Promise<string>;
  playbooks(): Playbook[];
  /** What the chat has left for a playbook's budget and whether a test command exists; none means no cap and a check is there. */
  check?: { chatLeft?: number; hasCheck: boolean };
  blocks(): Array<{ id: string; label: string; description: string }>;
  /** How a saved playbook gets blocks other than a plain step: added to a loaded block. */
  blockHelp?: string;
  /** The loadable Reins tools this chat may use. */
  specs(): Array<AgentToolSpec & { triggers?: string[] }>;
  mcp: { tools(): Seeing; one(serverId: string, signal: AbortSignal): Promise<Seen> };
  /** The ids loaded in this chat. */
  loaded: Set<string>;
  signal: AbortSignal;
  /** A short line for the chat (the wait note). */
  note?(text: string): void;
}

/** `Seen` as the pool gives it, plus two optional parts: the ids of the servers still starting (same order as `starting`) and the tools they had on their last run. */
type Seeing = Seen & { startingIds?: string[]; cached?: Offered[] };

/** A refusal a row's `load` gives: its words go to the agent and the item is not marked loaded. */
export class Refuse extends Error {}

export interface Source {
  kind: string;
  /** The word of this row's line in the names block. */
  group: string;
  /** `[one, many]`, for the counts line. */
  label: [string, string];
  list(ctx: FindCtx): Item[];
  load(ctx: FindCtx, item: Item, file?: string): Promise<string>;
  /** The real tool call a loaded item stands for. None: it is read, not called. */
  call?(item: Item, input: Record<string, unknown>): { name: string; input: Record<string, unknown> };
  /** A load of this row's items may be unloaded from the history when no call uses them any more. Not a playbook: it has `call`, but its load holds steps to follow. */
  unload?: true;
  /** An item this row can load that `list` does not show (a server that is still starting), from its id. */
  pending?(ctx: FindCtx, id: string): Item | undefined;
  /** Words about this row's own state (servers starting or failed), shown under a find. */
  notes?(ctx: FindCtx): string[];
  /** Waits for what this row holds back from a find on `query` (a server that is still starting). Bounded, and ended by `ctx.signal`. */
  wait?(ctx: FindCtx, query: string): Promise<void>;
  /** An item as it goes in the chat's start: a fixed tool spec, or the text a load would give. A refusal means it is not available now. */
  pin(ctx: FindCtx, item: Item): Promise<{ spec: AgentToolSpec } | { text: string }>;
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const first = (s: string) => collapse(s).split(/(?<=\.)\s/)[0]!;
const money = (n: number) => `$${+n.toFixed(2)}`;
/** A letter of a script that puts no space between words (Chinese, Japanese, Thai, Lao, Khmer, Burmese): a run of these is cut into words by `Intl.Segmenter`. */
const NO_SPACE = '[\\p{scx=Hani}\\p{scx=Hira}\\p{scx=Kana}\\p{scx=Thai}\\p{scx=Laoo}\\p{scx=Khmr}\\p{scx=Mymr}]';
const RUNS = new RegExp(`${NO_SPACE}+|(?:(?!${NO_SPACE})[\\p{L}\\p{N}])+`, 'gu');
const RUN_ON = new RegExp(`^${NO_SPACE}`, 'u');
const cutter = new Intl.Segmenter(undefined, { granularity: 'word' });
/** The words of a text, in lower case. Marks on Latin letters are dropped, so "triển khai" and "trien khai" are the same words. */
const wordsOf = (s: string): string[] => {
  const low = s.toLowerCase();
  if (!/[\u0080-\uffff]/.test(low)) return low.match(/[a-z0-9]+/g) ?? [];
  const bare = low.normalize('NFD').replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1').normalize('NFC').replaceAll('đ', 'd');
  return (bare.match(RUNS) ?? []).flatMap((w) => (RUN_ON.test(w) ? [...cutter.segment(w)].filter((x) => x.isWordLike).map((x) => x.segment) : [w]));
};
const waiting = (server: string) => `Waiting for MCP server ${server} to start.`;
const callWords = (id: string, input: string) => `Call it with reins_call { id: "${id}", input: ${input} }.`;

/** A playbook's skill names, each marked when it is not among the installed ones (`have`). */
const usesOf = (uses: string[], have: ReadonlySet<string> | undefined) => uses.map((n) => (have && !have.has(n) ? `${n} (not installed here)` : n)).join(', ');

const gone = (item: Item) => new Refuse(`Pinned ${item.id} is not available now; find it with reins_find.`);

const FIND_WAIT_MS = 15_000;
/** Settles when `p` does, or at the cap, or at a Stop. ponytail: one cap; a one-word label like "Git" costs at most this. */
const capped = (p: Promise<unknown>, signal: AbortSignal) => new Promise<void>((done) => {
  const end = () => { clearTimeout(t); signal.removeEventListener('abort', end); done(); };
  const t = setTimeout(end, FIND_WAIT_MS);
  if (signal.aborted) return end();
  signal.addEventListener('abort', end);
  p.then(end, end);
});

const DEFS: Array<Omit<Source, 'list' | 'pin'> & { pin?: Source['pin']; list(ctx: FindCtx): Array<Omit<Item, 'id' | 'kind'>> }> = [
  {
    kind: 'skill', group: 'Skills', label: ['skill', 'skills'],
    // A skill folder with a good playbook.reins.md is the one `playbook:` item (below); with a broken file, or a name a workflow or template holds, it stays a skill.
    list: (ctx) => {
      const asPlaybook = new Set(ctx.playbooks().filter((p) => p.skill && !p.broken).map((p) => p.id));
      return ctx.skills().filter((s) => !s.userOnly && !(s.playbook && asPlaybook.has(s.name))).map((s) => ({ name: s.name, line: s.description, words: `${s.name} ${s.description}`, ...(s.triggers && { triggers: s.triggers }), ...(s.unlisted && { unlisted: s.unlisted }) }));
    },
    load: async (ctx, item, file) => {
      const text = await ctx.readSkill(item.name, file);
      // A home skill is the one reins_skill may fix; a project skill is edited with the file tools.
      return file === undefined && ctx.skills().find((s) => s.name === item.name)?.source === 'home' ? `${text}\n\nIf this skill turns out wrong or misses a step, fix it with reins_skill (action patch).` : text;
    },
  },
  {
    kind: 'playbook', group: 'Playbooks', label: ['playbook', 'playbooks'],
    list: (ctx) => ctx.playbooks().filter((p) => !p.broken).map((p) => ({ name: p.id, line: p.purpose ?? p.label ?? p.id, words: `${p.id} ${p.label ?? ''} ${p.purpose ?? ''}`, ...(p.triggers && { triggers: p.triggers }), ...(p.skills?.length ? { uses: p.skills } : {}) })),
    async load(ctx, item) {
      const looked = playbookLookup(item.name, { templates: [], workflows: ctx.playbooks(), chatLeft: ctx.check?.chatLeft, hasCheck: ctx.check?.hasCheck ?? true });
      if ('refused' in looked) throw new Refuse(looked.refused);
      const p = looked.entry;
      // A skill folder's know-how is its SKILL.md body (bounded as a skill is), without the file list: those paths are in the folder the shell refuses, and the temp copies come below.
      let know = p.skill ? await ctx.readSkill(p.id) : undefined;
      if (know !== undefined && know.includes('\n\nFiles in ')) know = know.slice(0, know.lastIndexOf('\n\nFiles in '));
      const have = new Set(ctx.skills().map((s) => s.name));
      const steps = know === undefined ? p.steps : undefined;
      return [
        `${p.id}: ${(p.purpose ?? p.label ?? p.id).replace(/\.$/, '')}. Needs: ${p.needs === 'check' ? 'a test command' : 'nothing'}. Budget: ${p.usd === undefined ? 'none' : money(p.usd)}.`,
        ...(p.skills?.length ? [`Skills its steps use: ${usesOf(p.skills, have)}. Load each with reins_load before its step.`] : []),
        ...(know !== undefined ? ['', `Know-how of ${p.id}${p.gated ? '' : ' (follow it in this chat)'}:`, know] : steps ? ['', `Steps of ${p.id}${p.gated ? '' : ' (follow them in this chat)'}:`, steps] : []),
        ...(p.files?.length ? [filesNote(p.files).trimStart()] : []),
        // With nothing to follow here, running it is the only way to do it.
        ...(p.differs ? ['', STEPS_DIFFER] : []),
        '', p.gated ? `Do this job as a run, not in this chat: reins_call { id: "${item.id}", input: {} }. A run keeps track of the step, sends each step with its rules, and stops for the user's OK. In the chat nothing enforces that.` : `${know !== undefined || steps ? 'Only when the user asks for a watched run:' : 'Run it with'} reins_call { id: "${item.id}", input: {} }.`,
      ].join('\n');
    },
    call: (item, input) => ({ name: 'reins_run_playbook', input: { ...input, name: item.name } }),
  },
  {
    kind: 'mcp', group: 'MCP tools', label: ['MCP server', 'MCP servers'],
    list: (ctx) => { const seen = ctx.mcp.tools(); return [...seen.tools, ...(seen.cached ?? [])].map((o) => ({ name: o.name, line: first(o.description), words: `${o.name} ${o.description} ${o.server}`, server: o.server, ...(o.triggers && { triggers: o.triggers }) })); },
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
    unload: true,
    async pin(ctx, item) {
      const has = (s: Seeing) => [...s.tools, ...(s.cached ?? [])].find((o) => o.name === item.name);
      let seen = ctx.mcp.tools();
      // A pinned tool of a server still starting with no tool list on disk yet (its first run): the chat waits for that server, bounded as a find is.
      if (!has(seen) && item.server && seen.startingIds?.includes(item.server)) {
        await capped(ctx.mcp.one(item.server, ctx.signal).catch(() => undefined), ctx.signal);
        seen = ctx.mcp.tools();
      }
      const t = has(seen);
      if (!t) throw gone(item);
      return { spec: { name: t.name, description: t.description, schema: t.inputSchema } };
    },
    notes(ctx) {
      const { notes, starting, startingIds, cached } = ctx.mcp.tools();
      const has = new Set((cached ?? []).map((o) => o.server));
      const warm = starting.filter((_, i) => has.has(startingIds?.[i] ?? ''));
      const cold = starting.filter((l) => !warm.includes(l));
      return [
        ...(cold.length ? [`Not searched yet, still starting: ${cold.join(', ')}.`] : []),
        ...(warm.length ? [`Starting (tools from its last run are listed; a load waits for it): ${warm.join(', ')}.`] : []),
        ...new Set(notes),
      ];
    },
    async wait(ctx, query) {
      const seen = ctx.mcp.tools();
      const q = wordsOf(query);
      const has = new Set((seen.cached ?? []).map((o) => o.server));
      const ids = (seen.startingIds ?? []).filter((id, i) => !has.has(id) && (stands(q, wordsOf(id)) || stands(q, wordsOf(seen.starting[i] ?? ''))));
      if (!ids.length) return;
      ctx.note?.(waiting(ids.join(', ')));
      await capped(Promise.all(ids.map((id) => ctx.mcp.one(id, ctx.signal).catch(() => undefined))), ctx.signal);
    },
  },
  {
    kind: 'tool', group: 'Reins tools', label: ['Reins tool', 'Reins tools'],
    list: (ctx) => ctx.specs().map((s) => ({ name: s.name, line: first(s.description), words: `${s.name} ${s.description}`, ...(s.triggers && { triggers: s.triggers }) })),
    async load(ctx, item) {
      const s = ctx.specs().find((x) => x.name === item.name)!;
      return `${s.description}\n\nInput schema:\n${JSON.stringify(s.schema)}\n\n${callWords(item.id, '{...}')}`;
    },
    call: (item, input) => ({ name: item.name, input }),
    unload: true,
    async pin(ctx, item) {
      const s = ctx.specs().find((x) => x.name === item.name);
      if (!s) throw gone(item);
      const { triggers: _words, ...spec } = s; // the words are for the finder; the model's tool list does not carry them
      return { spec };
    },
  },
  {
    kind: 'block', group: 'Blocks', label: ['block', 'blocks'],
    list: (ctx) => ctx.blocks().map((b) => ({ name: b.id, line: first(b.description) || b.label, words: `${b.id} ${b.label} ${b.description}` })),
    async load(ctx, item) {
      const b = ctx.blocks().find((x) => x.id === item.name)!;
      return `${b.label}: ${collapse(b.description)}${ctx.blockHelp ? `\n\n${ctx.blockHelp}` : ''}`;
    },
  },
];

/** The table: each row's items get their kind and their id (`<kind>:<name>`) here, so a row writes neither. Of two with one id the first stays (a project's playbook before the home one of that name), as in the / popup. */
export const SOURCES: Source[] = DEFS.map((d) => ({
  ...d, pin: d.pin ?? (async (ctx, item) => ({ text: await d.load(ctx, item) })),
  list: (ctx) => { const had = new Set<string>(); return d.list(ctx).filter((r) => !had.has(r.name) && had.add(r.name)).map((r) => ({ ...r, id: `${d.kind}:${r.name}`, kind: d.kind })); },
}));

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
const KIND_WORDS = new Set('skill skills playbook playbooks tool tools mod mods'.split(' '));
const K1 = 1.2;
const B = 0.75;
interface Hit { item: Item; score: number; named: boolean; trigger: boolean; strong: boolean }

/**
 * A light English stem: a final `ies` to `y`, `ing`, `ed`, or `s` (not `ss`) goes, then a doubled last consonant of the first two folds.
 * Only words of 5+ letters, and only when 3+ letters stay ("this", "is", "does" are left whole). ponytail: English suffixes only; a real stemmer if users write in other languages.
 */
const stem = (w: string): string => {
  if (w.length < 5) return w;
  const cut = w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('ing') ? w.slice(0, -3) : w.endsWith('ed') ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
  if (cut === w || cut.length < 3) return w;
  return !w.endsWith('s') && /([^aeiou\d])\1$/.test(cut) ? cut.slice(0, -1) : cut;
};
const terms = (s: string) => wordsOf(s).map(stem);

/** True when `needle`'s words stand in `hay` in the same order, side by side. */
const stands = (hay: string[], needle: string[]) => needle.length > 0 && hay.some((_, i) => needle.every((w, j) => hay[i + j] === w));

/** Scores every item against `text`. `whole`: the exact-name rule is the whole text (find); else the text holds the name (a message). `triggers`: read each item's trigger words. */
function scan(list: Item[], text: string, whole: boolean, triggers: boolean): Hit[] {
  const msg = wordsOf(text);
  const all = [...new Set(msg.map(stem))];
  // In a message a function word (raw or stemmed) or a word under 3 letters adds no score; in a find every word does.
  const q = whole ? all : [...new Set(msg.filter((w) => !STOP.has(w) && !STOP.has(stem(w)) && w.length >= 3).map(stem))];
  const docs = list.map((i) => terms(i.words));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = list.length;
  const avg = docs.reduce((s, d) => s + d.length, 0) / (n || 1) || 1;
  const whole1 = text.toLowerCase().trim();
  // A word counts toward the floor only when it says something: not a common function word, and in at most 1 item of 10 (or 2 items, for a small catalog).
  // Measured on the owner's home (336 skills, ~250 MCP tools): "what does" in a plain question brought up five long MCP tool texts under the old half-of-items bar.
  const rare = new Set(all.filter((w) => w.length >= 4 && !STOP.has(w) && ((df.get(w) ?? n) * 10 < n || (df.get(w) ?? n) <= 2)));
  // A long message shares 2 words with some item by chance (a task text of 60 words met a template's "project" and "test"): one more word for every 20 distinct words in the message.
  const need = 2 + Math.floor(all.length / 20);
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
    const short = new Set(terms(`${item.name} ${item.line}`));
    return {
      item, score,
      // A block's name is a playbook word (if, run, ask): in a message it is plain English, not a pick (bench: "you can run" suggested block:if and block:run).
      // A bare kind word ("skills", "playbook") is how a message talks about items, not the name of one (owner: "which of my skills or playbooks" named skill:skill).
      named: whole ? names.some((x) => x.toLowerCase() === whole1) : item.kind !== 'block' && names.some((x) => { const w = wordsOf(x); return w.some((y) => !KIND_WORDS.has(y)) && stands(msg, w); }),
      trigger: triggers && (item.triggers ?? []).some((t) => stands(msg, wordsOf(t))),
      strong: [...rare].filter((w) => short.has(w)).length >= need,
    };
  });
}

/** Triggers first, then exact names (both in table order), then the rest by score; the sort is stable. */
const tier = (h: Hit) => (h.trigger ? 0 : h.named ? 1 : 2);
const byRank = (a: Hit, b: Hit) => tier(a) - tier(b) || (tier(a) === 2 ? b.score - a.score : 0);

/** The items `reins_find` shows for `query` (at most `limit`), as lines; `kind` narrows to one row. Waits only for a server its words name (a row's `wait`); never asks. */
export async function find(ctx: FindCtx, query: string, kind?: string, limit = FIND_MAX): Promise<string> {
  const rows = SOURCES.filter((r) => kind === undefined || r.kind === kind);
  if (query.trim()) await Promise.all(rows.map((r) => r.wait?.(ctx, query)));
  const pool = rows.flatMap((r) => r.list(ctx));
  const state = rows.flatMap((r) => r.notes?.(ctx) ?? []);
  const lines = (list: Item[]) => list.map((i) => `${lineOf(i)}${ctx.loaded.has(i.id) ? ' (loaded)' : ''}`);
  let out: string[];
  if (!query.trim()) {
    if (kind === undefined) return 'Give a few words to search for, or a kind to list.';
    out = [...lines(pool.slice(0, limit)), `${pool.length} ${rows[0]?.label[1] ?? 'items'} in all.`];
  } else {
    const hits = scan(pool, query, true, false).filter((h) => h.score > 0).sort(byRank);
    // A kind with no match (bench: GPT looked only for a playbook, never saw the MCP tool that fits, and did the job by hand): the other kinds are searched too.
    // No wait here: a kind that is not mcp never waits for a server.
    const others = () => scan(SOURCES.filter((r) => !rows.includes(r)).flatMap((r) => r.list(ctx)), query, true, false).filter((h) => h.score > 0).sort(byRank);
    if (!hits.length && kind !== undefined) {
      const rest = scan(SOURCES.flatMap((r) => r.list(ctx)), query, true, false).filter((h) => h.score > 0).sort(byRank);
      if (rest.length) return [`No ${(rows[0]?.label[0] ?? kind).toLowerCase()} matches "${query.slice(0, 60)}". Other items that match:`, ...lines(rest.slice(0, limit).map((h) => h.item))].join('\n');
    }
    out = hits.length ? lines(hits.slice(0, limit).map((h) => h.item)) : [`No item matches "${query.slice(0, 60)}". Use other words${kind === undefined ? ' or a kind' : ''}.`];
    if (hits.length > limit) out.push(`${hits.length - limit} more match; use more words or a kind.`);
    // A kind with hits may still hide a better fit in another row (a playbook search never showed the skill): best 3 of the other rows, ids only.
    if (hits.length && kind !== undefined) {
      const more = others().slice(0, 3);
      if (more.length) out.push(`Other kinds that match: ${more.map((h) => h.item.id).join(', ')}.`);
    }
  }
  return [...out, ...state].join('\n');
}

/**
 * The item an id names: the exact id, a bare name that only one item has, else a row's pending item (a server still starting). Words when there is none or more than one.
 * `all`: a list already taken (the one taken at open), so nothing is listed again.
 */
export function resolve(ctx: FindCtx, id: string, all: Item[] = items(ctx)): { item: Item } | { text: string; error: true } {
  let hit = all.filter((i) => i.id === id);
  if (!hit.length) hit = all.filter((i) => i.name === id);
  if (hit.length > 1) return { text: `More than one item is named "${id}": ${hit.map((i) => i.id).join(', ')}. Use the full id.`, error: true };
  const item = hit[0] ?? SOURCES.map((r) => r.pending?.(ctx, id)).find((x) => x !== undefined);
  return item ? { item } : { text: `There is no item "${id}". Find one with reins_find.`, error: true };
}

/** Loads an item by its id (or a bare name that only one item has). The text is what the agent reads; `error` means a refusal, and the item is then not marked loaded. */
export async function loadItem(ctx: FindCtx, id: string, file?: string): Promise<{ item?: Item; text: string; error?: true }> {
  const r = resolve(ctx, id);
  if ('error' in r) return r;
  const { item } = r;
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

/** True when a load of this item may be unloaded once no call uses it (an MCP or Reins tool: called, not read). */
export const unloadable = (item: Item): boolean => rowOf(item).unload === true;

/** An item as it goes in the chat's start (a pin): a tool spec, or text. Throws `Refuse` when it is not available now. */
export const pinOf = (ctx: FindCtx, item: Item) => rowOf(item).pin(ctx, item);

/** Found with reins_find, never offered by a message's words: a parallel-sounding message fits reins_helpers (always in the tool list), and this one ends the turn and needs a clean tree. */
const NEVER_SUGGESTED = 'tool:reins_parallel';

/**
 * A path or a file name in the message names a file of the project, not an installed item (dogfood: "packages/server/src/mcp/pool.ts" matched a video tool's "media pool" and "server").
 * Split on spaces, not one regex over the text: a pasted 60k-character blob made a backtracking regex hang the server.
 */
const plain = (text: string) => text.split(/\s+/).filter((t) => !/[\\/]|\w\.[a-z0-9]{1,5}\W*$/i.test(t)).join(' ');

const FIT_MAX = 6;

/**
 * The items that fit one message, best first (at most 6): the same scan and floor as `suggest`. Any score above 0 was too loose: one shared word let noise in
 * (owner: "Copy chat id" brought copywriting, "send" localsend-send). Empty beats noise. `skip`: ids not to show (loaded, attached).
 */
export function fits(text: string, list: Item[], skip: ReadonlySet<string>): Item[] {
  return scan(list, plain(text), false, true)
    .filter((h) => (h.trigger || h.named || h.strong) && !skip.has(h.item.id) && h.item.id !== NEVER_SUGGESTED)
    .sort(byRank).slice(0, FIT_MAX).map((h) => h.item);
}

/**
 * The items that fit a user's message: triggers first, then exact names, then the rest by the score `find` uses. An item passes the floor
 * when a trigger matches, the message holds its exact id, name or server, or its name and one line share 2 telling words with the message (one more for every 20 distinct words in the message)
 * (4+ letters, not a function word, in few items; a raw BM25 number means nothing across catalogs of other sizes). At most 5; none when nothing passes. `skip`: ids not to suggest again.
 */
export function suggest(text: string, list: Item[], skip: ReadonlySet<string>): Item[] {
  return scan(list, plain(text), false, true)
    .filter((h) => (h.trigger || h.named || h.strong) && !skip.has(h.item.id) && h.item.id !== NEVER_SUGGESTED)
    .sort(byRank).slice(0, SUGGEST_MAX).map((h) => h.item);
}

/**
 * The note that goes in front of the user's message. A playbook line ends with the skills it uses (after the 100 character cut);
 * with `installed` (the skill names) one that is not there says so.
 */
export const hintOf = (list: Item[], installed?: ReadonlySet<string>): string =>
  `[Reins note, not from the user] The installed items that best fit this message, best first. If one fits even in part, load it with reins_load and use it.\n${list.map((i) => `- ${lineOf(i)}${i.uses?.length ? ` Uses skills: ${usesOf(i.uses, installed)}.` : ''}`).join('\n')}`;

/** The names block of the system prompt: the rule, then every name by row (table order, sorted), none cut but the `unlisted`. Empty when there is no item. */
export function namesBlock(list: Item[]): string {
  const rows = SOURCES.flatMap((r) => {
    const mine = list.filter((i) => i.kind === r.kind && !i.unlisted).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (!mine.length) return [];
    // A server's items (named `mcp__<server>__<tool>`) are listed by server, the prefix written once.
    const groups = new Map<string, string[]>();
    const plainNames: string[] = [];
    for (const i of mine) {
      const prefix = `mcp__${i.server}__`;
      if (!i.server || !i.name.startsWith(prefix)) { plainNames.push(i.name); continue; }
      groups.set(prefix, [...(groups.get(prefix) ?? []), i.name.slice(prefix.length)]);
    }
    if (!groups.size) return [`${r.group}: ${plainNames.join(', ')}`];
    return [`${r.group} (put the prefix in front of the name):`, ...[...groups].map(([prefix, names]) => `${prefix}: ${names.join(', ')}`), ...(plainNames.length ? [plainNames.join(', ')] : [])];
  });
  if (!rows.length) return '';
  return [
    'Before you reply, scan the installed names below. If a skill, playbook, tool or mod fits the job even in part, load it with reins_load and use it: follow a skill, follow or run a playbook, call a tool with reins_call. Naming one is not using it: load it before you start, also when you only plan. Lean toward using one, even for a job you already know how to do: it holds how the owner wants that job done. Go on without one only when nothing here fits. Load by the name shown (an MCP tool with its prefix), or kind:name when two share a name.',
    '<installed>', ...rows, '</installed>',
  ].join('\n');
}

/** The row in the chat. */
export const suggestNote = (list: Item[]): string => `Suggested: ${list.map((i) => i.id).join(', ')}.`;

const LIST_MAX = 600;
/** The labels, comma by comma, cut at 600 characters with `and N more`. */
function listed(labels: string[]): string {
  const all = labels.join(', ');
  if (all.length <= LIST_MAX) return all;
  const tail = (k: number) => `, and ${labels.length - k} more`;
  let k = 0;
  while (k < labels.length && labels.slice(0, k + 1).join(', ').length + tail(k + 1).length <= LIST_MAX) k++;
  return labels.slice(0, k).join(', ') + tail(k);
}

/** The counts line of the prompt: only rows above 0, in table order. `count` replaces a row's item count (MCP is counted by servers): a number, or the labels, which are named. Empty when nothing is installed. */
export function countsLine(ctx: FindCtx, count: Record<string, number | string[]> = {}): string {
  const parts = SOURCES.map((r) => ({ c: count[r.kind] ?? r.list(ctx).length, label: r.label }))
    .map(({ c, label }) => ({ n: Array.isArray(c) ? c.length : c, names: Array.isArray(c) ? c : [], label }))
    .filter((c) => c.n > 0).map((c) => `${c.n} ${c.n === 1 ? c.label[0] : c.label[1]}${c.names.length ? ` (${listed(c.names)})` : ''}`);
  return parts.length ? `Installed here: ${parts.join(', ')}. None is loaded.` : '';
}
