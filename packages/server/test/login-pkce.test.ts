// W18 T1: Reins' own login (OAuth PKCE, paste the code), and where it sits among the key sources.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.js';
import { startMods } from '../src/engines.js';
import { catchLogin, freePort } from '../src/login-catch.js';
import { loginCheck, loginFinish, loginStart, type ModEnv } from '../src/mods/actions.js';
import { loadMods } from '../src/mods/loader.js';
import { beginLogin, endLogin, freshen, loginPath, readLogin } from '../src/login.js';
import { Redactor, freshenFor, keyFor } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import type { LoginSpec } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const NOW = 1_700_000_000_000;
const TOKEN_URL = 'https://auth.example.test/v1/oauth/token';
const own = (over: Partial<LoginSpec> = {}): LoginSpec => ({
  path: 'logins/p.json', at: 'oauth', refresh: { url: TOKEN_URL, clientId: 'client-1' },
  authorize: { url: 'https://auth.example.test/authorize', redirect: 'https://auth.example.test/cb', scope: 'a:b c:d', query: { code: 'true' } },
  ...over,
});

let h: ReturnType<typeof tempHome>;
beforeEach(() => { h = tempHome(); });
afterEach(() => h.cleanup());

const ownFile = () => path.join(h.home, 'logins', 'p.json');
const writeOwn = (o: Record<string, unknown> = {}) => {
  fs.mkdirSync(path.dirname(ownFile()), { recursive: true });
  fs.writeFileSync(ownFile(), JSON.stringify({ oauth: { accessToken: 'own-acc-0001', refreshToken: 'own-ref-0001', expiresAt: NOW + 3_600_000, ...o } }));
};
const ccFile = () => path.join(h.home, 'cc', 'creds.json');
const ccSpec = (): LoginSpec => ({ path: ccFile(), at: 'oauth', refresh: { url: TOKEN_URL, clientId: 'client-1' } });
const writeCc = (o: Record<string, unknown> = {}) => {
  fs.mkdirSync(path.dirname(ccFile()), { recursive: true });
  fs.writeFileSync(ccFile(), JSON.stringify({ oauth: { accessToken: 'cc-acc-00001', refreshToken: 'cc-ref-00001', expiresAt: NOW + 3_600_000, ...o } }));
};

interface Call { url: string; init: RequestInit }
const endpoint = (...answers: Array<{ status?: number; body: unknown }>) => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)]!;
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
};
const GOOD = { body: { access_token: 'new-acc-0002', refresh_token: 'new-ref-0002', expires_in: 7200, scope: 'a:b c:d' } };

describe('beginLogin', () => {
  it('builds the address with every field and an S256 challenge of the verifier', () => {
    const { url, verifier, state } = beginLogin(own());
    const u = new URL(url);
    expect(`${u.origin}${u.pathname}`).toBe('https://auth.example.test/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      code: 'true', client_id: 'client-1', response_type: 'code', redirect_uri: 'https://auth.example.test/cb', scope: 'a:b c:d',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state,
    });
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes
    expect(state.length).toBeGreaterThanOrEqual(16);
    expect(beginLogin(own()).verifier).not.toBe(verifier);
  });

  it('refuses a spec with no authorize', () => {
    expect(() => beginLogin(own({ authorize: undefined }))).toThrow(/cannot log in/);
  });
});

describe('endLogin', () => {
  const pending = () => beginLogin(own());

  it('a wrong state is refused and nothing is posted or written', async () => {
    const p = pending();
    const e = endpoint(GOOD);
    await expect(endLogin(own(), h.home, 'the-code#another-state', p, { fetch: e.fetchFn })).rejects.toThrow('That code is from another login. Press Log in again.');
    await expect(endLogin(own(), h.home, 'the-code', p, { fetch: e.fetchFn })).rejects.toThrow('That code is from another login. Press Log in again.');
    expect(e.calls).toEqual([]);
    expect(fs.existsSync(ownFile())).toBe(false);
  });

  it('posts JSON with the verifier and its own user agent; a trailing newline in the pasted code is dropped', async () => {
    const p = pending();
    const e = endpoint(GOOD);
    await endLogin(own(), h.home, `  the-code#${p.state}\r\n`, p, { fetch: e.fetchFn, now: () => NOW });
    const { url, init } = e.calls[0]!;
    expect(url).toBe(TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'user-agent': 'axios/1.7.9' });
    expect(JSON.parse(String(init.body))).toEqual({
      grant_type: 'authorization_code', client_id: 'client-1', code: 'the-code', state: p.state, redirect_uri: 'https://auth.example.test/cb', code_verifier: p.verifier,
    });
  });

  it('writes the three fields and the scopes as a list, in the Reins home (mode 0600 where the OS has modes)', async () => {
    const p = pending();
    await endLogin(own(), h.home, `c#${p.state}`, p, { fetch: endpoint(GOOD).fetchFn, now: () => NOW });
    expect(JSON.parse(fs.readFileSync(ownFile(), 'utf8'))).toEqual({ oauth: { accessToken: 'new-acc-0002', refreshToken: 'new-ref-0002', expiresAt: NOW + 7_200_000, scopes: ['a:b', 'c:d'] } });
    if (process.platform !== 'win32') expect(fs.statSync(ownFile()).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.dirname(ownFile())).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('a refused code says so in plain words and writes nothing', async () => {
    const p = pending();
    await expect(endLogin(own(), h.home, `c#${p.state}`, p, { fetch: endpoint({ status: 400, body: { error: 'invalid_grant' } }).fetchFn })).rejects.toThrow(/not accepted.*Press Log in again/);
    await expect(endLogin(own(), h.home, `c#${p.state}`, p, { fetch: endpoint({ body: { nothing: 1 } }).fetchFn })).rejects.toThrow(/not accepted/);
    expect(fs.existsSync(ownFile())).toBe(false);
  });

  it('a refresh of the old grant that is still in flight does not write over the new login', async () => {
    writeOwn({ accessToken: 'old-acc-0001', refreshToken: 'old-ref-0001', expiresAt: NOW - 1000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = (async () => { await gate; return new Response(JSON.stringify({ access_token: 'stale-acc-9', refresh_token: 'stale-ref-9', expires_in: 3600 }), { status: 200 }); }) as unknown as typeof fetch;
    const refreshing = freshen(own(), 'P', { fetch: slow, now: () => NOW, dir: path.dirname(ownFile()) });
    await new Promise((r) => setTimeout(r, 20)); // the refresh has started and waits on `gate`
    const p = pending();
    const ending = endLogin(own(), h.home, `c#${p.state}`, p, { fetch: endpoint(GOOD).fetchFn, now: () => NOW });
    release();
    await Promise.all([refreshing, ending]);
    expect(readLogin(own(), path.dirname(ownFile()))?.access).toBe('new-acc-0002');
    expect(JSON.parse(fs.readFileSync(ownFile(), 'utf8')).oauth.accessToken).toBe('new-acc-0002');
  });
});

describe('keyFor: the order of the sources', () => {
  const manifest = (logins: LoginSpec[]) => ({ id: 'p', auth: { style: 'bearer', keyEnv: ['P_TOKEN'], login: logins } });
  const both = () => manifest([own(), ccSpec()]);

  it('saved key, own login, env, then the other login file', () => {
    writeOwn();
    writeCc();
    const env = { P_TOKEN: 'env-key-00001' };
    expect(keyFor(both(), new Map([['p', 'saved-key-0001']]), env, process.platform, h.home)).toMatchObject({ key: 'saved-key-0001', source: 'Reins' });
    expect(keyFor(both(), new Map(), env, process.platform, h.home)).toEqual({ kind: 'key', key: 'own-acc-0001', source: 'login file' }); // a stale env token loses to a fresh login
    fs.rmSync(ownFile());
    expect(keyFor(both(), new Map(), env, process.platform, h.home)).toMatchObject({ key: 'env-key-00001', source: 'P_TOKEN' });
    expect(keyFor(both(), new Map(), {}, process.platform, h.home)).toEqual({ kind: 'key', key: 'cc-acc-00001', source: 'login file' });
  });

  it('with no home an own entry is skipped, so it is never read from the cwd', () => {
    writeOwn();
    expect(keyFor(manifest([own()]), new Map(), {})).toEqual({ kind: 'missing' });
    expect(keyFor(manifest([own()]), new Map(), {}, process.platform, h.home)).toMatchObject({ key: 'own-acc-0001' });
  });

  it('one entry, not a list, is read as before', () => {
    writeCc();
    expect(keyFor({ id: 'p', auth: { style: 'bearer', keyEnv: [], login: ccSpec() } }, new Map(), {})).toMatchObject({ key: 'cc-acc-00001' });
  });

  it('a dead own login falls to the other login file', async () => {
    writeOwn({ expiresAt: NOW - 1000 });
    writeCc();
    const dead = endpoint({ status: 400, body: { error: 'invalid_grant' } });
    await freshenFor(both(), new Map(), {}, { fetch: dead.fetchFn, now: () => NOW }, process.platform, h.home); // no throw: the other login is live
    expect(dead.calls).toHaveLength(1);
    expect(keyFor(both(), new Map(), {}, process.platform, h.home)).toMatchObject({ key: 'cc-acc-00001' });
    // and with nothing to fall to, the words are said
    fs.rmSync(ccFile());
    writeOwn({ expiresAt: NOW - 1000, refreshToken: 'own-ref-0002' });
    await expect(freshenFor(manifest([own()]), new Map(), {}, { fetch: dead.fetchFn, now: () => NOW }, process.platform, h.home)).rejects.toThrow('Your p login has ended. Log in again: Settings > Providers, or reins login.');
  });

  it('freshenFor refreshes the own file in the home, not beside the cwd', async () => {
    writeOwn({ expiresAt: NOW - 1000 });
    const e = endpoint(GOOD);
    await freshenFor(manifest([own()]), new Map(), {}, { fetch: e.fetchFn, now: () => NOW }, process.platform, h.home);
    expect(e.calls).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(ownFile(), 'utf8')).oauth.accessToken).toBe('new-acc-0002');
    expect(fs.existsSync(path.resolve('logins', 'p.json'))).toBe(false);
  });

  it('loginPath puts a relative entry under the given folder', () => {
    expect(loginPath(own(), path.join(h.home, 'logins'))).toBe(ownFile());
  });
});

describe('Redactor', () => {
  it('masks a token that is only in the own login file', () => {
    writeOwn();
    const r = new Redactor({ home: h.home, env: {}, keyEnvNames: () => [], logins: () => [own()] });
    expect(r.redact('a own-acc-0001 b own-ref-0001')).toBe('a [key login file] b [key login file]');
  });
});

describe('send: a 401 on a login key kills the login, a 403 does not', () => {
  const manifest = { id: 'p', kind: 'provider', label: 'P', baseUrl: 'https://api.example.test', auth: { style: 'bearer', keyEnv: [] as string[], login: [own()] } };
  const sendWith = (status: number) => {
    const redactor = new Redactor({ home: h.home, env: {}, keyEnvNames: () => [], logins: () => [own()] });
    return makeSend({
      secrets: () => new Map(), env: {}, home: h.home, redactor, consent: () => true,
      fetch: (async () => new Response('{"error":"nope"}', { status })) as unknown as typeof fetch,
    });
  };

  it('401: the key reads missing afterwards', async () => {
    writeOwn();
    await expect(sendWith(401)(manifest as never, 'https://api.example.test/v1/messages', { method: 'POST' })).rejects.toThrow(/401/);
    expect(keyFor(manifest, new Map(), {}, process.platform, h.home)).toEqual({ kind: 'missing' });
  });

  it('403: the key stays', async () => {
    writeOwn();
    await expect(sendWith(403)(manifest as never, 'https://api.example.test/v1/messages', { method: 'POST' })).rejects.toThrow(/403/);
    expect(keyFor(manifest, new Map(), {}, process.platform, h.home)).toMatchObject({ key: 'own-acc-0001' });
  });
});

describe('the login routes (loginStart, loginFinish)', () => {
  it('start gives the address; finish with the pasted code saves the login; a wrong state saves nothing', async () => {
    const mods = await startMods({ dir: h.home, env: {} });
    try {
      const e = endpoint(GOOD);
      const env = { home: h.home, mods, env: { CLAUDE_CONFIG_DIR: path.join(h.home, 'nocc') }, redact: (t: string) => t, loginFetch: e.fetchFn } as unknown as ModEnv;
      expect((await loginFinish(env, 'claude-sub', { code: 'x#y' })).status).toBe(400); // not started
      const start = await loginStart(env, 'claude-sub');
      const url = new URL((start.body as { url: string }).url);
      const bad = await loginFinish(env, 'claude-sub', { code: 'c#wrong' });
      expect(bad).toMatchObject({ status: 400, body: { error: 'That code is from another login. Press Log in again.' } });
      expect(e.calls).toEqual([]);
      const ok = await loginFinish(env, 'claude-sub', { code: `c#${url.searchParams.get('state')}\n` });
      expect(ok).toMatchObject({ status: 200, body: { message: 'Logged in to Claude.', keyStatus: { state: 'set', source: 'login file' } } });
      expect(JSON.parse(fs.readFileSync(path.join(h.home, 'logins', 'claude-sub.json'), 'utf8')).claudeAiOauth.accessToken).toBe('new-acc-0002');
      expect((await loginStart(env, 'no-such-provider')).status).toBe(409);
    } finally {
      mods.dispose();
    }
  });
});

describe('a login that comes back to this computer (W67)', () => {
  it('start listens; the address of another login saves nothing; the right one saves the login, shows a page and stops listening', async () => {
    const mods = await startMods({ dir: h.home, env: {} });
    try {
      const e = endpoint(GOOD);
      const env = { home: h.home, mods, env: { CODEX_HOME: path.join(h.home, 'nocodex') }, redact: (t: string) => t, loginFetch: e.fetchFn } as unknown as ModEnv;
      const { url, caught } = (await loginStart(env, 'chatgpt-sub')).body as { url: string; caught: boolean };
      expect(caught).toBe(true);
      const back = (state: string) => fetch(`http://localhost:1455/auth/callback?${new URLSearchParams({ code: 'the-code', state })}`);
      expect((await fetch('http://localhost:1455/other')).status).toBe(404);
      const bad = await back('another');
      expect(bad.status).toBe(400);
      expect(await bad.text()).toContain('from another login');
      expect(e.calls).toEqual([]);
      expect(loginCheck(env, 'chatgpt-sub').body).toEqual({ waiting: true });
      const ok = await back(new URL(url).searchParams.get('state')!);
      expect(await ok.text()).toContain('You can close this tab');
      expect(loginCheck(env, 'chatgpt-sub')).toMatchObject({ status: 200, body: { message: 'Logged in to ChatGPT.' } });
      expect(JSON.parse(fs.readFileSync(path.join(h.home, 'logins', 'chatgpt-sub.json'), 'utf8')).tokens.access_token).toBe('new-acc-0002');
      await expect(back('x')).rejects.toThrow();
    } finally {
      mods.dispose();
    }
  });

  it('a page elsewhere, or a port that is taken, is not caught; an error is shown as text', async () => {
    expect(await catchLogin('https://auth.example.test/cb', async () => ({ ok: true, message: '' }))).toBeUndefined();
    const at = `http://127.0.0.1:${await freePort()}/cb`;
    const first = await catchLogin(at, async () => ({ ok: false, message: '<script>x</script>' }));
    expect(await catchLogin(at, async () => ({ ok: true, message: '' }))).toBeUndefined();
    expect(await (await fetch(at)).text()).not.toContain('<script>');
    first!.close();
  });
});

describe('reins login', () => {
  const run = (o: { tty: boolean; fetch?: typeof fetch; id?: string }) => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const stdin = new PassThrough();
    let out = '';
    let err = '';
    stdout.on('data', (d) => { out += d; });
    stderr.on('data', (d) => { err += d; });
    const done = main(['login', ...(o.id ? [o.id] : [])], { stdout, stderr, stdin, env: { REINS_HOME: h.home, CLAUDE_CONFIG_DIR: path.join(h.home, 'nocc'), CODEX_HOME: path.join(h.home, 'nocodex') }, tty: o.tty, ...(o.fetch ? { fetch: o.fetch } : {}) });
    return { done, stdin, out: () => out, err: () => err };
  };

  it('with no terminal it says so and exits 1', async () => {
    const r = run({ tty: false });
    expect(await r.done).toBe(1);
    expect(r.err() + r.out()).toContain('Run reins login in a terminal.');
  });

  it('prints the address, reads the pasted code, and saves the login in the Reins folder', async () => {
    const e = endpoint(GOOD);
    const r = run({ tty: true, fetch: e.fetchFn, id: 'claude-sub' });
    let url = '';
    for (let i = 0; i < 200 && !url; i++) {
      url = /https:\/\/\S*authorize\S*/.exec(r.out())?.[0] ?? '';
      if (!url) await new Promise((x) => setTimeout(x, 25));
    }
    expect(url).not.toBe('');
    r.stdin.write(`the-code#${new URL(url).searchParams.get('state')}\n`);
    expect(await r.done).toBe(0);
    expect(r.out()).toContain('Logged in');
    const saved = JSON.parse(fs.readFileSync(path.join(h.home, '.reins', 'logins', 'claude-sub.json'), 'utf8'));
    expect(saved.claudeAiOauth).toMatchObject({ accessToken: 'new-acc-0002', refreshToken: 'new-ref-0002', scopes: ['a:b', 'c:d'] });
    expect(JSON.stringify(r.out() + r.err())).not.toContain('new-acc-0002');
  });

  it('with several providers that can log in and no id, it prints their ids and exits 1', async () => {
    const r = run({ tty: true });
    expect(await r.done).toBe(1);
    expect(r.err() + r.out()).toMatch(/claude-sub[\s\S]*chatgpt-sub|chatgpt-sub[\s\S]*claude-sub/);
    expect(r.out()).not.toContain('authorize');
  });

  it('an id that cannot log in exits 1 and names the ones that can', async () => {
    const r = run({ tty: true, id: 'no-such' });
    expect(await r.done).toBe(1);
    expect(r.err()).toContain('chatgpt-sub');
  });

  it('reins login chatgpt-sub prints the ChatGPT address and takes the pasted address of the page that did not load', async () => {
    const e = endpoint(GOOD);
    const r = run({ tty: true, fetch: e.fetchFn, id: 'chatgpt-sub' });
    let url = '';
    for (let i = 0; i < 200 && !url; i++) {
      url = /https:\/\/auth\.openai\.com\S*/.exec(r.out())?.[0] ?? '';
      if (!url) await new Promise((x) => setTimeout(x, 25));
    }
    expect(url).toContain('/oauth/authorize');
    expect(r.out()).toContain('Paste the code the page shows. If the page does not load, paste the address from the address bar.');
    r.stdin.write(`http://localhost:1455/auth/callback?code=the-code&state=${new URL(url).searchParams.get('state')}\n`);
    expect(await r.done).toBe(0);
    expect(r.out()).toContain('Logged in to ChatGPT.');
    expect(new URLSearchParams(String(e.calls[0]!.init.body)).get('code')).toBe('the-code');
    const saved = JSON.parse(fs.readFileSync(path.join(h.home, '.reins', 'logins', 'chatgpt-sub.json'), 'utf8'));
    expect(saved.tokens).toMatchObject({ access_token: 'new-acc-0002', refresh_token: 'new-ref-0002' });
    expect(JSON.stringify(r.out() + r.err())).not.toContain('new-acc-0002');
  });});

describe('W21: a pasted address, the form exchange, another file shape', () => {
  const codex = (): LoginSpec => own({
    at: 'tokens', names: { access: 'access_token', refresh: 'refresh_token' },
    authorize: { url: 'https://auth.example.test/authorize', redirect: 'http://localhost:1455/auth/callback', scope: 'a b', form: true },
  });
  const addr = (q: Record<string, string>) => `http://localhost:1455/auth/callback?${new URLSearchParams(q).toString()}`;

  it('a pasted address gives the code and the state; the state is still checked', async () => {
    const p = beginLogin(codex());
    const e = endpoint(GOOD);
    await endLogin(codex(), h.home, `  ${addr({ code: 'the-code', state: p.state })}\r\n`, p, { fetch: e.fetchFn, now: () => NOW });
    expect(Object.fromEntries(new URLSearchParams(String(e.calls[0]!.init.body)))).toMatchObject({ code: 'the-code' });
    const q = endpoint(GOOD);
    await expect(endLogin(codex(), h.home, addr({ code: 'the-code', state: 'another-state' }), p, { fetch: q.fetchFn })).rejects.toThrow('That code is from another login. Press Log in again.');
    expect(q.calls).toEqual([]);
  });

  it('an address with error= says the login was not allowed, and posts nothing', async () => {
    const p = beginLogin(codex());
    const e = endpoint(GOOD);
    await expect(endLogin(codex(), h.home, addr({ error: 'access_denied', state: p.state }), p, { fetch: e.fetchFn }))
      .rejects.toThrow('The login was not allowed (access_denied). Press Log in again.');
    expect(e.calls).toEqual([]);
    expect(fs.existsSync(ownFile())).toBe(false);
  });

  it('form: true posts a form (no JSON, no state field)', async () => {
    const p = beginLogin(codex());
    const e = endpoint(GOOD);
    await endLogin(codex(), h.home, `c#${p.state}`, p, { fetch: e.fetchFn, now: () => NOW });
    const { init } = e.calls[0]!;
    expect(init.headers).toEqual({ 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'axios/1.7.9' });
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      grant_type: 'authorization_code', code: 'c', redirect_uri: 'http://localhost:1455/auth/callback', client_id: 'client-1', code_verifier: p.verifier,
    });
  });

  it('the own file is written under `at` with the names', async () => {
    const p = beginLogin(codex());
    await endLogin(codex(), h.home, `c#${p.state}`, p, { fetch: endpoint(GOOD).fetchFn, now: () => NOW });
    expect(JSON.parse(fs.readFileSync(ownFile(), 'utf8'))).toEqual({ tokens: { access_token: 'new-acc-0002', refresh_token: 'new-ref-0002', scopes: ['a:b', 'c:d'] } });
  });
});

describe('W21: the manifest validator accepts names, form, a loopback redirect and claimHeaders', () => {
  const refresh = { url: 'https://auth.acme.test/token', clientId: 'cid-1' };
  const authorize = { url: 'https://auth.acme.test/authorize', redirect: 'http://localhost:1455/auth/callback', scope: 'a b', form: true };
  const names = { access: 'access_token', refresh: 'refresh_token' };
  const entry = { path: 'logins/acme.json', at: 'tokens', names, refresh, authorize };
  const claimHeaders = { 'X-Account': [['https://x.test/auth', 'account']] };
  /** The problems the loader reports for a bundled provider (or a user one) with this `auth`. */
  const problems = async (auth: object, source: 'bundled' | 'user' = 'bundled') => {
    const root = path.join(h.home, 'v');
    const put = (dir: string, id: string, m: object) => {
      fs.mkdirSync(path.join(root, dir, id), { recursive: true });
      fs.writeFileSync(path.join(root, dir, id, 'mod.json'), JSON.stringify({ reins: 1, id, version: '1.0.0', label: id, ...m }));
    };
    put('bundled', 'openai-chat', { kind: 'protocol' });
    put(source === 'bundled' ? 'bundled' : 'user', 'acme', {
      kind: 'provider', protocol: 'openai-chat', baseUrl: 'https://api.acme.test/v1', defaultModel: 'm1', models: [{ id: 'm1' }], auth: { style: 'bearer', keyEnv: [], ...auth },
    });
    const out = await loadMods({ bundledDir: path.join(root, 'bundled'), userDir: path.join(root, 'user'), home: h.home, disabled: new Set(), trusted: () => false, env: {} });
    const found = out.mods.find((m) => m.id === 'acme')!.problems;
    out.dispose();
    return found;
  };

  it('a good entry loads', async () => {
    expect(await problems({ login: entry, claimHeaders })).toEqual([]);
    expect(await problems({ login: { ...entry, names: { ...names, expires: 'exp_at' } } })).toEqual([]);
    expect(await problems({ login: { ...entry, authorize: { ...authorize, redirect: 'http://127.0.0.1:1455/cb' } } })).toEqual([]);
  });

  it('a redirect that is not https or a loopback address with a port is refused', async () => {
    for (const redirect of ['http://auth.acme.test/cb', 'http://localhost/cb', 'http://localhost.evil.test:1455/cb', 'ftp://localhost:1455/cb', 'http://u:p@localhost:1455/cb']) {
      expect(await problems({ login: { ...entry, authorize: { ...authorize, redirect } } }), redirect).toHaveLength(1);
    }
  });

  it('bad names, a bad form and bad claimHeaders are refused', async () => {
    for (const bad of [{ ...entry, names: { access: 'a b', refresh: 'r' } }, { ...entry, names: { access: 'a' } }, { ...entry, authorize: { ...authorize, form: 'yes' } }]) {
      expect(await problems({ login: bad }), JSON.stringify(bad)).toHaveLength(1);
    }
    for (const c of [{}, { 'bad name': [['a']] }, { X: [] }, { X: [[]] }, { X: [['a', 'b', 'c', 'd', 'e']] }, { X: [[1]] }, { A: [['a']], B: [['a']], C: [['a']], D: [['a']], E: [['a']] }, 'X']) {
      expect(await problems({ claimHeaders: c }), JSON.stringify(c)).toHaveLength(1);
    }
  });

  it('claimHeaders are for bundled mods only', async () => {
    expect(await problems({ claimHeaders }, 'user')).toEqual(['`acme`: `auth.claimHeaders` is for bundled mods only: it sends parts of the login token as headers.']);
  });
});
