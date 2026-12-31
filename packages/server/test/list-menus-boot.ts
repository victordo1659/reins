// The world of the list-menus tests (W42 T10, split per list in W53): a real server, one folder, headless Chromium. No model call.
import { expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { startMods } from '../src/engines.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine, type TestTurn } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
export const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
export const T = 120_000;
const W = 15_000;

/** `prep` seeds through the API before the page loads; the page starts on the first chat. */
export async function boot(prep: (post: (url: string, body: unknown) => Promise<{ id: string }>, cwd: string) => Promise<void> = async () => {}, script: TestTurn[] = []) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const mods = await startMods({ dir, env: {} });
  const store: Store = openStore(':memory:');
  const srv: Server = await startServer({ store, dir, appDir: APP, mods, env: script.length ? { CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' } : {}, probe: async () => PROBE, makeEngine: testEngine(script).makeEngine, machine: idleMachine });
  const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
  const post = async (url: string, body: unknown) => { const r = await fetch(new URL(url, srv.url), { method: 'POST', headers: auth, body: JSON.stringify(body) }); expect(r.ok, await r.clone().text()).toBe(true); return await r.json() as { id: string }; };
  const { id } = await post('/api/sessions', { cwd, engine: 'claude-sub' });
  await post(`/api/sessions/${id}/settings`, { title: 'Alpha chat' });
  await prep(post, cwd);

  const browser: Browser = await chromium.launch();
  const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await skipWelcome(page);
  page.setDefaultTimeout(W);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(srv.url);
  await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
  await page.reload();
  const views = (name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();
  const close = async () => { await browser.close(); await srv.close(); store.close(); mods.dispose(); await cleanup(); };
  return { page, id, post, cwd, errors, views, menu: page.getByRole('menu'), close };
}
