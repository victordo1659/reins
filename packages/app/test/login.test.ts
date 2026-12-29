import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LogIn, LoginView, finishLogin, isLoginRow, startLogin } from '../src/LogIn.js';
import { ProviderBanner } from '../src/ProviderBanner.js';
import { FrontDoor, aiLine } from '../src/FrontDoor.js';
import { rowInfo, type ModRow } from '../src/providersStatus.js';
import * as turnFailed from '../src/rows/turn_failed.js';
import type { LogRow } from '@reins/server/store.js';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const failed = (data: object) => ({ type: 'turn_failed', data }) as unknown as LogRow;

describe('the Log in steps', () => {
  it('posts start with an empty body, then the trimmed code, and returns the link and the words', async () => {
    const send = vi.fn(async (_p: string, body: unknown) => ((body as { code?: string }).code === undefined ? { url: 'https://login.test/a' } : { message: 'Logged in to Claude.' }));
    expect(await startLogin('claude-sub', send as never)).toEqual({ url: 'https://login.test/a' });
    expect(await finishLogin('claude-sub', ' abc#def\n', send as never)).toBe('Logged in to Claude.');
    expect(send.mock.calls).toEqual([['/api/mods/claude-sub/login', {}], ['/api/mods/claude-sub/login', { code: 'abc#def' }]]);
  });
  it('knows a failed row that carries a login', () => {
    expect(isLoginRow(failed({ error: 'x', login: 'claude-sub' }))).toBe(true);
    expect(isLoginRow(failed({ error: 'x' }))).toBe(false);
    expect(isLoginRow({ type: 'say', data: { login: 'claude-sub' } } as unknown as LogRow)).toBe(false);
  });
});

describe('the Log in view', () => {
  const view = (over: object) => html(createElement(LoginView, { url: undefined, code: '', msg: '', onStart() {}, onCode() {}, onFinish() {}, ...over }));
  it('is one button before it starts', () => {
    expect(view({})).toContain('Log in</button>');
    expect(view({})).not.toContain('<input');
  });
  it('after start shows the link, the box for the code and a Finish button, and no start button', () => {
    const h = view({ url: 'https://login.test/a' });
    expect(h).toContain('href="https://login.test/a"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('aria-label="Login code"');
    expect(h).toContain('Finish');
    expect(h).not.toContain('Log in</button>');
  });
  it('a login that comes back by itself says so, and keeps the box as the way out', () => {
    const h = view({ url: 'https://login.test/a', caught: true });
    expect(h).toContain('Reins goes on by itself');
    expect(h).toContain('Only if that page does not load');
    expect(view({ url: 'https://login.test/a' })).not.toContain('by itself');
  });
  it('shows a message in a status line', () => {
    expect(view({ msg: 'That code is from another login.' })).toContain('role="status">That code is from another login.');
  });
  it('the component renders the button first', () => {
    expect(html(createElement(LogIn, { id: 'claude-sub' }))).toContain('Log in</button>');
  });
});

describe('where the button shows', () => {
  it('a turn_failed row with login shows the words alone and the button', () => {
    const h = html(turnFailed.render(failed({ error: 'Not logged in to Claude.', login: 'claude-sub' })) as never);
    expect(h).toContain('Not logged in to Claude.');
    expect(h).not.toContain('turn failed:');
    expect(h).toContain('Log in</button>');
  });
  it('a turn_failed row without login says the reply failed (no ctx: no Retry)', () => {
    const h = html(turnFailed.render(failed({ error: 'boom' })) as never);
    expect(h).toContain('The reply failed: boom');
    expect(h).not.toContain('button');
  });
  it('the status bar item has the button for a provider with login, and not otherwise', () => {
    const providers = [{ id: 'a', ready: false, words: 'Not logged in to A.', login: true }, { id: 'b', ready: false, words: 'b is broken' }];
    expect(html(createElement(ProviderBanner, { providers, engine: 'a' }))).toContain('Log in</button>');
    expect(html(createElement(ProviderBanner, { providers, engine: 'b' }))).not.toContain('button');
  });
  it('the front door line has the button when the default has login', () => {
    const providers = [{ id: 'a', label: 'A', ready: false, words: 'Not logged in to A.', login: true }];
    expect(aiLine('a', providers)).toMatchObject({ login: 'a' });
    const door = html(createElement(FrontDoor, { recent: [], defaultProvider: 'a', providers, onOpen() {}, onStart: async () => undefined, onSettings() {}, onUse: async () => {} }));
    expect(door).toContain('Not logged in to A.');
    expect(door).toContain('Log in</button>');
    expect(aiLine('a', [{ ...providers[0]!, login: undefined }])).not.toHaveProperty('login');
  });
  it('a Providers row can log in when its manifest has an authorize entry, and says logged in or not', () => {
    const row = (key: ModRow['key'], login: unknown): ModRow => ({ id: 'a', kind: 'provider', label: 'A', enabled: true, bundled: true, source: 'bundled', problems: [], host: 'x.test', key, manifest: { auth: { style: 'bearer', login } } });
    const own = { path: 'logins/a.json', authorize: { url: 'https://x.test/auth' } };
    expect(rowInfo(row({ state: 'set' }, [own, { path: '~/c.json' }]))).toMatchObject({ canLogIn: true, keyShown: 'logged in' });
    expect(rowInfo(row({ state: 'missing' }, [own]))).toMatchObject({ canLogIn: true, keyShown: 'not logged in' });
    expect(rowInfo(row({ state: 'missing' }, { path: '~/c.json' }))).toMatchObject({ canLogIn: false, keyShown: 'no key' });
  });
});
