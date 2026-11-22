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
const DEAD = /invalid_grant|invalid_token|refresh_token_reused/;

/** The login file as a path: `~` expanded, the folder replaced by `dir` (the value of `dirEnv`) when given, symlinks resolved so a link is written through. */
export function loginPath(login: LoginSpec, dir: string | undefined): string {
  const p = login.path.startsWith('~') ? path.join(os.homedir(), login.path.slice(1)) : login.path;
  const abs = dir ? path.join(dir, path.basename(p)) : path.resolve(p);
  try { return fs.realpathSync(abs); } catch { return abs; }
}

/** What the file holds: the pair under `at`, or undefined. Never throws. */
export function readFilePair(login: LoginSpec, dir: string | undefined): Pair | undefined {
  try {
    const o = (JSON.parse(fs.readFileSync(loginPath(login, dir), 'utf8')) as Record<string, Record<string, unknown> | undefined>)[login.at];
    if (typeof o?.accessToken !== 'string' || o.accessToken === '' || typeof o.refreshToken !== 'string' || typeof o.expiresAt !== 'number') return undefined;
    return { access: o.accessToken, refresh: o.refreshToken, expires: o.expiresAt };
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

/** One rewrite of the file: the three fields under `at` replaced, every other field kept (`scopes` most of all). */
function save(login: LoginSpec, file: string, p: Pair, write: (f: string, t: string) => void) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
  raw[login.at] = { ...raw[login.at], accessToken: p.access, refreshToken: p.refresh, expiresAt: p.expires };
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
    const text = res.status === 400 || res.status === 401 ? await res.text().catch(() => '') : '';
    if (DEAD.test(text)) {
      if (adopt(held)) return;
      dead.set(file, loginStamp(login, o.dir));
      throw new Error(`Your ${label} login has ended. Log in again in the app it came from, or set the key by hand.`);
    }
    if (stillValid) return;
    throw new Error(`Could not refresh your ${label} login (status ${res.status}). Try again.`);
  };
  // Started on the next tick, so another process's write between the decision and the post is seen by `adopt`.
  const p = Promise.resolve().then(work).finally(() => inflight.delete(file));
  inflight.set(file, p);
  return p;
}
