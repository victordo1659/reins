// What a row of Settings > Providers and of the Marketplace says (spec 7.4), from one entry of `GET /api/mods`. Pure: no network, no React.
export interface ModRow {
  id: string; kind: string; label: string; enabled: boolean; bundled: boolean;
  /** The card: a line about the mod, one pictographic code point, the version, and the mods it needs (from the server, never typed here). enabled is also installed. */
  description?: string; icon?: string; version?: string; requires?: string[];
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
  /** A mod that runs a command: its command lines, and its state words (an MCP server's with its offered tool names). */
  trustLines?: string[];
  status?: { text: string; tone: string; tools?: string[] };
}

/** `secretsPath` is the real file, from the list reply. */
export const keysLine = (secretsPath: string) => `Keys you type here are saved in ${secretsPath}. The file is not encrypted, so a program you run could read it. Safer: set the key as an environment variable instead and leave the box empty.`;
export const AGENTS_LINE = 'Chats on API providers read AGENTS.md, and any other file the provider names.';

export const usesKey = (r: ModRow) => r.manifest?.auth?.style === 'bearer' || r.manifest?.auth?.style === 'header' || (Array.isArray(r.manifest?.keys) && r.manifest.keys.length > 0);
/** The manifest has a login made in Reins (an entry with uthorize): the row gets a Log in button. */
export const canLogIn = (r: ModRow) => [r.manifest?.auth?.login].flat().some((l) => l?.authorize);

/** What the server says of a provider: ready or not, and the words. The same fields the front door and the pickers read. */
export interface Served { ready: boolean; words: string }

/** A wire: a provider mod that names no models, no address and no wire. It says how to talk to an API; it is not a model provider. (The server's rule, mod-kinds/provider.ts.) */
export const isWire = (r: ModRow): boolean => r.kind === 'provider' && r.manifest !== undefined && r.manifest.auth === undefined && r.manifest.models === undefined && r.manifest?.baseUrl === undefined && r.manifest?.protocol === undefined;
/** A model provider: a provider mod that is not a wire. */
export const isProvider = (r: ModRow): boolean => r.kind === 'provider' && !isWire(r);

/** The status words of spec 7.4. The first that applies wins; a provider that is on and well is as the server served it (its key, its program), so nothing here decides it. */
export function statusOf(r: ModRow, served?: Served): string {
  if (r.trust === 'restart') return 'restart to run the new code';
  if (r.trust === 'needs-trust') return 'needs trust';
  const proto = r.problems.some((p) => /`protocol` is `[^`]*`, which is not installed/.test(p)) ? r.manifest?.protocol : undefined;
  if (typeof proto === 'string') return `needs protocol ${proto}`;
  if (r.problems.length) return `invalid: ${r.problems.join(' ')}`;
  if (isProvider(r)) return served?.words ?? '';
  return 'ready';
}

/** A copy of a built-in that has fallen behind it (the server compares the versions). */
const newerLine = (r: ModRow) => (r.newer ? `the built-in is newer${r.builtinVersion ? ` (${r.builtinVersion})` : ''}` : undefined);

/** used = labels of the installed providers that need this mod (they stop it being removed). */
export function rowInfo(r: ModRow, served?: Served, used: string[] = []) {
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
    canEdit: !r.bundled && isProvider(r),
    // An installed copy of a built-in can always go (the built-in comes back); anything else unless it is required or still needed.
    canRemove: r.enabled && (r.replaces === 'bundled' || (r.required !== true && used.length === 0)),
    /** A required mod says so instead of offering Remove. */
    partOf: r.enabled && r.required === true && r.replaces !== 'bundled',
    /** A built-in mod of the default pack can be copied to the user's folder. */
    canCustomize: r.bundled && r.pack === 'default',
    canReinstall: r.source === 'installed',
    /** A code mod that waits for a yes, and has the hash and the prompt the yes needs. */
    canTrust: r.trust === 'needs-trust' && typeof r.hash === 'string' && typeof r.codePrompt === 'string',
  };
}

/** A row the user has to look at: code waiting for a yes or a restart, a problem, or a notice. A disabled row does not. */
export const needsYou = (r: ModRow & { notices?: string[] }) => r.enabled && (r.trust === 'needs-trust' || r.trust === 'restart' || r.problems.length > 0 || (r.notices?.length ?? 0) > 0);

/** The labels of the installed providers that use the protocol `id` (from their manifests). A removed provider does not count. */
export const usedBy = (rows: ModRow[], id: string): string[] => rows.filter((r) => r.enabled && isProvider(r) && r.manifest?.protocol === id).map((r) => r.label);

/** The provider new chats use once `id` is removed, when `id` is the one they use now: the manifest's default, else the first installed one. The words of the Remove confirm. */
export const nextDefault = (rows: ModRow[], id: string, current: string): string | undefined =>
  id !== current ? undefined : (rows.find((r) => r.id !== id && r.enabled && isProvider(r) && r.manifest?.default) ?? rows.find((r) => r.id !== id && r.enabled && isProvider(r)))?.label;

/** The confirm line for switching off or removing something providers use (spec: disabled protocols are not silent). */
export const stopsLine = (labels: string[]) => `Providers that use it will stop working: ${labels.join(', ')}`;

/** The second line of a row in "Protocols and other mods": kind, bundled or user, and who uses it. */
export const otherMeta = (r: ModRow, users: string[]) => [
  isWire(r) ? 'wire' : r.kind, r.bundled ? 'bundled' : 'user', r.pack ? 'default pack' : '', r.required ? 'required' : '',
  r.replaces === 'bundled' ? `replaces the built-in ${r.id}` : '', newerLine(r) ?? '', users.length ? `used by ${users.join(', ')}` : '',
].filter(Boolean).join(' · ');

/** The providers a custom endpoint can use: protocols that are on and well, except those a built-in provider uses (they run a program, not an API). */
export function apiProtocols(rows: ModRow[]): Array<{ id: string; label: string }> {
  const cli = new Set(rows.flatMap((r) => (r.enabled && isProvider(r) && r.bundled && typeof r.manifest?.protocol === 'string' ? [r.manifest.protocol] : [])));
  return rows.filter((r) => isWire(r) && r.enabled && !r.problems.length && !cli.has(r.id)).map((r) => ({ id: r.id, label: r.label }));
}
