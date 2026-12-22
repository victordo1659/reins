// W5 V1b (spec 13.3): the front door in headless Chromium against a real server on a fresh home, the real loader, the real loop and a fake provider server.
// It replaces the first two cases of firstrun.browser.test.ts (the first-run chooser is gone). No network, no real key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { openSetting, skipWelcome } from './browser-start.js';
import { browserLoop } from './browser-loop.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1b/', import.meta.url)));
const T = 180_000;
const W = 15_000;
const NO_LOGIN = 'Not logged in to Claude. Log in: Settings > Providers, or reins login.';   // `noKeyWords` for the shipped Claude provider (no-login.test.ts)
const NETWORK_WORDS = 'Reins does not open network folders typed here. Use Open a project folder.';

describe.skipIf(skip)('front door (W5 6.1)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  it('shows the sentence, refuses a network path, opens a chat from a typed path, lists recent folders, and has Add a provider in Settings', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    // Claude is ready (a saved key) so the door shows no "No AI ready" line; the catalog providers point at the fake server
    const { srv, store, cwd: work, close } = await browserLoop([], {
      claudeSub: 'key', dir, server: { appDir: APP, catalogDir },
      prep: (_home, url) => {
        for (const id of ['alpha', 'beta']) {
          fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
          fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), fs.readFileSync(path.join(FIXTURES, id, 'mod.json'), 'utf8').replaceAll('__PORT__', new URL(url).port));
        }
      },
    });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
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
    await door.getByText('Let the AI code without fear', { exact: true }).waitFor();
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
    await pathBox.fill(work);
    await door.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await door.waitFor({ state: 'detached' });
    expect(page.url()).toMatch(/#s=/);
    expect(store.listSessions().map((s) => s.cwd)).toEqual([work]);

    // 4. a second visit, asking for the door (v=start; with a chat open and no address the app shows the board): the folder, its chat count and age
    await page.evaluate('location.hash = "v=start"');
    await page.reload();
    await door.waitFor();
    const recent = door.getByRole('region', { name: 'Recent folders' });
    const item = recent.getByRole('listitem').filter({ hasText: path.basename(work) });
    await item.getByRole('button', { name: path.basename(work), exact: true }).waitFor();
    await item.getByText('1 chat . today', { exact: true }).waitFor();
    await item.getByText(work, { exact: true }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'front-door-03-recent.png') });

    // 5. Settings > Providers points to the Mods page (no chooser of its own); what that page lists is in mods-page.browser.test.ts
    await openSetting(page, 'Providers');
    const main = page.getByRole('main', { name: 'Settings' });
    await main.getByText('More providers: Settings > Mods.', { exact: false }).waitFor();
    expect(await main.getByText('Add a provider', { exact: false }).count()).toBe(0);
    await page.screenshot({ path: path.join(SHOTS, 'front-door-04-add-provider.png') });

    // 6. pair: with a chat in the list Agents is its page again, not the front door
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
    await page.getByRole('main', { name: 'Agents' }).waitFor();

    // the front door and the first chat made no console error and no 4xx answer, except the browser's note on the refused path of step 2 (none: it never left the page)
    expect(bad).toEqual([]);
    expect(errors).toEqual([]);
  }, T);

  it('Claude has no login and an API-key provider is ready: the door and Settings say the same, Use it moves the default, and Settings starts with Providers', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door2-')));
    const dir = path.join(root, '.reins');
    const MISSING = NO_LOGIN;
    const env = { ...process.env, SHOWN_API_KEY: 'sk-shown-0123456789abcdef', CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };   // never the real login file
    const { srv, close } = await browserLoop([], {
      claudeSub: 'none', dir, env, server: { appDir: APP, catalogDir: path.join(root, 'no-catalog') },
      prep: (home, url) => {
        const shown = {
          reins: 1, id: 'shown', kind: 'provider', version: '1.0.0', label: 'Shown', protocol: 'openai-chat', untested: true, baseUrl: `${url}/v1`,
          auth: { style: 'bearer', keyEnv: ['SHOWN_API_KEY'] }, defaultModel: 'sm', models: [{ id: 'sm', price: { input: 1, output: 2 } }],
        };
        fs.mkdirSync(path.join(home, 'mods', 'shown'), { recursive: true });
        fs.writeFileSync(path.join(home, 'mods', 'shown', 'mod.json'), JSON.stringify(shown, null, 2));
      },
    });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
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
    expect((await served()).defaultProvider).toBe('claude-sub');   // never another provider by itself
    await door.getByRole('button', { name: 'Log in', exact: true }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'front-door-05-no-ai-api-key.png') });

    // 2. Settings: the door's button opens Providers, with the same words for the same provider
    await door.getByRole('button', { name: 'Open Settings' }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    await main.locator('li.prow[data-id="claude-sub"]').getByText(MISSING, { exact: false }).waitFor();
    await main.locator('li.prow[data-id="shown"] .pstatus', { hasText: 'ready' }).waitFor();
    await main.getByRole('button', { name: 'Back', exact: true }).click();
    expect((await main.locator('.lrow .ropen').allInnerTexts()).slice(0, 2)).toEqual(['Appearance', 'Providers']);
    await page.screenshot({ path: path.join(SHOTS, 'front-door-06-settings-order.png'), fullPage: true });
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();   // no chat yet: the door again

    // 3. Use Shown for new chats: the server's default moves, and the door has no No-AI line any more
    await door.getByRole('button', { name: 'Use Shown for new chats' }).click();
    await door.getByText('New chats use Shown.', { exact: true }).waitFor();
    expect((await served()).defaultProvider).toBe('shown');
    await page.reload();
    await door.waitFor();
    await door.getByRole('button', { name: 'Open a project folder' }).waitFor();
    expect(await door.getByRole('button', { name: 'Open Settings' }).count()).toBe(0);
    expect(errors).toEqual([]);
  }, T);

  it('at 1100x760 the folder button and the first recent folder show with no scrolling, also under the No AI line', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door4-')));
    const { srv, close } = await browserLoop([], { claudeSub: 'none', dir: path.join(root, '.reins'), server: { appDir: APP, catalogDir: path.join(root, 'no-catalog') } });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    for (const name of ['one', 'two', 'three', 'four', 'five']) {
      fs.mkdirSync(path.join(root, name));
      const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: path.join(root, name), engine: 'claude-sub' }) });
      expect(r.ok).toBe(true);
    }
    const page: Page = await (await browser.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(srv.url);
    await page.evaluate('location.hash = "v=start"');
    await page.reload();
    const door = page.getByRole('main', { name: 'Front door' });
    await door.getByText(NO_LOGIN, { exact: false }).waitFor();
    await door.getByRole('heading', { level: 1, name: 'Let the AI code without fear', exact: true }).waitFor();
    const recent = door.getByRole('region', { name: 'Recent folders' });
    expect(await recent.locator('ul.card.list').count()).toBe(1);
    expect(await recent.getByRole('listitem').count()).toBe(5);
    const frame = (await door.boundingBox())!;
    for (const el of [door.getByRole('button', { name: 'Open a project folder' }), recent.getByRole('listitem').first()]) {
      const box = (await el.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
    expect(await page.evaluate(`(() => { const e = document.querySelector('.page'); return [e.scrollTop, e.scrollWidth > e.clientWidth]; })()`)).toEqual([0, false]);
    await page.screenshot({ path: path.join(SHOTS, 'front-door-07-1100.png') });
  }, T);

  it('no Claude login: the door and the status bar say so with a Log in button, and a sent message gets the same line in the chat with the button; nothing is sent', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-door3-')));
    const { srv, cwd, fake, close } = await browserLoop([{ text: 'must not be asked' }], { claudeSub: 'none', dir: path.join(root, '.reins'), server: { appDir: APP, catalogDir: path.join(root, 'no-catalog') } });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // 1. the door: the words and the button
    await page.goto(srv.url);
    const door = page.getByRole('main', { name: 'Front door' });
    await door.waitFor();
    await door.getByText(NO_LOGIN, { exact: false }).waitFor();
    await door.getByRole('button', { name: 'Log in', exact: true }).waitFor();

    // 2. a chat opened on a folder: the status bar shows the same words with the button
    await door.getByRole('textbox', { name: 'Folder path' }).fill(cwd);
    await door.getByRole('button', { name: 'Open', exact: true }).click();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const bar = page.locator('.statusbar').getByRole('alert').filter({ hasText: NO_LOGIN });
    await bar.waitFor();
    await bar.getByRole('button', { name: 'Log in', exact: true }).waitFor();

    // 3. a message: one line in the chat with the button, and no call to any provider
    await box.fill('hello');
    await box.press('Enter');
    const line = page.locator('.row.bad', { hasText: NO_LOGIN });
    await line.waitFor();
    await line.getByRole('button', { name: 'Log in', exact: true }).waitFor();
    expect(fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toEqual([]);

    // 4. the button starts the login: the link to open and the box for the code
    await line.getByRole('button', { name: 'Log in', exact: true }).click();
    await line.getByRole('link', { name: 'Open the login page' }).waitFor();
    await line.getByRole('textbox', { name: 'Login code' }).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
