// What the Marketplace shows (spec 4.1), from `GET /api/mods`. Pure: no network, no React.
import { rowInfo, type ModRow, type Served } from './providersStatus.js';

/** A catalog provider that is not installed yet, as the server sends it in `chooser`. */
export interface ChooserEntry {
  id: string; label: string; description: string; protocol: string; host: string;
  keyEnv: string[]; untested: boolean;
  kind: string; version: string; icon?: string; requires: string[]; installed: false; source: 'catalog';
}
export interface InstallResult { id: string; ok: boolean; error?: string }

/** One card of the list: an installed or removed mod (`row`), or a catalog entry (`entry`). */
export interface Card<R extends ModRow = ModRow> {
  id: string; label: string; description: string; kind: string; version: string; icon?: string;
  source: string; replaces?: 'bundled'; requires: string[]; installed: boolean;
  row?: R; entry?: ChooserEntry;
}

/** The one list: every row (installed when enabled), then the catalog entries. */
export const cardsOf = <R extends ModRow>(rows: R[], chooser: ChooserEntry[]): Array<Card<R>> => [
  ...rows.map((r): Card<R> => ({
    id: r.id, label: r.label, description: r.description ?? '', kind: r.kind, version: r.version ?? '', ...(r.icon ? { icon: r.icon } : {}),
    source: r.source, ...(r.replaces ? { replaces: r.replaces } : {}), requires: r.requires ?? [], installed: r.enabled, row: r,
  })),
  ...chooser.map((e): Card<R> => ({
    id: e.id, label: e.label, description: e.description, kind: e.kind, version: e.version, ...(e.icon ? { icon: e.icon } : {}),
    source: e.source, requires: e.requires, installed: false, entry: e,
  })),
];

/** The search: label, id and description, in any case. */
export const matches = (c: Card, text: string): boolean => {
  const t = text.trim().toLowerCase();
  return !t || [c.label, c.id, c.description].some((s) => s.toLowerCase().includes(t));
};

/** Providers first (the choice a person makes first), then the server's kind order, a kind it did not list last. The order inside a kind is kept. */
export function byKind<C extends Card>(cards: C[], kinds: Array<{ id: string }>): C[] {
  const rank = (k: string) => (k === 'provider' ? -1 : kinds.some((x) => x.id === k) ? kinds.findIndex((x) => x.id === k) : kinds.length);
  return [...cards].sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Where a card comes from, in words. A copy of a built-in is a `custom` row that `replaces` it. */
export const sourceLine = (c: Pick<Card, 'source' | 'replaces'>): string =>
  c.source === 'bundled' ? 'Ships with Reins' : c.replaces === 'bundled' ? 'Your copy of a built-in' : c.source === 'installed' || c.source === 'catalog' ? 'From the catalog' : 'Yours';

/** "needs Some Protocol": what a card requires, named by the label of that mod when the list has it. */
export const requiresLine = (c: Card, all: Card[]): string =>
  c.requires.length ? `needs ${c.requires.map((id) => all.find((x) => x.id === id)?.label ?? id).join(', ')}` : '';

/** "needs MY_KEY" style words for what a card asks of the user. */
export const needsLine = (c: Pick<ChooserEntry, 'keyEnv'>): string => (c.keyEnv.length ? `needs ${c.keyEnv.join(' or ')}` : 'needs no key');

export const resultLine = (r: InstallResult): string => (r.ok ? `${r.id}: installed.` : `${r.id}: ${r.error ?? 'could not be installed.'}`);

/** A kind as the server lists it: its label, and the line icon (`glyph`, the `d` of one path) a mod of that kind with no logo wears. */
export interface ServedKind { id: string; label: string; glyph?: string }
export type Tab = 'installed' | 'browse';

/** A mod's `icon` that names a logo file in its folder (the server serves it at `/api/mods/<id>/icon`); anything else is a code point. */
export const isLogo = (icon: string | undefined): icon is string => icon !== undefined && /^[A-Za-z0-9][A-Za-z0-9_-]*\.svg$/.test(icon);

/** Installed is the first tab, Browse the second. */
export const inTab = (c: Pick<Card, 'installed'>, tab: Tab): boolean => c.installed === (tab === 'installed');

/** The kinds the cards hold, providers first then the server's order, each with its label and how many cards it has. */
export function kindNav(pool: Card[], kinds: ServedKind[]): Array<{ id: string; label: string; count: number }> {
  const ids = [...new Set(byKind(pool, kinds).map((c) => c.kind))];
  return ids.map((id) => ({ id, label: kinds.find((k) => k.id === id)?.label ?? id, count: pool.filter((c) => c.kind === id).length }));
}

/** The cards in sections by kind, in the order of `kindNav`. */
export const grouped = <C extends Card>(cards: C[], kinds: ServedKind[]): Array<{ id: string; label: string; cards: C[] }> =>
  kindNav(cards, kinds).map((k) => ({ id: k.id, label: k.label, cards: cards.filter((c) => c.kind === k.id) }));

export interface Pill { text: string; tone: 'ok' | 'warn' }
/** The one status word of a row, or none when there is nothing to say: Logged in, Key set, Needs key, Needs trust, Not tested. */
export function pillOf(c: Card, served?: Served): Pill | undefined {
  if (!c.installed || !c.row) return c.entry?.untested ? { text: 'Not tested', tone: 'warn' } : undefined;
  const r = c.row;
  if (r.trust === 'needs-trust') return { text: 'Needs trust', tone: 'warn' };
  if (r.trust === 'restart') return { text: 'Restart to apply', tone: 'warn' };
  if (r.problems.length) return { text: 'Has a problem', tone: 'warn' };
  const status = (r as ModRow & { status?: { text: string; tone: string } }).status;   // a mod that runs says its own state: "Running · 6 tools"
  if (status) return { text: status.text, tone: status.tone === 'warn' ? 'warn' : 'ok' };
  if (r.kind !== 'provider') return undefined;
  const shown = rowInfo(r, served).keyShown;
  if (shown === 'logged in') return { text: 'Logged in', tone: 'ok' };
  if (shown === 'not logged in') return { text: 'Needs log in', tone: 'warn' };
  if (shown === 'no key') return { text: 'Needs key', tone: 'warn' };
  if (shown !== undefined) return { text: 'Key set', tone: 'ok' };
  return served && !served.ready ? { text: 'Not ready', tone: 'warn' } : undefined;
}
