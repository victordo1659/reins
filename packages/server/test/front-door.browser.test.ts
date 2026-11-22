// W5 V1b (spec 13.3): the front door in headless Chromium against a real server on a fresh home, the real loader and a fake provider server.
// It replaces the first two cases of firstrun.browser.test.ts (the first-run chooser is gone). No network, no real key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startMods } from '../src/engines.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_CLAUDE, fakeSetup } from './helpers.js';
import { PROBE } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1b/', import.meta.url)));
const T = 180_000;
const W = 15_000;
const NETWORK_WORDS = 'Reins does not open network folders typed here. Use Open a project folder.';

describe.skipIf(skip)('front door (W5 6.1)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  it('shows the sentence, refuses a network path, opens a chat from a typed path, lists recent folders, and has Add a provider in Settings', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const fake = await startFakeProvider();
    const work = fakeSetup([]);   // a project folder (an empty one inside a temp base)
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    for (const id of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
      fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), fs.readFileSync(path.join(FIXTURES, id, 'mod.json'), 'utf8').replaceAll('__PORT__', new URL(fake.url).port));
    }
    const mods: Mods = await startMods({ dir, env: {} });
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir, appDir: APP, mods, env: {}, catalogDir, probe: async () => PROBE,
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await srv.close();
      store.close();
      mods.dispose();
      await fake.close();
      for (const d of [root, work.base]) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } }
    });
    const page: Page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });

    // 1. a fresh home: the sentence, the button, the path box; no chooser, no wall of providers
    await page.goto(srv.url);
    const door = page.getByRole('main', { name: 'Front door' });
    await door.waitFor();
    await door.getByText('Let the AI code without fear.', { exact: true }).waitFor();
    const proofs = door.getByRole('list').first().getByRole('listitem');
    expect(await proofs.allTextContents()).toEqual([
      'Before each job, Reins saves your project folder. Put it back with one click, even after commands.',
      'You see the cost as it goes. Give a run a dollar limit and it pauses when the limit is reached.',
      'It asks you before it runs a command.',
    ]);
    await door.getByRole('button', { name: 'Open a project folder' }).waitFor();
    expect(await page.getByRole('main', { name: 'First run' }).count()).toBe(0);
    expect(await door.getByRole('region', { name: 'Recent folders' }).count()).toBe(0);
    expect(await page.getByRole('complementary', { name: 'Agents' }).count()).toBe(0);   // nothing to list yet: the door has the whole screen
    await page.screenshot({ path: path.join(SHOTS, 'front-door-01.png') });

    // 2. a \\server path is refused in words and no chat opens
    const pathBox = door.getByRole('textbox', { name: 'Folder path' });
    expect(await door.getByRole('button', { name: 'Open', exact: true }).isDisabled()).toBe(true);
    await pathBox.fill('\\\\server\\share');
    await door.getByRole('button', { name: 'Open', exact: true }).click();
    await door.getByRole('alert').getByText(NETWORK_WORDS, { exact: true }).waitFor();
    expect(store.listSessions().length).toBe(0);
    await page.screenshot({ path: path.join(SHOTS, 'front-door-02-refused.png') });

    // 3. a typed folder opens a chat in it (the same screen shows its message box)
    await pathBox.fill(work.dir);
    await door.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await door.waitFor({ state: 'detached' });
    expect(page.url()).toMatch(/#s=/);
    expect(store.listSessions().map((s) => s.cwd)).toEqual([work.dir]);

    // 4. a second visit, asking for the door (v=start; with a chat open and no address the app shows the board): the folder, its chat count and age
    await page.evaluate('location.hash = "v=start"');
    await page.reload();
    await door.waitFor();
    const recent = door.getByRole('region', { name: 'Recent folders' });
    const item = recent.getByRole('button').filter({ hasText: path.basename(work.dir) });
    await item.waitFor();
    await item.getByText('1 chat . today', { exact: true }).waitFor();
    await item.getByText(work.dir, { exact: true }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'front-door-03-recent.png') });

    // 5. Settings > Providers has Add a provider, closed, and opening it lists the catalog
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    const add = main.locator('details', { has: page.locator('summary', { hasText: 'Add a provider' }) });
    await add.waitFor();
    expect(await add.getAttribute('open')).toBeNull();
    await add.locator('summary').click();
    await add.getByRole('region', { name: 'Add a provider' }).waitFor();
    await add.getByText('alpha', { exact: false }).first().waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'front-door-04-add-provider.png') });

    // 6. pair: with a chat in the list the Agents view has its sidebar again
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
    await page.getByRole('complementary', { name: 'Agents' }).waitFor();

    // the front door and the first chat made no console error and no 4xx answer, except the browser's note on the refused path of step 2 (none: it never left the page)
    expect(errors).toEqual([]);
    expect(bad).toEqual([]);
  }, T);

  it('the program is missing and an API-key provider is ready: the door and Settings say the same, Use it moves the default, and Settings starts with Providers', async () => {
    const fake = await startFakeProvider();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door2-')));
    const dir = path.join(root, '.reins');
    const MISSING = 'The program is not installed.';
    const shown = {
      reins: 1, id: 'shown', kind: 'provider', version: '1.0.0', label: 'Shown', protocol: 'openai-chat', untested: true, baseUrl: `${fake.url}/v1`,
      auth: { style: 'bearer', keyEnv: ['SHOWN_API_KEY'] }, defaultModel: 'sm', models: [{ id: 'sm', price: { input: 1, output: 2 } }],
    };
    fs.mkdirSync(path.join(dir, 'mods', 'shown'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', 'shown', 'mod.json'), JSON.stringify(shown, null, 2));
    const env = { SHOWN_API_KEY: 'sk-shown-0123456789abcdef', CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };   // never the real login file
    const mods: Mods = await startMods({ dir, env });
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir, appDir: APP, mods, env, catalogDir: path.join(root, 'no-catalog'),
      probe: async (id) => (id === 'claude-code' ? { ...PROBE, installed: false, loggedIn: false, problems: [MISSING] } : PROBE),
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await srv.close();
      store.close();
      mods.dispose();
      await fake.close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const served = async () => (await (await fetch(new URL('/api/state', srv.url), { headers: { Authorization: `Bearer ${srv.token}` } })).json()) as { defaultProvider: string; providers: Array<{ id: string; ready: boolean; words: string }> };

    // 1. the door says the served default is not ready, with the probe's words, and offers the ready provider
    await page.goto(srv.url);
    const door = page.getByRole('main', { name: 'Front door' });
    await door.waitFor();
    await door.getByText(MISSING, { exact: false }).waitFor();
    await door.getByRole('button', { name: 'Open Settings' }).waitFor();
    expect((await served()).defaultProvider).toBe('claude-code');
    await page.screenshot({ path: path.join(SHOTS, 'front-door-05-no-ai-api-key.png') });

    // 2. Settings: the same words for the same provider, and Providers comes first, then Safety, Memory and Add-ons
    await door.getByRole('button', { name: 'Open Settings' }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    await main.locator('li.prow[data-id="claude-code"]').getByText(MISSING, { exact: false }).waitFor();
    await main.locator('li.prow[data-id="shown"] .pstatus', { hasText: 'ready' }).waitFor();
    const list = main.getByRole('navigation', { name: 'Settings sections' });
    expect(await list.getByRole('button').allInnerTexts()).toEqual(['Providers', 'Safety', 'Memory', 'Add-ons']);
    await list.getByRole('button', { name: 'Memory', exact: true }).click();
    await main.getByRole('region', { name: 'Memory' }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'front-door-06-settings-order.png'), fullPage: true });
    await main.getByRole('button', { name: 'Close' }).click();

    // 3. Use Shown for new chats: the server's default moves, and the door has no No-AI line any more
    await door.getByRole('button', { name: 'Use Shown for new chats' }).click();
    await door.getByText('New chats use Shown.', { exact: true }).waitFor();
    expect((await served()).defaultProvider).toBe('shown');
    await page.reload();
    await door.waitFor();
    await door.getByRole('button', { name: 'Open a project folder' }).waitFor();
    expect(await door.getByRole('button', { name: 'Open Settings' }).count()).toBe(0);
    expect(errors).toEqual([]);
  }, T);});
