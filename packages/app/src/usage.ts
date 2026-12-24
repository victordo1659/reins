import type { LogRow } from '@reins/server/store.js';
import { liveRows } from '../../server/src/live-rows.js';
import { modelName } from '../../server/src/model-name.js';

export interface Usage { model: string; used: number; window?: number; stale: boolean; compressed?: true; unknown?: true } // unknown: the reply gave no figure, `used` means nothing; compressed: `used` is the provider's figure after a compaction, a lower bound

/**
 * The newest `usage` engine row. ponytail: the stale rule copies the server's contextSize (settings.ts), which treats a compaction as
 * unknown; the app shows its after-figure as a lower bound instead. The app imports server code as types only, so change both together.
 */
export function usageOf(all: LogRow[]): Usage | undefined {
  const rows = liveRows(all);
  let stale = false;
  let after: number | undefined;
  let compacted = false; // a compaction met before any usage
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type === 'turn_failed') { stale = true; continue; }
    if (r.type !== 'engine') continue;
    const d = (r.data ?? {}) as { type?: string; model?: unknown; used?: unknown; window?: unknown; after?: unknown; step?: unknown };
    if (typeof d.step === 'string') continue;   // a subagent's row is not the parent's activity
    if (d.type === 'compacted' && !compacted) {
      if (typeof d.after !== 'number' || !Number.isInteger(d.after) || d.after < 0) return undefined;
      compacted = true; after = d.after; stale = true;
      continue;
    }
    if (d.type !== 'usage') { stale = true; continue; }
    if (typeof d.model !== 'string') return undefined;
    // A reply with no usage figure is an unknown context, not an empty one (zero is the conversation with no reply yet).
    const unknown = typeof d.used !== 'number' && after === undefined;
    return { model: d.model, used: after ?? (typeof d.used === 'number' ? d.used : 0), ...(unknown ? { unknown: true as const } : {}), ...(typeof d.window === 'number' ? { window: d.window } : {}), stale, ...(compacted ? { compressed: true as const } : {}) };
  }
  return undefined;
}

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (Math.round(n / 1000) < 1000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

/** `fallback` is the catalog's window for the model; the usage row's own window (the stream's) wins. */
export function contextWords(u?: Usage, fallback?: number): { text: string; title: string; pct?: number } {
  if (!u) return { text: 'Chat size after the first reply', title: 'Measured after the first reply.' };
  if (u.unknown) return { text: 'Chat size not reported', title: 'The provider did not report the size of the last reply.' };
  const window = u.window ?? fallback;
  const low = u.stale ? 'at least ' : '';
  const pct = window === undefined ? undefined : u.used > 0 ? Math.max(1, Math.round((u.used / window) * 100)) : 0;
  const text = pct === undefined ? `Chat size ${u.stale ? '≥' : ''}${tokens(u.used)} tokens` : `Chat ${low}${pct}% full`;
  const figures = window === undefined ? '' : `${tokens(u.used)} of ${tokens(window)} tokens. `;
  const bar = pct === undefined ? {} : { pct };
  if (u.compressed) return { text, ...bar, title: `${figures}At least this: the provider's figure after compressing. The next reply measures it again.` };
  if (u.stale) return { text, ...bar, title: `${figures}At least this: measured before the latest activity.` };
  return { text, ...bar, title: `${figures}How much of the AI's working memory this chat fills. Near the end, Reins compresses it.` };
}

/** The Model picker's title: what the price on each option counts. */
export const PRICE_HINT = 'Prices are dollars per million tokens the AI reads (M input). A token is about 4 characters of text.';

/** One picker entry; `group` is the provider's label (set when the list spans providers). */
export interface PickOption { id: string; label: string; short?: string; group?: string }

/** The list, then the current model when the list does not have it, by its name, in its own provider's group (`provider:model`), else the first entry's. */
export function modelOptions(models: PickOption[], current?: string): PickOption[] {
  const out = [...models];
  if (current && !models.some((m) => m.id === current)) {
    const cut = current.indexOf(':') + 1;
    const kin = cut > 0 ? models.find((m) => m.id.startsWith(current.slice(0, cut))) : undefined;
    const group = (kin ?? models[0])?.group;
    out.push({ id: current, label: kin ? modelName(current.slice(cut), models.filter((m) => m.id.startsWith(current.slice(0, cut))).map((m) => ({ id: m.id.slice(cut), label: m.label }))) : modelName(current, models), ...(group !== undefined ? { group } : {}) });
  }
  return out;
}

/** The entries split by group, in order; one group (or none) is a flat list with no label. */
export function groupOptions(options: PickOption[]): Array<{ label?: string; options: PickOption[] }> {
  const labels = [...new Set(options.map((o) => o.group))];
  if (labels.length < 2) return [{ options }];
  return labels.map((label) => ({ ...(label !== undefined ? { label } : {}), options: options.filter((o) => o.group === label) }));
}

/** The words of one model option: label, price per million input tokens, and the rank among the priced options. */
export function modelWords(m: { label: string; price?: { input: number } }, all: Array<{ price?: { input: number } }>): string {
  if (!m.price) return m.label;
  const prices = all.flatMap((o) => (o.price ? [o.price.input] : []));
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const rank = prices.length < 3 || lo === hi ? '' : m.price.input === lo ? ' . lowest price' : m.price.input === hi ? ' . highest price' : '';
  return `${m.label} . $${m.price.input.toFixed(2)} / M input${rank}`;
}

/** The words of the last option of a model picker, and the value it carries (never a model id). */
export const OTHER = { id: '__other__', label: 'Other model...' };

/** What a typed model id posts (spec 9.1): with a `:` it is `provider:model`; without, a model on `own` (the session's provider), else the plain id. Empty: nothing. */
export function typedModel(text: string, own?: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  return t.includes(':') || own === undefined ? t : `${own}:${t}`;
}

/**
 * Every provider's models as one tagged list, the session's provider first. Values are `provider:model`; with `plainOwn` the session's own
 * models keep their plain id (a step's `model:` field names its own provider's models that way). `usable` says which other providers may be offered.
 */
export function modelGroups(
  providers: Array<{ id: string; label: string; models: Array<{ id: string; label: string; price?: { input: number } }> }>, own: string | undefined,
  usable: (id: string) => boolean, plainOwn = false,
): PickOption[] {
  const list = providers.filter((p) => p.id === own || usable(p.id));
  return [...list.filter((p) => p.id === own), ...list.filter((p) => p.id !== own)].flatMap((p) =>
    p.models.map((m) => ({ id: plainOwn && p.id === own ? m.id : `${p.id}:${m.id}`, label: modelWords(m, p.models), short: m.label, group: p.label })));
}

/** Whether a provider may be offered in a picker: the server lists it as installed and enabled for the session, and the server did not serve it as not ready. */
export function usableProvider(id: string, installed: string[] | undefined, providers: Array<{ id: string; ready?: boolean }>): boolean {
  if (installed && !installed.includes(id)) return false;
  return providers.find((x) => x.id === id)?.ready !== false;
}

/**
 * The catalog's context window for a model: a plain id is a model of `own`; `provider:model` is read at the first `:` when that prefix is a listed provider
 * (any provider, not only the first or the session's), else the whole text is a plain id of `own`.
 */
export function windowOf(providers: Array<{ id: string; models: Array<{ id: string; window?: number }> }>, own: string | undefined, name: string): number | undefined {
  const cut = name.indexOf(':');
  const named = cut > 0 ? providers.find((p) => p.id === name.slice(0, cut)) : undefined;
  const [provider, model] = named ? [named, name.slice(cut + 1)] : [providers.find((p) => p.id === own), name];
  return provider?.models.find((m) => m.id === model)?.window;
}

/** The model a session runs on: its own, else the last reply's (a session from before every session had one), else its provider's default. */
export function shownModel(sess: { engine?: string; model?: string | null }, usage: Usage | undefined, providers: Array<{ id: string; defaultModel: string }>): string | undefined {
  return sess.model ?? usage?.model ?? providers.find((p) => p.id === sess.engine)?.defaultModel;
}

/** The reasoning level a session runs on: its own, else its provider's default (a session from before reasoning has none). */
export function shownEffort(sess: { engine?: string; effort?: string | null }, providers: Array<{ id: string; defaultEffort: string }>): string | undefined {
  return sess.effort ?? providers.find((p) => p.id === sess.engine)?.defaultEffort;
}

/** The disabled reasoning picker's title, or undefined while it may be used. The server refuses only while a turn is open (no card, no cost). */
export function effortBlock(busy: boolean): string | undefined {
  return busy ? 'Change the reasoning when the chat is idle.' : undefined;
}

/**
 * The server keeps the engine's session id from the first reply that has no error event, and Compress needs it.
 * ponytail: the app has no such field, so this reads the log: some turn_ended whose rows since the previous turn_ended / turn_failed hold no error.
 */
export function hasReplied(rows: LogRow[]): boolean {
  let errored = false;
  for (const r of rows) {
    if (r.type === 'turn_failed') errored = false;
    // a row with `by` (a mid-turn review, a learn pass, a cost row) is not the turn's reply
    else if (r.type === 'turn_ended' && (r.data as { by?: unknown } | null)?.by === undefined) { if (!errored) return true; errored = false; }
    else if (r.type === 'engine' && (r.data as { type?: string; step?: unknown } | null)?.type === 'error' && typeof (r.data as { step?: unknown }).step !== 'string') errored = true;
  }
  return false;
}

/** Work is going on for Compress: running, or waiting on anything but a switch card (the server closes that card and compresses). */
export function compressBusy(status: string, openKinds: Array<string | undefined>): boolean {
  if (status === 'running') return true;
  return status === 'waiting' && !(openKinds.length > 0 && openKinds.every((k) => k === 'switch'));
}

/** The disabled Compress button's title, or undefined while it may be used. */
export function compressBlock(s: { busy: boolean; replied: boolean }): string | undefined {
  if (s.busy) return 'Compress when the chat is idle.';
  if (!s.replied) return 'Nothing to compress before the first reply.';
  return undefined;
}

/** The disabled picker's title, or undefined while it may be used. */
export function pickerBlock(s: { busy: boolean; detached: number; asking?: boolean }): string | undefined {
  if (s.asking) return 'Answer the switch question first.';
  if (s.busy) return 'Switch the model when the chat is idle.';
  if (s.detached > 0) return 'A run is left paused in this chat. Resume or stop it before switching the model.';
  return undefined;
}
