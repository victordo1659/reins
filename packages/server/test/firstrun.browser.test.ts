// Milestone P, Task 24 (spec 7.3) and W22 (spec 4.3): the welcome on a first run, in headless Chromium against a real server, the real loader and a fake
// provider server. The catalog is the fixture folder (`fixtures/catalog`), copied with the fake's port. The import dialog and the Mods page are in mods-page.
// No network, no real key.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { PROBE } from './http-helpers.js';
import { openSetting, skipWelcome } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('first run (spec 7.3, W22 4.3)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  let browser: Browser | undefined;
  let fake: Awaited<ReturnType<typeof startFakeProvider>> | undefined;
  const need = async () => {
    fake ??= await startFakeProvider();
    if (!browser) {
      browser = await chromium.launch();
      opened.push(() => browser?.close(), () => fake?.close());
    }
    return { browser, fake };
  };

  /** A server on a fresh home with the fixture catalog (plus a `claude-sub` entry that must never be offered). */
  async function world(o: { done?: boolean; ready?: boolean; welcome?: boolean } = {}) {
    const { browser, fake } = await need();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-firstrun-b-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    if (o.done) fs.writeFileSync(path.join(dir, 'first-run-done'), '');
    const port = new URL(fake.url).port;
    for (const id of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
      fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), fs.readFileSync(path.join(FIXTURES, id, 'mod.json'), 'utf8').replaceAll('__PORT__', port));
    }
    fs.mkdirSync(path.join(catalogDir, 'claude-sub'));
    fs.writeFileSync(path.join(catalogDir, 'claude-sub', 'mod.json'), fs.readFileSync(path.join(catalogDir, 'alpha', 'mod.json'), 'utf8').replace('"alpha"', '"claude-sub"'));
    // a provider that is ready (no key needed), so the welcome's only reason to open is the missing first-run marker
    if (o.ready) {
      fs.mkdirSync(path.join(dir, 'mods', 'steady'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'steady', 'mod.json'), fs.readFileSync(path.join(catalogDir, 'alpha', 'mod.json'), 'utf8').replace('"alpha"', '"steady"').replace('"Alpha"', '"Steady"'));
    }
    const env = { CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };   // never the real login file or token of the machine running the test
    const mods: Mods = await startMods({ dir, env });
    const redactor = new Redactor({ home: dir, env, keyEnvNames: () => keyEnvNames(mods) });
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir, appDir: APP, mods, env, redactor, catalogDir, probe: async () => PROBE,
      makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => store.hasConsent(id, origin)),
    });
    opened.push(async () => {
      await srv.close();
      store.close();
      mods.dispose();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext({ acceptDownloads: true })).newPage();
    if (!o.welcome) await skipWelcome(page);   // a test about the welcome answers it itself
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { root, dir, srv, page, errors, fake };
  }

  it('welcome: opens on a first run even with a provider ready; search, Add, Remove; a row opens its detail; Start writes the marker and the page does not ask again', async () => {
    const w = await world({ ready: true, welcome: true });
    const { page, root } = w;
    const marker = path.join(w.dir, 'first-run-done');
    const welcome = page.getByRole('dialog', { name: 'Welcome to Reins' });
    const row = (id: string) => welcome.locator(`li.mrow[data-id="${id}"]`);
    const detail = welcome.locator('aside.mdetail');

    // 1. a fresh home: the welcome is open, providers only; the shipped providers are marked Added, the catalog ones have Add; no tabs and no kind list
    await page.goto(w.srv.url);
    await welcome.waitFor();
    await welcome.getByRole('heading', { name: 'Welcome to Reins' }).waitFor();
    await welcome.getByText('Pick the AI you want to use.', { exact: false }).waitFor();
    expect((await (await fetch(new URL('/api/state', w.srv.url), { headers: { Authorization: `Bearer ${w.srv.token}` } })).json() as { providers: Array<{ id: string; ready: boolean }> }).providers.find((p) => p.ready)?.id).toBe('steady');
    await row('chatgpt-sub').getByText('Added', { exact: true }).waitFor();
    await row('alpha').getByRole('button', { name: 'Add', exact: true }).waitFor();
    expect(await row('claude-sub').count()).toBe(1);
    expect(await welcome.getByRole('tablist').count()).toBe(0);
    expect(await welcome.getByRole('navigation', { name: 'Kinds' }).count()).toBe(0);
    expect(await welcome.locator('select').count()).toBe(0);
    expect(fs.existsSync(marker)).toBe(false);

    // 2. search "alpha": one row; Add marks it Added
    await welcome.getByRole('searchbox', { name: 'Search mods' }).fill('alpha');
    expect(await welcome.locator('li.mrow').count()).toBe(1);
    await row('alpha').getByRole('button', { name: 'Add', exact: true }).click();
    await row('alpha').getByText('Added', { exact: true }).waitFor();
    await welcome.getByRole('searchbox', { name: 'Search mods' }).fill('');

    // 3. Remove chatgpt-sub from its detail: its row turns into an Add row and it leaves the providers
    await row('chatgpt-sub').locator('.mpick').click();
    await detail.getByRole('button', { name: 'Remove', exact: true }).click();
    await detail.getByRole('button', { name: 'Remove ChatGPT' }).click();
    await row('chatgpt-sub').getByRole('button', { name: 'Add', exact: true }).waitFor();
    expect(fs.existsSync(marker)).toBe(false);

    // 4. a row opens its detail: Alpha's (keyless) is tested with no question
    await row('alpha').locator('.mpick').click();
    await detail.getByRole('button', { name: 'Test connection' }).click();
    await detail.getByText(/^Reached /).waitFor();

    // 5. Start closes it and writes the marker
    await welcome.getByRole('button', { name: 'Start', exact: true }).click();
    await welcome.waitFor({ state: 'detached' });
    await vi.waitFor(() => expect(fs.existsSync(marker)).toBe(true));
    expect((await fetch(new URL('/api/providers/default', w.srv.url), { method: 'PUT', headers: { Authorization: `Bearer ${w.srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'alpha' }) })).ok).toBe(true);

    // 6. reload: no welcome (the marker is there and a provider is ready)
    await page.reload();
    await page.getByRole('main', { name: 'Front door' }).waitFor();
    expect(await welcome.count()).toBe(0);
    // 7. open a folder and send a prompt: the removed provider is not used, Alpha answers
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    const door = page.getByRole('main', { name: 'Front door' });
    await door.getByRole('textbox', { name: 'Folder path' }).fill(work);
    await door.getByRole('button', { name: 'Open', exact: true }).click();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    w.fake.push({ text: 'Alpha here.' });
    await box.fill('hello');
    await box.press('Enter');
    await page.getByRole('button', { name: 'Trust', exact: true }).click();   // the consent question: send prompts to this address?
    await page.locator('.msg.agent', { hasText: 'Alpha here.' }).waitFor();
    await openSetting(page, 'Providers');
    const main = page.getByRole('main', { name: 'Settings' });
    await main.getByRole('list', { name: 'Providers' }).locator('li.prow[data-id="alpha"]').waitFor();
    expect(await main.getByRole('list', { name: 'Providers' }).locator('li.prow[data-id="chatgpt-sub"]').count()).toBe(0);
    expect(w.errors).toEqual([]);
  }, T);
});