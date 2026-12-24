import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { freshen, loginPath, readLogin } from '../src/login.js';
import { freshenFor, keyFor, Redactor } from '../src/secrets.js';
import type { LoginSpec } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const NOW = 1_700_000_000_000;
const spec = (over: Partial<LoginSpec> = {}): LoginSpec => ({
  path: '~/.claude/.credentials.json', dirEnv: 'LOGIN_DIR', at: 'oauth',
  refresh: { url: 'https://auth.example.test/v1/oauth/token', clientId: 'client-1' }, ...over,
});

let h: ReturnType<typeof tempHome>;
let file: string;
beforeEach(() => {
  h = tempHome();
  file = path.join(h.home, 'creds.json');
});
afterEach(() => h.cleanup());

const put = (o: Record<string, unknown> = {}, f = file) =>
  fs.writeFileSync(f, JSON.stringify({ other: 1, oauth: { accessToken: 'acc-old-0001', refreshToken: 'ref-old-0001', expiresAt: NOW - 1000, scopes: ['user:inference'], ...o } }));
const get = (f = file) => JSON.parse(fs.readFileSync(f, 'utf8')) as { other: number; oauth: Record<string, unknown> };
const fileSpec = (over: Partial<LoginSpec> = {}) => spec({ path: file, ...over });

interface Call { url: string; init: RequestInit }
/** A token endpoint that answers in order and records what it was asked. */
const endpoint = (...answers: Array<{ status?: number; body: unknown }>) => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)]!;
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
};
const OK = { body: { access_token: 'acc-new-0002', refresh_token: 'ref-new-0002', expires_in: 7200 } };
const run = (l: LoginSpec, fetchFn: typeof fetch, extra: Partial<Parameters<typeof freshen>[2]> = {}) =>
  freshen(l, 'Claude', { fetch: fetchFn, now: () => NOW, ...extra });

describe('login file: path and read', () => {
  it('dirEnv moves the folder and the file name stays', () => {
    expect(loginPath(spec({ path: '/a/b/.credentials.json' }), '/x/y')).toBe(path.join('/x/y', '.credentials.json'));
    expect(loginPath(spec({ path: '/a/b/.credentials.json' }), undefined)).toBe(path.resolve('/a/b/.credentials.json'));
  });

  it('reads the pair under `at`, and nothing from a broken or missing file', () => {
    put({ expiresAt: NOW + 5 });
    expect(readLogin(fileSpec(), undefined)).toEqual({ access: 'acc-old-0001', refresh: 'ref-old-0001', expires: NOW + 5 });
    fs.writeFileSync(file, '{ not json');
    expect(readLogin(fileSpec(), undefined)).toBeUndefined();
    expect(readLogin(fileSpec({ path: path.join(h.home, 'nope.json') }), undefined)).toBeUndefined();
  });
});

describe('freshen', () => {
  it('does nothing while the token has more than 5 minutes left', async () => {
    put({ expiresAt: NOW + 6 * 60_000 });
    const e = endpoint(OK);
    await run(fileSpec(), e.fetchFn);
    expect(e.calls).toEqual([]);
  });

  it('does nothing when a saved key or an env key exists', async () => {
    put();
    const e = endpoint(OK);
    const m = { id: 'p', label: 'Claude', auth: { style: 'bearer', keyEnv: ['P_TOKEN'], login: fileSpec() } };
    await freshenFor(m, new Map([['p', 'saved-key-0001']]), {}, { fetch: e.fetchFn, now: () => NOW });
    await freshenFor(m, new Map(), { P_TOKEN: 'env-key-00001' }, { fetch: e.fetchFn, now: () => NOW });
    expect(e.calls).toEqual([]);
    await freshenFor(m, new Map(), {}, { fetch: e.fetchFn, now: () => NOW });
    expect(e.calls).toHaveLength(1);
  });

  it('adopts a newer access token Claude Code wrote meanwhile, and posts nothing', async () => {
    put();
    const e = endpoint(OK);
    const p = run(fileSpec(), e.fetchFn);
    put({ accessToken: 'acc-other-9', expiresAt: NOW + 3_600_000 }); // another process refreshed before our post
    await p;
    expect(e.calls).toEqual([]);
    expect(readLogin(fileSpec(), undefined)?.access).toBe('acc-other-9');
  });

  it('posts form-urlencoded, with its own user-agent and none of the manifest headers', async () => {
    put();
    const e = endpoint(OK);
    await run(fileSpec(), e.fetchFn);
    const { url, init } = e.calls[0]!;
    expect(url).toBe('https://auth.example.test/v1/oauth/token');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'axios/1.7.9' });
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({ grant_type: 'refresh_token', refresh_token: 'ref-old-0001', client_id: 'client-1' });
  });

  it('writes the new pair back, keeps scopes and every other field', async () => {
    put();
    await run(fileSpec(), endpoint(OK).fetchFn);
    const f = get();
    expect(f.other).toBe(1);
    expect(f.oauth).toEqual({ accessToken: 'acc-new-0002', refreshToken: 'ref-new-0002', expiresAt: NOW + 7_200_000, scopes: ['user:inference'] });
    expect(fs.readdirSync(h.home).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('expires_in absent means 3600 s; no refresh_token keeps the old one', async () => {
    put();
    await run(fileSpec(), endpoint({ body: { access_token: 'acc-new-0002' } }).fetchFn);
    expect(get().oauth).toMatchObject({ accessToken: 'acc-new-0002', refreshToken: 'ref-old-0001', expiresAt: NOW + 3_600_000 });
  });

  it('a symlinked file stays a link and the target gets the new pair', async () => {
    const real = path.join(h.home, 'real.json');
    put({}, real);
    try { fs.symlinkSync(real, file); } catch { return; } // no right to make a link here
    await run(fileSpec(), endpoint(OK).fetchFn);
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(get(real).oauth.accessToken).toBe('acc-new-0002');
  });

  it('a write that fails keeps the pair in memory, notes once, and retries the write next time', async () => {
    put();
    const notes: string[] = [];
    let fail = true;
    const write = (p: string, text: string) => { if (fail) throw new Error('EPERM'); fs.writeFileSync(p, text); };
    const l = fileSpec();
    await run(l, endpoint(OK).fetchFn, { note: (t) => notes.push(t), write });
    expect(get().oauth.accessToken).toBe('acc-old-0001'); // not saved
    expect(readLogin(l, undefined)?.access).toBe('acc-new-0002'); // but in use
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('could not save');
    expect(notes[0]).toContain('creds.json');
    await run(l, endpoint(OK).fetchFn, { note: (t) => notes.push(t), write }); // retry still fails: no second note
    expect(notes).toHaveLength(1);
    fail = false;
    const e = endpoint(OK);
    await run(l, e.fetchFn, { write });
    expect(e.calls).toEqual([]); // no second refresh: the held pair is fresh
    expect(get().oauth.accessToken).toBe('acc-new-0002'); // the retry saved it
  });

  it('one refresh in flight per file', async () => {
    put();
    const e = endpoint(OK);
    await Promise.all([run(fileSpec(), e.fetchFn), run(fileSpec(), e.fetchFn), run(fileSpec(), e.fetchFn)]);
    expect(e.calls).toHaveLength(1);
  });

  it('refresh_token_reused, then adopting the pair Claude Code wrote, recovers', async () => {
    put();
    const e = endpoint({ status: 400, body: { error: 'refresh_token_reused' } });
    const fetchFn: typeof fetch = async (u, i) => {
      put({ accessToken: 'acc-cc-0003', refreshToken: 'ref-cc-0003', expiresAt: NOW + 3_600_000 }); // the rival's write lands during our post
      return e.fetchFn(u, i);
    };
    await run(fileSpec(), fetchFn);
    expect(readLogin(fileSpec(), undefined)?.access).toBe('acc-cc-0003');
  });

  it('a dead grant with nothing to adopt says so in words and the login reads missing', async () => {
    put();
    const l = fileSpec();
    const e = endpoint({ status: 401, body: { error: 'invalid_token' } });
    await expect(run(l, e.fetchFn)).rejects.toThrow(/Your Claude login has ended.*Log in again/);
    expect(readLogin(l, undefined)).toBeUndefined();
    put({ accessToken: 'acc-fresh-004', expiresAt: NOW + 3_600_000 }); // the file changes: it reads again
    expect(readLogin(l, undefined)?.access).toBe('acc-fresh-004');
  });
});

describe('keyFor: the login file is the third source', () => {
  const auth = (l: LoginSpec) => ({ id: 'p', auth: { style: 'bearer', keyEnv: ['P_TOKEN'], login: l } });

  it('saved key, then env, then the file', () => {
    put({ expiresAt: NOW + 3_600_000 });
    const p = auth(fileSpec());
    expect(keyFor(p, new Map([['p', 'saved-key-0001']]), { P_TOKEN: 'env-key-00001' })).toMatchObject({ key: 'saved-key-0001', source: 'Reins' });
    expect(keyFor(p, new Map(), { P_TOKEN: 'env-key-00001' })).toMatchObject({ key: 'env-key-00001', source: 'P_TOKEN' });
    expect(keyFor(p, new Map(), {})).toEqual({ kind: 'key', key: 'acc-old-0001', source: 'login file' });
    fs.rmSync(file);
    expect(keyFor(p, new Map(), {})).toEqual({ kind: 'missing' });
  });
});

describe('Redactor reads the login file itself', () => {
  it('hides both tokens, also (within 250 ms) after the file is rewritten the way Claude Code does', async () => {
    put();
    const l = fileSpec();
    const r = new Redactor({ home: h.home, env: {}, keyEnvNames: () => [], logins: () => [l] });
    expect(r.redact('a acc-old-0001 b ref-old-0001')).toBe('a [key login file] b [key login file]');
    put({ accessToken: 'acc-cc-rotated', refreshToken: 'ref-cc-rotated' });
    await new Promise((done) => setTimeout(done, 300));   // the files are looked at 4 times a second (STAT_EVERY, W49 F1)
    expect(r.redact('x acc-cc-rotated y ref-cc-rotated')).toBe('x [key login file] y [key login file]');
  });
});

// W21 T1: another file shape (Codex's `tokens` object, no expiry field), and a dead login told as dead.
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'none' })}.${b64(claims)}.sig`;
const NAMES = { access: 'access_token', refresh: 'refresh_token' };
const codexSpec = (over: Partial<LoginSpec> = {}) => fileSpec({ at: 'tokens', names: NAMES, ...over });
const putCodex = (access: string, extra: Record<string, unknown> = {}) =>
  fs.writeFileSync(file, JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: 'id-tok-0001', access_token: access, refresh_token: 'ref-old-0001', account_id: 'acct-1', ...extra }, last_refresh: 'then' }));
const expSec = (ms: number) => Math.floor(ms / 1000);

describe('login file with its own field names', () => {
  it('reads the pair under `names`, the expiry from the JWT exp (seconds) times 1000', () => {
    const access = jwt({ exp: expSec(NOW) + 600 });
    putCodex(access);
    expect(readLogin(codexSpec(), undefined)).toEqual({ access, refresh: 'ref-old-0001', expires: (expSec(NOW) + 600) * 1000 });
  });

  it('an access token that is not a JWT, or has no exp, reads as missing', () => {
    putCodex('not-a-jwt-token');
    expect(readLogin(codexSpec(), undefined)).toBeUndefined();
    putCodex(jwt({ sub: 'x' }));
    expect(readLogin(codexSpec(), undefined)).toBeUndefined();
  });

  it('names.expires reads a stored expiry instead', () => {
    fs.writeFileSync(file, JSON.stringify({ tokens: { a: 'acc-old-0001', r: 'ref-old-0001', e: NOW + 5 } }));
    expect(readLogin(codexSpec({ names: { access: 'a', refresh: 'r', expires: 'e' } }), undefined)).toEqual({ access: 'acc-old-0001', refresh: 'ref-old-0001', expires: NOW + 5 });
  });

  it('a refresh writes the new tokens under the names and keeps every other field (the id token untouched)', async () => {
    putCodex(jwt({ exp: expSec(NOW) - 1 }));
    const next = jwt({ exp: expSec(NOW) + 7200 });
    await run(codexSpec(), endpoint({ body: { access_token: next, refresh_token: 'ref-new-0002', id_token: 'id-from-server', expires_in: 7200 } }).fetchFn);
    const f = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(f).toEqual({
      auth_mode: 'chatgpt', last_refresh: 'then',
      tokens: { id_token: 'id-tok-0001', access_token: next, refresh_token: 'ref-new-0002', account_id: 'acct-1' },
    });
    expect(readLogin(codexSpec(), undefined)?.expires).toBe((expSec(NOW) + 7200) * 1000);
  });
});

describe('a login that has ended', () => {
  it.each([401, 403])('a %i from the token address is dead whatever the body', async (status) => {
    put();
    const l = fileSpec();
    await expect(run(l, endpoint({ status, body: { error: 'something_new' } }).fetchFn)).rejects.toThrow(/Your Claude login has ended.*Log in again/);
    expect(readLogin(l, undefined)).toBeUndefined();
  });

  it.each(['refresh_token_expired', 'refresh_token_invalidated'])('%s is dead', async (error) => {
    put();
    const l = fileSpec();
    await expect(run(l, endpoint({ status: 400, body: { error } }).fetchFn)).rejects.toThrow(/has ended/);
    expect(readLogin(l, undefined)).toBeUndefined();
  });

  it('another failure still says Try again and does not end the login', async () => {
    put();
    const l = fileSpec();
    await expect(run(l, endpoint({ status: 500, body: { error: 'oops' } }).fetchFn)).rejects.toThrow(/status 500\). Try again/);
    expect(readLogin(l, undefined)).toBeDefined();
  });
});
