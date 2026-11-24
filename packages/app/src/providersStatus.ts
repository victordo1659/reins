// What a row of Settings > Providers says (spec 7.4), from one entry of `GET /api/mods`. Pure: no network, no React.
export interface ModRow {
  id: string; kind: string; label: string; enabled: boolean; bundled: boolean;
  /** `bundled`, `installed` (copied from the catalog) or `custom`. */
  source: string;
  replaces?: 'bundled';
  /** The default pack: its mods can be customized, and a required one has no off switch. */
  pack?: 'default';
  required?: boolean;
  /** A user copy of a built-in: the built-in's version, and whether it is newer than the copy. */
  builtinVersion?: string;
  newer?: boolean;
  problems: string[];
  trust?: 'none' | 'trusted' | 'needs-trust' | 'restart';
  /** Only a provider Reins sends to has these. `key` is a state, never a value. */
  host?: string;
  key?: { state: 'set' | 'missing' | 'none'; source?: string };
  manifest?: Record<string, any>;
  /** A user mod with code: the hash the Trust button names, and the prompt shown before it. */
  hash?: string;
  codePrompt?: string;
}

/** `secretsPath` is the real file, from the list reply. */
export const keysLine = (secretsPath: string) => `Keys you type here are saved in ${secretsPath}. The file is not encrypted, so a program you run could read it. Safer: set the key as an environment variable instead and leave the box empty.`;
export const AGENTS_LINE = 'Sessions on API providers read AGENTS.md, and any other file the provider names.';

export const usesKey = (r: ModRow) => r.manifest?.auth?.style === 'bearer' || r.manifest?.auth?.style === 'header';
/** The manifest has a login made in Reins (an entry with uthorize): the row gets a Log in button. */
export const canLogIn = (r: ModRow) => [r.manifest?.auth?.login].flat().some((l) => l?.authorize);

/** What the server says of a provider: ready or not, and the words. The same fields the front door and the pickers read. */
export interface Served { ready: boolean; words: string }

/** The status words of spec 7.4. The first that applies wins; a provider that is on and well is as the server served it (its key, its program), so nothing here decides it. */
export function statusOf(r: ModRow, served?: Served): string {
  if (!r.enabled) return 'disabled';
  if (r.trust === 'restart') return 'restart to run the new code';
  if (r.trust === 'needs-trust') return 'needs trust';
  const proto = r.problems.some((p) => /`protocol` is `[^`]*`, which is not installed/.test(p)) ? r.manifest?.protocol : undefined;
  if (typeof proto === 'string') return `needs protocol ${proto}`;
  if (r.problems.length) return `invalid: ${r.problems.join(' ')}`;
  if (r.kind === 'provider') return served?.words ?? '';
  return 'ready';
}

/** A copy of a built-in that has fallen behind it (the server compares the versions). */
const newerLine = (r: ModRow) => (r.newer ? `the built-in is newer${r.builtinVersion ? ` (${r.builtinVersion})` : ''}` : undefined);

export function rowInfo(r: ModRow, served?: Served) {
  const m = r.manifest ?? {};
  let host = r.host;
  if (!host) try { host = new URL(String(m.baseUrl)).host; } catch { /* a bundled row with no address */ }
  const key = usesKey(r);
  const login = canLogIn(r);
  return {
    status: statusOf(r, served),
    host,
    models: Array.isArray(m.models) ? m.models.length : 0,
    untested: m.untested === true,
    replaces: r.replaces === 'bundled' ? `replaces the built-in ${r.id}` : undefined,
    newer: newerLine(r),
    /** Shown instead of a value: the key itself is never in the list. */
    // Spec 8.1: the source after it when a variable supplies the key; the Reins file is the default and says nothing more.
    keyShown: key ? (login ? (r.key?.state === 'set' ? 'logged in' : 'not logged in') : r.key?.state === 'set' ? (r.key.source && r.key.source !== 'Reins' ? `key set (${r.key.source})` : 'key set') : 'no key') : undefined,
    canSetKey: key,
    canLogIn: login,
    canClearKey: key && r.key?.state === 'set' && r.key.source === 'Reins',
    // Only a provider Reins sends to has a host from the server, and only a working one can be asked.
    canTest: r.host !== undefined && r.enabled && r.problems.length === 0,
    canEdit: !r.bundled && r.kind === 'provider',
    canRemove: !r.bundled,
    /** A required mod has no off switch. */
    canDisable: r.required !== true,
    /** A built-in mod of the default pack can be copied to the user's folder. */
    canCustomize: r.bundled && r.pack === 'default',
    canReinstall: r.source === 'installed',
    /** A code mod that waits for a yes, and has the hash and the prompt the yes needs. */
    canTrust: r.trust === 'needs-trust' && typeof r.hash === 'string' && typeof r.codePrompt === 'string',
  };
}

/** A row the user has to look at: code waiting for a yes or a restart, a problem, or a notice. A disabled row does not. */
export const needsYou = (r: ModRow & { notices?: string[] }) => r.enabled && (r.trust === 'needs-trust' || r.trust === 'restart' || r.problems.length > 0 || (r.notices?.length ?? 0) > 0);

/** The Add-ons groups: one per served kind that has rows (not providers), by label, then "Other" for rows of a kind the server did not list. User and installed mods before built-ins. */
export function addonGroups<T extends ModRow & { notices?: string[] }>(rows: T[], kinds: Array<{ id: string; label: string }>): Array<{ label: string; rows: T[]; needs: number }> {
  const made = (label: string, list: T[]) => ({ label, rows: [...list].sort((a, b) => Number(a.bundled) - Number(b.bundled)), needs: list.filter(needsYou).length });
  const served = new Set(kinds.map((k) => k.id));
  const groups = kinds
    .filter((k) => k.id !== 'provider')
    .map((k) => made(k.label, rows.filter((r) => r.kind === k.id)))
    .filter((g) => g.rows.length > 0)
    .sort((a, b) => a.label.localeCompare(b.label));
  const other = rows.filter((r) => r.kind !== 'provider' && !served.has(r.kind));
  return other.length ? [...groups, made('Other', other)] : groups;
}
/** The labels of the providers that use the protocol `id` (from their manifests). */
export const usedBy = (rows: ModRow[], id: string): string[] => rows.filter((r) => r.kind === 'provider' && r.manifest?.protocol === id).map((r) => r.label);

/** The confirm line for switching off or removing something providers use (spec: disabled protocols are not silent). */
export const stopsLine = (labels: string[]) => `Providers that use it will stop working: ${labels.join(', ')}`;

/** The second line of a row in "Protocols and other mods": kind, bundled or user, and who uses it. */
export const otherMeta = (r: ModRow, users: string[]) => [
  r.kind, r.bundled ? 'bundled' : 'user', r.pack ? 'default pack' : '', r.required ? 'required' : '',
  r.replaces === 'bundled' ? `replaces the built-in ${r.id}` : '', newerLine(r) ?? '', users.length ? `used by ${users.join(', ')}` : '',
].filter(Boolean).join(' · ');

/** The providers a custom endpoint can use: protocols that are on and well, except those a built-in provider uses (they run a program, not an API). */
export function apiProtocols(rows: ModRow[]): Array<{ id: string; label: string }> {
  const cli = new Set(rows.flatMap((r) => (r.kind === 'provider' && r.bundled && typeof r.manifest?.protocol === 'string' ? [r.manifest.protocol] : [])));
  return rows.filter((r) => r.kind === 'protocol' && r.enabled && !r.problems.length && !cli.has(r.id)).map((r) => ({ id: r.id, label: r.label }));
}
