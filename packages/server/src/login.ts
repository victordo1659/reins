import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { replaceFile } from './loop/fileio.js';
import type { LoginSpec } from './mods/types.js';

/** The `source` a key from a login file carries (`keyFor`, a redaction marker). */
export const LOGIN_SOURCE = 'login file';

export interface Pair { access: string; refresh: string; expires: number }

/** Refresh when less than this is left on the token. */
const SOON_MS = 5 * 60_000;
/** A token another process wrote is adopted only if it has more than this left. */
const ADOPT_MS = 60_000;
const DEAD = /invalid_grant|invalid_token|refresh_token_reused|refresh_token_expired|refresh_token_invalidated/;

/** The claims of a JWT (the second part, base64url JSON), or undefined for anything else. Never throws. */
export function jwtClaims(token: string): Record<string, unknown> | undefined {
  try {
    const part = token.split('.')[1];
    const c: unknown = part ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) : undefined;
    return typeof c === 'object' && c !== null && !Array.isArray(c) ? (c as Record<string, unknown>) : undefined;
  } catch { return undefined; }
}

const namesOf = (login: LoginSpec) => ({ access: login.names?.access ?? 'accessToken', refresh: login.names?.refresh ?? 'refreshToken', expires: login.names ? login.names.expires : 'expiresAt' });

/** A path that names a file outside the Reins folder: `~/...` or an absolute one. Any other path is a login made in Reins. */
export const FAR_PATH = /^(~\/|\/|[A-Za-z]:[\\/])/;
/** Where the logins made in Reins live. The one place a relative `path` is resolved. */
export const ownDir = (home: string) => path.join(home, 'logins');
export const isOwn = (login: LoginSpec) => !FAR_PATH.test(login.path);

/** The user's home as `env` names it (not the process's own), or undefined: an env with no home (a test's `{}`) reads no file of the machine. */
export const envHome = (env: NodeJS.ProcessEnv): string | undefined => (process.platform === 'win32' ? env.USERPROFILE ?? env.HOME : env.HOME ?? env.USERPROFILE)?.trim() || undefined;

/** The login file as a path: `~` expanded, the folder replaced by `dir` (the value of `dirEnv`) when given, symlinks resolved so a link is written through. */
export function loginPath(login: LoginSpec, dir: string | undefined, home: string = os.homedir()): string {
  const p = login.path.startsWith('~') ? path.join(home, login.path.slice(1)) : login.path;
  const abs = dir ? path.join(dir, path.basename(p)) : path.resolve(p);
  try { return fs.realpathSync(abs); } catch { return abs; }
}

/** What the file holds: the pair under `at`, or undefined. Never throws. */
export function readFilePair(login: LoginSpec, dir: string | undefined): Pair | undefined {
  try {
    const o = (JSON.parse(fs.readFileSync(loginPath(login, dir), 'utf8')) as Record<string, Record<string, unknown> | undefined>)[login.at];
    const n = namesOf(login);
    const access = o?.[n.access];
    const refresh = o?.[n.refresh];
    if (typeof access !== 'string' || access === '' || typeof refresh !== 'string') return undefined;
    const stored = n.expires ? o?.[n.expires] : undefined;
    const exp = n.expires ? undefined : jwtClaims(access)?.exp;
    const expires = n.expires ? stored : typeof exp === 'number' ? exp * 1000 : undefined;
    return typeof expires === 'number' ? { access, refresh, expires } : undefined;
  } catch { return undefined; }
}

/** The file's change stamp (size and times), so a login marked dead reads again once the file is rewritten. */
export function loginStamp(login: LoginSpec, dir: string | undefined): string {
  try {
    const s = fs.statSync(loginPath(login, dir));
    return `${s.ino}:${s.mtimeMs}:${s.ctimeMs}:${s.size}`;
  } catch { return 'none'; }
}

// Per file path, for the life of the process.
const kept = new Map<string, Pair>(); // a refreshed pair that could not be written yet
const dead = new Map<string, string>(); // path to the stamp of the file when its grant was found dead
const inflight = new Map<string, Promise<void>>();
const told = new Set<string>(); // paths whose save failure was already said

/** The login reads as missing until its file is rewritten: its grant is dead (a refresh was refused, or the API answered 401 to its token). */
export function markDead(login: LoginSpec, dir: string | undefined): void {
  dead.set(loginPath(login, dir), loginStamp(login, dir));
}

/** The pair to use: the one held after a failed write unless the file has a newer one; nothing when the login is dead and the file has not changed since. */
export function readLogin(login: LoginSpec, dir: string | undefined): Pair | undefined {
  const at = loginPath(login, dir);
  if (dead.get(at) === loginStamp(login, dir)) return undefined;
  const file = readFilePair(login, dir);
  const mem = kept.get(at);
  if (mem && (!file || file.access === mem.access || file.expires <= mem.expires)) return mem;
  if (mem) kept.delete(at); // the file moved on (another app refreshed): its pair wins
  return file;
}

export interface FreshenOptions {
  dir?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Says one thing to the user. */
  note?: (text: string) => void;
  /** Writes the file; the atomic replace by default. */
  write?: (file: string, text: string) => void;
}

/** One rewrite of the file: the fields under `at` replaced (the expiry only where the file stores one), every other field kept (`scopes` most of all). */
function save(login: LoginSpec, file: string, p: Pair, write: (f: string, t: string) => void) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
  const n = namesOf(login);
  raw[login.at] = { ...raw[login.at], [n.access]: p.access, [n.refresh]: p.refresh, ...(n.expires ? { [n.expires]: p.expires } : {}) };
  write(file, JSON.stringify(raw));
}

/**
 * Makes sure the login file holds a token with more than 5 minutes left, refreshing it when not. One refresh at a time per file. A refresh spends
 * the old refresh token, so the new pair is written back (the app that made the login and Reins then share one live pair); and before posting, and after a dead
 * answer, the file is read again: a newer access token another process wrote is used instead (no post).
 */
export function freshen(login: LoginSpec, label: string, o: FreshenOptions = {}): Promise<void> {
  const now = o.now ?? Date.now;
  const file = loginPath(login, o.dir);
  const write = o.write ?? replaceFile;
  const held = readLogin(login, o.dir);
  if (!held) return Promise.resolve();
  const saveFailed = () => {
    if (told.has(file)) return;
    told.add(file);
    o.note?.(`Reins refreshed your login but could not save it to ${file}. The app it came from may ask you to log in again.`);
  };
  // A pair held since a failed write is saved first.
  const mem = kept.get(file);
  if (mem === held) {
    try { save(login, file, mem, write); kept.delete(file); told.delete(file); } catch { saveFailed(); }
  }
  if (held.expires - now() > SOON_MS) return Promise.resolve();
  const going = inflight.get(file);
  if (going) return going;
  // The adopt rule: re-read; a different access token with time left is the other app's own refresh.
  const adopt = (from: Pair) => {
    const f = readFilePair(login, o.dir);
    return f !== undefined && f.access !== from.access && f.expires - now() > ADOPT_MS;
  };
  const work = async () => {
    if (adopt(held)) return;
    const stillValid = held.expires > now();
    let res: Response;
    try {
      res = await (o.fetch ?? fetch)(login.refresh.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        // Its own headers only: the manifest's are for the messages call, and the token host refuses some user agents.
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'axios/1.7.9' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: held.refresh, client_id: login.refresh.clientId }).toString(),
      });
    } catch {
      if (stillValid) return;
      throw new Error(`Could not reach the server to refresh your ${label} login. Try again.`);
    }
    if (res.status === 200) {
      const a = (await res.json().catch(() => ({}))) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
      if (typeof a.access_token === 'string' && a.access_token !== '') {
        const next: Pair = {
          access: a.access_token,
          refresh: typeof a.refresh_token === 'string' && a.refresh_token !== '' ? a.refresh_token : held.refresh,
          expires: now() + (typeof a.expires_in === 'number' ? a.expires_in : 3600) * 1000,
        };
        try { save(login, file, next, write); } catch { kept.set(file, next); saveFailed(); }
        return;
      }
    }
    const text = res.status === 400 ? await res.text().catch(() => '') : '';
    // A 401 or 403 from the token address is a dead login whatever the body; a 400 only with one of the words.
    if (res.status === 401 || res.status === 403 || DEAD.test(text)) {
      if (adopt(held)) return;
      markDead(login, o.dir);
      throw new Error(`Your ${label} login has ended. Log in again: Settings > Providers, or reins login.`);
    }
    if (stillValid) return;
    throw new Error(`Could not refresh your ${label} login (status ${res.status}). Try again.`);
  };
  // Started on the next tick, so another process's write between the decision and the post is seen by `adopt`.
  const p = Promise.resolve().then(work).finally(() => inflight.delete(file));
  inflight.set(file, p);
  return p;
}

/** What `endLogin` needs from `beginLogin`: kept by the caller until the person pastes the code. */
export interface PendingLogin { verifier: string; state: string }

/** The first half of a login made in Reins (OAuth with PKCE): the address to open, and the secrets to keep until the code comes back. */
export function beginLogin(login: LoginSpec): PendingLogin & { url: string } {
  const a = login.authorize;
  if (!a) throw new Error('This provider cannot log in from Reins.');
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const u = new URL(a.url);
  const q = {
    ...a.query, client_id: login.refresh.clientId, response_type: 'code', redirect_uri: a.redirect, scope: a.scope,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state,
  };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return { url: u.href, verifier, state };
}

/**
 * The second half: the person pastes `code#state` from the page, or the address the browser landed on. The state must be the one `beginLogin` made; the code is traded for a pair at the
 * token address (JSON, or a form when `authorize.form`) and written under `at` in the Reins folder. A refresh of the old grant still in flight
 * is awaited first, so its late write cannot cover the new login. Throws plain words.
 */
export async function endLogin(login: LoginSpec, home: string, pasted: string, pending: PendingLogin, o: { fetch?: typeof fetch; now?: () => number } = {}): Promise<void> {
  const a = login.authorize;
  if (!a) throw new Error('This provider cannot log in from Reins.');
  const text = pasted.trim();
  // The address the browser landed on (`?code=...&state=...`), or the `code#state` the page shows.
  let q: URLSearchParams | undefined;
  try { q = /^https?:$/.test(new URL(text).protocol) ? new URL(text).searchParams : undefined; } catch { /* not an address */ }
  const denied = q?.get('error');
  if (denied) throw new Error(`The login was not allowed (${denied.slice(0, 60)}). Press Log in again.`);
  const cut = text.indexOf('#');
  const code = q ? q.get('code') ?? '' : cut < 0 ? text : text.slice(0, cut);
  const state = q ? q.get('state') : cut < 0 ? undefined : text.slice(cut + 1);
  if (code === '' || state !== pending.state) throw new Error('That code is from another login. Press Log in again.');
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(login.refresh.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': a.form ? 'application/x-www-form-urlencoded' : 'application/json', 'user-agent': 'axios/1.7.9' },
      body: a.form
        ? new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: a.redirect, client_id: login.refresh.clientId, code_verifier: pending.verifier }).toString()
        : JSON.stringify({ grant_type: 'authorization_code', client_id: login.refresh.clientId, code, state: pending.state, redirect_uri: a.redirect, code_verifier: pending.verifier }),
    });
  } catch {
    throw new Error('Could not reach the server to log in. Try again.');
  }
  const t = (res.status === 200 ? await res.json().catch(() => ({})) : {}) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown };
  if (typeof t.access_token !== 'string' || t.access_token === '' || typeof t.refresh_token !== 'string' || t.refresh_token === '') {
    throw new Error(`That code was not accepted (status ${res.status}). Press Log in again.`);
  }
  const dir = ownDir(home);
  const file = loginPath(login, dir);
  await inflight.get(file)?.catch(() => undefined);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, '', { mode: 0o600, flag: 'a' }); // replaceFile keeps the mode of the file it replaces: a new one starts private
  const n = namesOf(login);
  replaceFile(file, JSON.stringify({
    [login.at]: {
      [n.access]: t.access_token, [n.refresh]: t.refresh_token,
      ...(n.expires ? { [n.expires]: (o.now ?? Date.now)() + (typeof t.expires_in === 'number' ? t.expires_in : 3600) * 1000 } : {}),
      scopes: typeof t.scope === 'string' ? t.scope.split(' ').filter(Boolean) : [],
    },
  }));
}
