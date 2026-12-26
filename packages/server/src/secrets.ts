import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { freshen, isOwn, loginPath, LOGIN_SOURCE, markDead, ownDir, readFilePair, readLogin, type FreshenOptions } from './login.js';
import type { LoginSpec } from './mods/types.js';
import { logLine } from './server-log.js';

/** Provider id to key. A Map, so an id like `__proto__` or `constructor` is just an id (spec 8.1). */
export type Secrets = Map<string, string>;

/** What a manifest says about its key: the part `keyFor` reads. */
export interface KeyAuth { id: string; auth?: { style: string; keyEnv: string[]; login?: LoginSpec | LoginSpec[] } }

export type Key = { kind: 'key'; key: string; source: string } | { kind: 'none' } | { kind: 'missing' };
/** The only shape a status or API may carry: no value. */
export interface KeyStatus { state: 'set' | 'missing' | 'none'; source?: string }

export const secretsFile = (home: string) => path.join(home, 'secrets.json');

/** An env var name as the OS compares it: upper-cased on Windows, exact elsewhere. The one helper keyFor, knownSecrets and childEnv share. */
export const envName = (name: string, platform: string = process.platform) => (platform === 'win32' ? name.toUpperCase() : name);

/** The value of the env var `name`, found the way the OS finds it (case-insensitively on Windows). Own properties only. */
export function envGet(env: NodeJS.ProcessEnv, name: string, platform: string = process.platform): string | undefined {
  // The live process env ignores case on Windows by itself; listing its keys goes to the OS each time (seconds a turn, read on every redact).
  if (env === process.env && platform === process.platform) return env[name];
  if (Object.hasOwn(env, name)) return env[name];
  if (platform !== 'win32') return undefined;
  const want = envName(name, platform);
  for (const k of Object.keys(env)) if (envName(k, platform) === want) return env[k];
  return undefined;
}

/** `<home>/secrets.json` as a Map. A missing or corrupt file, or an entry of the wrong shape, reads as nothing; this does not throw. */
export function readSecrets(home: string): Secrets {
  try {
    return parseSecrets(fs.readFileSync(secretsFile(home), 'utf8')).secrets;
  } catch {
    return new Map(); // missing or cannot be read: no keys
  }
}

/** `whole`: every entry of the file is in `secrets`, so a save from them loses nothing. */
function parseSecrets(text: string): { secrets: Secrets; whole: boolean } {
  const secrets: Secrets = new Map();
  let providers: unknown;
  try { providers = (JSON.parse(text) as { providers?: unknown } | null)?.providers; } catch { /* broken */ }
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return { secrets, whole: false };
  let whole = true;
  // Object.entries lists own properties only, so an own `__proto__` key is read as the id it is.
  for (const [id, e] of Object.entries(providers)) {
    const key = (e as { key?: unknown } | null)?.key;
    if (typeof key !== 'string') whole = false;
    else if (key !== '') secrets.set(id, key);
  }
  return { secrets, whole };
}

/**
 * The read a save starts from, once. Any failure but "no such file" throws: a file that is there and was not read is never replaced. A file that
 * does not give every entry is kept beside the new one by `keep`. The log line holds no text of the file.
 */
function readForSave(home: string): { secrets: Secrets; keep: () => void } {
  const file = secretsFile(home);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { secrets: new Map(), keep: () => {} };
    throw e;
  }
  const { secrets, whole } = parseSecrets(text);
  return {
    secrets,
    keep: () => {
      if (whole) return;
      const kept = `${file}.bad-${Date.now()}`;
      fs.copyFileSync(file, kept);
      logLine(home, `The keys file could not be read. It was kept as ${kept}.`);
    },
  };
}

/**
 * Temp file in the same folder (mode 0o600), then a rename over the target: a reader sees the old file or the new one, never half.
 * Windows ignores the mode. Known limits: two processes that edit the file at once can lose one update (read, change, rename is not
 * under a lock); and a symlinked home or secrets.json is followed on read, while the rename replaces the link itself.
 */
function writeSecrets(home: string, { secrets, keep }: ReturnType<typeof readForSave>) {
  fs.mkdirSync(home, { recursive: true });
  // fromEntries defines own properties, so an id `__proto__` is written as a key, not as a prototype.
  const text = JSON.stringify({ providers: Object.fromEntries([...secrets].map(([id, key]) => [id, { key }])) }, null, 2) + '\n';
  keep();
  const tmp = path.join(home, `.secrets-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, secretsFile(home));
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to clean */ }
    throw e;
  }
}

/** Stores the key (trimmed; an empty value clears it). Callers then `redactor.refresh()`. */
export function setKey(home: string, providerId: string, value: string) {
  const key = value.trim();
  const read = readForSave(home);
  if (key === '') read.secrets.delete(providerId);
  else read.secrets.set(providerId, key);
  writeSecrets(home, read);
}

export function clearKey(home: string, providerId: string) {
  const read = readForSave(home);
  if (read.secrets.delete(providerId)) writeSecrets(home, read);
}

/** The folder a login file moves to: the value of its `dirEnv`, found the way the OS finds it; for a login made in Reins, its folder in `home`.
 * A `~` path is under the home of `env` (not the process's own): an env with no home (a test's `{}`) reads no file of the machine. Null: no such file. */
const loginDir = (l: LoginSpec, env: NodeJS.ProcessEnv, platform: string, home: string | undefined): string | undefined | null => {
  if (isOwn(l)) return home ? ownDir(home) : undefined;
  const moved = l.dirEnv ? envGet(env, l.dirEnv, platform)?.trim() : undefined;
  if (moved) return moved;
  if (!l.path.startsWith('~')) return undefined;
  const envHome = (envGet(env, platform === 'win32' ? 'USERPROFILE' : 'HOME', platform) ?? envGet(env, 'HOME', platform))?.trim();
  return envHome ? path.join(envHome, path.dirname(l.path.slice(2))) : null;
};

interface Entry { l: LoginSpec; dir: string | undefined }
/** The login files of a manifest with the folder each is read from; the ones made in Reins first. With no `home` those are left out: a relative path is never read from the cwd. */
const entriesOf = (login: LoginSpec | LoginSpec[] | undefined, env: NodeJS.ProcessEnv, platform: string, home: string | undefined): Entry[] => {
  const all = [login ?? []].flat().filter((l) => !isOwn(l) || home).map((l) => ({ l, dir: loginDir(l, env, platform, home) }))
    .filter((e): e is Entry => e.dir !== null);
  return [...all.filter((e) => e.l.authorize), ...all.filter((e) => !e.l.authorize)];
};

/**
 * The secrets entry first, then the login made in Reins, else the first SET env var named in `auth.keyEnv` (an empty one is not set), else the access
 * token of another login file `auth.login` names (`login.ts`). `env` is the injected one, not `process.env`. `home` is the Reins folder.
 */
export function keyFor(p: KeyAuth, secrets: Secrets, env: NodeJS.ProcessEnv, platform: string = process.platform, home?: string): Key {
  if (!p.auth || p.auth.style === 'none') return { kind: 'none' };
  // Trimmed here, once, so the string that is sent is a string `knownSecrets` hides (a header would drop the edge whitespace on its own).
  // String.trim() removes Unicode whitespace, not only what a header drops: a key whose real value starts or ends with a no-break space is not supported.
  const own = secrets.get(p.id)?.trim();
  if (own) return { kind: 'key', key: own, source: 'Reins' };
  const entries = entriesOf(p.auth.login, env, platform, home);
  const fromLogin = (es: Entry[]): Key | undefined => {
    for (const e of es) {
      const pair = readLogin(e.l, e.dir);
      if (pair) return { kind: 'key', key: pair.access.trim(), source: LOGIN_SOURCE };
    }
    return undefined;
  };
  // A login made in Reins comes before the env key: a stale token in the shell must not beat a login the person just made.
  const mine = fromLogin(entries.filter((e) => e.l.authorize));
  if (mine) return mine;
  for (const name of p.auth.keyEnv) {
    const v = envGet(env, name, platform)?.trim();
    if (v) return { kind: 'key', key: v, source: name };
  }
  return fromLogin(entries.filter((e) => !e.l.authorize)) ?? { kind: 'missing' };
}

/** The API refused the access token `key` as dead: every login of the provider that holds it reads as missing until its file is rewritten. */
export function markDeadKey(p: KeyAuth, key: string, env: NodeJS.ProcessEnv, platform: string = process.platform, home?: string): void {
  for (const e of entriesOf(p.auth?.login, env, platform, home)) if (readLogin(e.l, e.dir)?.access.trim() === key) markDead(e.l, e.dir);
}

/**
 * Refreshes the provider's login file when it is the key that would be used (no saved key, no env key) and its token is about to end.
 * Does nothing for a provider with no `auth.login`. Throws plain words when the login has ended.
 */
export async function freshenFor(p: KeyAuth & { label?: string }, secrets: Secrets, env: NodeJS.ProcessEnv, o: Omit<FreshenOptions, 'dir'> = {}, platform: string = process.platform, home?: string): Promise<void> {
  const k = keyFor(p, secrets, env, platform, home);
  if (k.kind === 'key' && k.source !== LOGIN_SOURCE) return;
  const live = () => entriesOf(p.auth?.login, env, platform, home).filter((e) => readLogin(e.l, e.dir));
  const [first] = live();
  if (!first) return;
  try {
    await freshen(first.l, p.label ?? p.id, { ...o, dir: first.dir });
  } catch (e) {
    // This login has ended. Another one of the provider that still reads (the other app's file) serves the turn instead; only when none does, the words are said.
    if (readLogin(first.l, first.dir) || !live().length) throw e;
    await freshenFor(p, secrets, env, o, platform, home);
  }
}

export function keyStatus(p: KeyAuth, secrets: Secrets, env: NodeJS.ProcessEnv, platform: string = process.platform, home?: string): KeyStatus {
  const k = keyFor(p, secrets, env, platform, home);
  return k.kind === 'key' ? { state: 'set', source: k.source } : { state: k.kind };
}

/** The refusal when text to be saved as a workflow holds a known key. */
export const KEY_IN_WORKFLOW = 'That text contains a saved key, so it was not saved. Keys never go in a playbook.';
export const KEY_IN_SKILL = 'That text contains a saved key, so it was not saved. Keys never go in a skill.';

/** A secret shorter than this is left alone: it would hit ordinary text. */
export const MIN_SECRET = 8;

/** Most RETIRED values a Redactor keeps for the life of the process (see `Redactor`): the oldest retired one is dropped first. */
export const MAX_RETAINED = 1000;
const STAT_EVERY = 250;

/**
 * Most CURRENT values (file and env keys, keys learned since the last refresh, keys in use by a send) a Redactor holds. None of them is ever
 * evicted to make room; past this bound `learn` and `hold` refuse (return false / undefined) and the send that wanted it is refused in plain words.
 */
export const MAX_CURRENT = 10_000;

/** The most text a StreamRedactor holds back while it cannot tell whether the end of it is the start of a key. */
export const MAX_HOLDBACK = 64 * 1024;
/** What replaces held text that grew past MAX_HOLDBACK, or a start of a key that the stream ended on. */
export const HELD_MARKER = '[hidden: text that looked like a key]';

export interface KnownSecret { value: string; name: string }

/** Every value to hide: the secrets file's (named `Reins`) and the value of every env var in `keyEnvNames`, 8 characters or more. */
export function knownSecrets(secrets: Secrets, env: NodeJS.ProcessEnv, keyEnvNames: string[], platform: string = process.platform): KnownSecret[] {
  const out: KnownSecret[] = [];
  // The value as stored and its trimmed form are two secrets, each subject to the minimum on its own: ` abcdefg ` (9 characters) is hidden whole.
  const add = (raw: string, name: string) => {
    for (const value of new Set([raw, raw.trim()])) if (value.length >= MIN_SECRET) out.push({ value, name });
  };
  for (const v of secrets.values()) add(v, 'Reins');
  for (const name of keyEnvNames) {
    const v = envGet(env, name, platform);
    if (v) add(v, name);
  }
  return out;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const jsonEscaped = (s: string) => JSON.stringify(s).slice(1, -1);
const isPlain = (v: object) => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

/**
 * Replaces known secret values with `[key <NAME>]`. The contract is: the values of the secrets file and of the env vars named
 * in `keyEnvNames`, 8 characters or more, in their raw form or their JSON-escaped form (a key inside a JSON string). Other
 * encodings (base64, URL-encoded, hex, `\u` escapes) are not recognised, and a 7-character key is left alone.
 *
 * The matcher is built once and reused for every call (one regex over every secret, longest first). It is rebuilt when
 * `refresh()` is called and when secrets.json changes on disk (one `stat` per call). Whoever writes a key (`setKey`,
 * `clearKey`) calls `refresh()` after, because a same-size rewrite within the file clock's tick would not show in the `stat`.
 * The env is read at construction and on `refresh()`; `keyEnvNames` is asked then too, so a mod installed later is covered
 * after a `refresh()`.
 */
export class Redactor {
  private re: RegExp | undefined;
  /** Variant (raw or JSON-escaped) to the name in its marker; built from the three sets below, lazily. */
  private names = new Map<string, string>();
  private variants: string[] = [];
  private stamp = '';
  private dirty = true;
  // Three sets, all masked. CURRENT: the file and env values at the last refresh, plus values learned since; never evicted while current.
  // HELD: a key a send is using right now (a count); protected until the send's response is read or has failed. RETIRED: values that were
  // current and are not now; bounded at MAX_RETAINED, the one retired first dropped first. Nothing protected is ever evicted.
  private live = new Map<string, string>();
  private held = new Map<string, { name: string; n: number }>();
  private retired = new Map<string, string>();

  /** `logins`: the login files of the installed providers; their tokens are a third source, read here, so a pair another app rotated is hidden too. */
  constructor(private o: { home: string; env: NodeJS.ProcessEnv; keyEnvNames: () => string[]; logins?: () => LoginSpec[]; platform?: string }) {
    this.refresh();
  }

  private loginsAt = -Infinity;
  private loginPaths: string[] = [];

  private stampNow(): string {
    // ponytail: the login files' paths (the provider list and a realpath, seconds per turn on Windows when done on every redact) are worked out
    // once a second; each file is still stat'ed every time, so a pair another app rotates is seen at once. A provider added within that second waits for it.
    const now = Date.now();
    if (now - this.loginsAt >= 1000) {
      this.loginsAt = now;
      this.loginPaths = entriesOf(this.o.logins?.(), this.o.env, this.o.platform ?? process.platform, this.o.home).map((e) => loginPath(e.l, e.dir));
    }
    const logins = this.loginPaths.map((p) => { try { const s = fs.statSync(p); return `${s.ino}:${s.mtimeMs}:${s.ctimeMs}:${s.size}`; } catch { return 'none'; } }).join('|');
    try {
      const s = fs.statSync(secretsFile(this.o.home));
      // An atomic replace gives a new inode (and a new change time) even when size and mtime come out equal.
      return `${s.dev}:${s.ino}:${s.mtimeMs}:${s.ctimeMs}:${s.size}${logins ? `|${logins}` : ''}`;
    } catch { return logins ? `none|${logins}` : 'none'; }
  }

  /**
   * Reads the secrets file and the env again. What they hold is CURRENT; a value that was current and no longer is (deleted or replaced) becomes
   * RETIRED, not forgotten: a request made with it can still be answered (an error that echoes its header) after it left the file. Retired values
   * stay masked until MAX_RETAINED newer ones have been retired. A value a send is using is protected whatever the file says.
   */
  refresh() {
    this.stamp = this.stampNow();
    const next = new Map<string, string>();
    const known = knownSecrets(readSecrets(this.o.home), this.o.env, this.o.keyEnvNames(), this.o.platform);
    for (const e of entriesOf(this.o.logins?.(), this.o.env, this.o.platform ?? process.platform, this.o.home)) {
      const pair = readFilePair(e.l, e.dir);
      for (const v of pair ? [pair.access, pair.refresh] : []) if (v.length >= MIN_SECRET) known.push({ value: v, name: LOGIN_SOURCE });
    }
    for (const s of known) if (!next.has(s.value)) next.set(s.value, s.name);
    for (const v of next.keys()) this.retired.delete(v);
    for (const [v, name] of this.live) if (!next.has(v)) this.retire(v, name);
    this.live = next;
    this.dirty = true;
  }

  private retire(value: string, name: string) {
    if (this.held.has(value)) return; // released later, then retired
    this.retired.delete(value);
    this.retired.set(value, name);
    while (this.retired.size > MAX_RETAINED) this.retired.delete(this.retired.keys().next().value!);
  }

  private room(value: string): boolean {
    return this.live.has(value) || this.held.has(value) || this.live.size + this.held.size < MAX_CURRENT;
  }

  /**
   * Masks this value from now on, as a CURRENT value until the next refresh (then it is retired if the file and env do not hold it). Values under
   * MIN_SECRET are left alone. Returns false, and learns nothing, when MAX_CURRENT values are already protected.
   */
  learn = (value: string, name: string): boolean => {
    const vs = [...new Set([value, value.trim()])].filter((v) => v.length >= MIN_SECRET);
    if (!vs.every((v) => this.room(v))) return false;
    for (const v of vs) if (!this.live.has(v)) { this.retired.delete(v); this.live.set(v, name); }
    this.dirty = true;
    return true;
  };

  /**
   * Protects the key a send is about to attach until the send is over: the returned function releases it (call it when the response is read or
   * has failed; calling it twice does nothing). While held the value is masked and cannot be evicted. Undefined = no room (MAX_CURRENT values
   * are protected); the send must not go. A value under MIN_SECRET gets a function that does nothing.
   */
  hold = (value: string, name: string): (() => void) | undefined => {
    const vs = [...new Set([value, value.trim()])].filter((v) => v.length >= MIN_SECRET);
    if (!vs.every((v) => this.room(v))) return undefined;
    for (const v of vs) {
      this.retired.delete(v);
      const h = this.held.get(v);
      if (h) h.n++;
      else this.held.set(v, { name, n: 1 });
    }
    this.dirty = true;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      for (const v of vs) {
        const h = this.held.get(v);
        if (!h || --h.n > 0) continue;
        this.held.delete(v);
        if (!this.live.has(v)) this.retire(v, h.name);
      }
      this.dirty = true;
    };
  };

  private rebuild() {
    this.dirty = false;
    const names = new Map<string, string>();
    const add = (value: string, name: string) => {
      for (const v of [value, jsonEscaped(value)]) if (!names.has(v)) names.set(v, name); // first seen, first named
    };
    for (const [v, name] of this.live) add(v, name);
    for (const [v, h] of this.held) add(v, h.name);
    for (const [v, name] of this.retired) add(v, name);
    if (names.size !== this.names.size || [...names].some(([v, name]) => this.names.get(v) !== name)) this.made++;
    this.names = names;
    // Longest first: at one position the regex takes the first alternative that matches, so a secret that contains another is removed whole.
    this.variants = [...names.keys()].sort((a, b) => b.length - a.length);
    this.re = names.size ? new RegExp(this.variants.map(escapeRegExp).join('|'), 'g') : undefined;
  }

  private checkedAt = -Infinity;
  /** Looks at the secrets file, at most 4 times a second (W49 F1: a turn start calls this thousands of times, and the stats were 1.1 s of a frozen server on Windows). `refresh()` after a write of ours is at once. ponytail: a key another app rotates is masked within 250 ms; lower STAT_EVERY if that is too slow. */
  private fresh() {
    const now = Date.now();
    if (now - this.checkedAt >= STAT_EVERY) {
      this.checkedAt = now;
      if (this.stampNow() !== this.stamp) this.refresh();
    }
    if (this.dirty) this.rebuild();
  }

  /**
   * Every occurrence of every variant, overlapping ones included, as [start, end, variant index] sorted by start then index (the variants
   * are sorted longest first, so a lower index is a longer or earlier one). Cost: one native `indexOf` pass per variant, O(V * L) for V
   * variants and L characters, plus a sort of the K occurrences found. Callers run it only after the single regex has found a match.
   */
  private occurrences(text: string): Array<[number, number, number]> {
    const hits: Array<[number, number, number]> = [];
    this.variants.forEach((v, vi) => {
      for (let i = text.indexOf(v); i >= 0; i = text.indexOf(v, i + 1)) hits.push([i, i + v.length, vi]);
    });
    return hits.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  }

  /**
   * Replaces the UNION of all matches: the ranges of every occurrence are merged where they overlap, and each merged range becomes one marker,
   * the one of the longest (then first) variant in it. A single regex pass would take one of two overlapping secrets and leave the rest of the other.
   * The regex runs first as a cheap test: when no variant occurs at all, the text is returned as it is.
   */
  private sub(text: string): string {
    if (!this.re || text.search(this.re) < 0) return text;
    let out = '';
    let at = 0;
    let start = -1;
    let end = -1;
    let best = 0;
    const flush = () => {
      if (end < 0) return;
      out += `${text.slice(at, start)}[key ${this.names.get(this.variants[best])}]`;
      at = end;
    };
    for (const [s, e, vi] of this.occurrences(text)) {
      if (end >= 0 && s < end) {
        end = Math.max(end, e);
        best = Math.min(best, vi);
      } else {
        flush();
        start = s;
        end = e;
        best = vi;
      }
    }
    flush();
    return out + text.slice(at);
  }

  private made = 0;
  /** Another number when what is masked, or its marker, changed. A text redacted at one version needs no second pass while the number stays. */
  version = (): number => {
    this.fresh();
    return this.made;
  };

  // Arrow properties, so a caller can pass `redactor.redact` around without binding it.
  redact = (text: string): string => {
    this.fresh();
    return this.sub(text);
  };

  /**
   * The same value with every string (and every object key) redacted. Arrays and plain objects keep their shape; numbers, booleans
   * and null are left as they are (a key that is a bare JSON number is not recognised).
   */
  redactJson = <T>(value: T): T => {
    this.fresh();
    return this.re ? (this.walk(value) as T) : value;
  };

  private walk(v: unknown): unknown {
    if (typeof v === 'string') return this.sub(v);
    if (Array.isArray(v)) return v.map((x) => this.walk(x));
    if (v !== null && typeof v === 'object') {
      if (isPlain(v) && typeof (v as { toJSON?: unknown }).toJSON !== 'function') {
        // fromEntries defines own properties, so a key `__proto__` stays a key.
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [this.sub(k), this.walk(x)]));
      }
      // A class instance, a Date, a Buffer, an object with toJSON: what gets written is its JSON form, so that is what is checked.
      // One that holds no secret is returned as it is.
      // ponytail: a circular plain object overflows the stack here (a RangeError); a circular class instance is a TypeError from stringify.
      const json = JSON.stringify(v);
      if (json === undefined || json.search(this.re!) < 0) return v;
      return this.walk(JSON.parse(json));
    }
    return v;
  }

  /** True when `text` holds a known secret (raw or JSON-escaped). */
  has = (text: string): boolean => {
    this.fresh();
    return this.re !== undefined && text.search(this.re) >= 0;
  };

  /**
   * How much of the start of `text` can be written out now: all of it, except the longest end of it that could be the start of a
   * known secret (a proper prefix of one), and any whole secret that reaches into that end. Used by `StreamRedactor`.
   */
  safeLength = (text: string): number => {
    this.fresh();
    if (!this.re) return text.length;
    let hold = 0;
    for (const v of this.variants) {
      for (let k = Math.min(v.length - 1, text.length); k > hold; k--) {
        if (text.endsWith(v.slice(0, k))) {
          hold = k;
          break;
        }
      }
    }
    let at = text.length - hold;
    if (hold) {
      // Any occurrence, overlapping ones too, that starts before the cut and reaches past it moves the cut to its start; that can bring another into reach.
      // One pass from the last start to the first is exact (a hit that starts at or after the cut can never straddle a cut that only moves back)
      // and linear; repeated passes over the list were quadratic for periodic text.
      const hits = this.occurrences(text);
      for (let i = hits.length - 1; i >= 0; i--) {
        const [s, e] = hits[i]!;
        if (s < at && e > at) at = s;
      }
    }
    return at;
  };
}

/**
 * `text` redacted as a whole, then cut to `max` characters. The cut comes after the redaction, and it never leaves an end that could be
 * the start of a known secret (`safeLength`), so no half key is shown. Use it for every error text that is cut to a display length.
 */
export function redactCut(r: Pick<Redactor, 'redact' | 'safeLength'>, text: string, max?: number): string {
  const red = r.redact(text);
  // The guard runs on every result, cut or not: a text that ends on the start of a key is not shown with that end. (A message that merely
  // ends in the first character of a key loses that last character; that is the price of the guard.)
  const head = max === undefined ? red : red.slice(0, Math.max(0, max));
  return head.slice(0, r.safeLength(head));
}

/**
 * Redacts a stream that arrives in pieces (command output): a key split across any number of chunks is still found. `push` returns the
 * text that is safe to write now; only the end of the pending text that could be the start of a known secret is held back, so ordinary
 * output is not delayed. `end` writes what is left, except an end that is the start of a known key, however short
 * (a half key that never completed): that is replaced by HELD_MARKER. What is held never exceeds MAX_HOLDBACK characters (see `push`).
 * Used for command output: the loop's shell tool (`host.redactStream`) and workflow commands. The API agent loop uses
 * it for the text shown while a reply is written (W66). What it saves (text, thinking, tool inputs) is joined into whole messages first and redacted
 * whole (the host's `redactAll`).
 */
export class StreamRedactor {
  private pending = '';

  constructor(private r: Pick<Redactor, 'redact' | 'safeLength'>) {}

  push(chunk: string): string {
    this.pending += chunk;
    const at = this.r.safeLength(this.pending);
    const head = this.pending.slice(0, at);
    this.pending = this.pending.slice(at);
    // Text such as a long run of one letter against a key made of it can never be told apart from a key's start. The hold is bounded: past
    // MAX_HOLDBACK the held text is replaced whole by a marker and the hold starts empty, so nothing unredacted leaves and memory stays bounded.
    if (this.pending.length > MAX_HOLDBACK) {
      this.pending = '';
      return this.r.redact(head) + HELD_MARKER;
    }
    return this.r.redact(head);
  }

  end(): string {
    const red = this.r.redact(this.pending);
    this.pending = '';
    const at = this.r.safeLength(red);
    // Every nonempty held end is hidden, however short: it is the start of a known key. (An output that ends exactly on such a start, with no
    // newline after it, shows the marker in its place; a line ends with a newline in ordinary output, which is never held.)
    return at < red.length ? red.slice(0, at) + HELD_MARKER : red;
  }
}

/** The env a child process gets: `env` minus every name in `installedKeyEnvNames` and every `REINS_*` var. No secrets-file key is added. */
export function childEnv(env: NodeJS.ProcessEnv, installedKeyEnvNames: string[], platform: string = process.platform): NodeJS.ProcessEnv {
  const drop = new Set(installedKeyEnvNames.map((n) => envName(n, platform)));
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    const name = envName(k, platform);
    if (drop.has(name) || name.startsWith('REINS_')) continue;
    out[k] = v;
  }
  return out;
}
