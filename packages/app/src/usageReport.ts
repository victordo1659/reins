// The Usage page's sums, axis, columns and words. Pure: no React, no fetch.
import type { Sums, UsageReport } from '@reins/server/usage-types.js';
import { dollars } from './unknown.js';
import { tokens } from './usage.js';

export const tokensOf = (s: Sums): number => s.input + s.output + s.cacheRead + s.cacheWrite;

const ZERO: Sums = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, noTokens: 0, noCost: 0 };
export const sumOf = (rows: Sums[]): Sums => rows.reduce<Sums>((a, r) => {
  const out = { ...a };
  for (const k of Object.keys(ZERO) as Array<keyof Sums>) out[k] += r[k];
  return out;
}, ZERO);

/** A token figure of `s` (all of them, or one of its parts): "At least" when a call reported none. */
export const tokenText = (s: Sums, n = tokensOf(s)): string =>
  s.noTokens === 0 ? tokens(n) : s.noTokens >= s.calls ? 'Not known' : `At least ${tokens(n)}`;

/** This page's dollars: cents, and more digits only under one cent. `money` and `brief` show more, for the pages that hold a limit or a single reply. */
const money = (usd: number): string =>
  usd === 0 || Number(usd.toFixed(4)) >= 0.01 ? dollars(usd, 2) : usd < 0.0001 ? '<$0.0001' : dollars(usd, 4);

export const costText = (s: Sums): string =>
  s.noCost === 0 ? money(s.cost) : s.noCost >= s.calls || s.cost === 0 ? 'Not known' : `At least ${money(s.cost)}`;

/** The first 1, 2 or 5 step that holds `max`. */
export function axisTop(max: number): number {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= max)!;
}

// `tokens` rounds 2500 to "3k", which is wrong for half of an axis.
export const axisWords = (n: number): string => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${+(n / 1000).toFixed(2)}k` : String(n));

/** Every day from `from` to `to`, both counted. Counted in UTC, so a clock change drops none. */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDay = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** One sum per model, most tokens first. */
export function byModel(r: UsageReport): Array<Sums & { model: string; label: string }> {
  const ids = [...new Set(r.days.map((d) => d.model))];
  return ids.map((model) => {
    const rows = r.days.filter((d) => d.model === model);
    return { ...sumOf(rows), model, label: rows[0]!.label };
  }).sort((a, b) => tokensOf(b) - tokensOf(a) || a.label.localeCompare(b.label));
}

const COLOURS = 6;

export interface Columns {
  series: Array<{ label: string; colour: number }>;   // colour 1 to 6; 0 is "Other models"
  days: Array<{ day: string; parts: Sums[]; total: Sums }>;   // `parts` in the order of `series`
  top: number;
}

export function columns(r: UsageReport): Columns {
  const models = byModel(r);
  const named = models.slice(0, COLOURS);
  const other = models.length > COLOURS;
  const series = [...named.map((m, i) => ({ label: m.label, colour: i + 1 })), ...(other ? [{ label: 'Other models', colour: 0 }] : [])];
  const days = dayList(r.from, r.to).map((day) => {
    const rows = r.days.filter((d) => d.day === day);
    const parts = named.map((m) => sumOf(rows.filter((d) => d.model === m.model)));
    if (other) parts.push(sumOf(rows.filter((d) => !named.some((m) => m.model === d.model))));
    return { day, parts, total: sumOf(rows) };
  });
  return { series, days, top: axisTop(Math.max(0, ...days.map((d) => tokensOf(d.total)))) };
}

const some = (n: number, one: string, many: string): string[] => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`]);

function age(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'just now';
  const [n, unit] = m < 60 ? [m, 'minute'] : m < 2880 ? [Math.floor(m / 60), 'hour'] : [Math.floor(m / 1440), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** What the numbers leave out or are not sure of. */
export function noteLines(r: UsageReport, now: number): string[] {
  const all = sumOf(r.days);
  return [
    ...some(all.noCost, 'call has no known price, so it is not in the cost.', 'calls have no known price, so they are not in the cost.'),
    ...some(all.noTokens, 'call did not report its tokens.', 'calls did not report their tokens.'),
    ...some(r.unsure, 'older call has no saved time. Its day is a guess.', 'older calls have no saved time. Their day is a guess.'),
    ...some(r.unread, 'chat file could not be read, so its calls are missing.', 'chat files could not be read, so their calls are missing.'),
    ...(r.catalogAt === undefined ? [] : [`Prices checked ${age(now - r.catalogAt)}.`]),
    'Replies you stopped are not in these numbers.',
    'Pictures, voice and other paid tools are not in these numbers.',
  ];
}
