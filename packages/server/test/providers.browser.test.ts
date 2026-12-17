// Milestone P, Task 23 (spec 7.4 to 7.6, 7.8, 8.1): Settings > Providers in headless Chromium against a real server, the real loader and a
// fake provider server that records every request. No network, fake keys only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { PROBE } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const KEY = 'sk-form-0123456789abcdef';
const KEY2 = 'sk-shown-fedcba9876543210';
// The page names the real file (phase C, nit): no "<home>" placeholder.
const keysLine = (secretsPath: string) => `Keys you type here are saved in ${secretsPath}. The file is not encrypted, so a program you run could read it. Safer: set the key as an environment variable instead and leave the box empty.`;
const AGENTS_LINE = 'Sessions on API providers read AGENTS.md, and any other file the provider names.';

describe.skipIf(skip)('Settings > Providers (spec 7.4 to 7.6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let mods: Mods | undefined;
  let fake: Awaited<ReturnType<typeof startFakeProvider>> | undefined;
  let root = '';
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    mods?.dispose();
    await fake?.close();
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
  }, T);

  it('adds an endpoint, sets a key, tests with consent, disables and removes', async () => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-provpage-')));
    const dir = path.join(root, '.reins');
    fake = await startFakeProvider();
    const host = new URL(fake.url).host;
    const shown = {
      reins: 1, id: 'shown', kind: 'provider', version: '1.0.0', label: 'Shown', protocol: 'openai-chat', untested: true, baseUrl: `${fake.url}/v1`,
      auth: { style: 'bearer', keyEnv: ['SHOWN_API_KEY'] }, defaultModel: 'sm', models: [{ id: 'sm', price: { input: 1, output: 2 } }],
    };
    fs.mkdirSync(path.join(dir, 'mods', 'shown'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', 'shown', 'mod.json'), JSON.stringify(shown, null, 2));
    const env = { CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };   // never the real login file or token of the machine running the test
    mods = await startMods({ dir, env });
    const redactor = new Redactor({ home: dir, env, keyEnvNames: () => keyEnvNames(mods!) });
    store = openStore(':memory:');
    const s = store;
    srv = await startServer({
      store: s, dir, appDir: APP, mods, env, redactor, probe: async () => PROBE,
      makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => s.hasConsent(id, origin)),
    });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const rowOf = (id: string) => page.locator(`li.prow[data-id="${id}"]`);
    const bodyText = () => page.locator('body').innerText();
    // A row's actions beside its one button sit under its More menu.
    const openMore = (row: Locator, label: string) => row.getByRole('button', { name: `More for ${label}` }).click();
    const more = async (row: Locator, label: string, item: string) => {
      await openMore(row, label);
      await row.getByRole('menuitem', { name: item, exact: true }).click();
    };
    const inputValues = async () => {
      const all = page.locator('input');
      return Promise.all([...Array(await all.count()).keys()].map((i) => all.nth(i).inputValue()));
    };

    // 1. the gear opens the page; the two fixed lines are on it
    await page.goto(srv.url);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    // Providers is the first section; the two long lines sit under Details
    await main.getByRole('list', { name: 'Providers' }).waitFor();
    expect(await main.getByText(keysLine(path.join(dir, 'secrets.json')), { exact: true }).isVisible()).toBe(false);
    await main.locator('details.sdetails > summary').click();
    await main.getByText(keysLine(path.join(dir, 'secrets.json')), { exact: true }).waitFor();
    await main.getByText(AGENTS_LINE, { exact: true }).waitFor();

    // 2. a manifest with `untested: true` shows the badge and the key-missing words; the built-in Claude provider shows "not logged in" and a Log in button
    const sh = rowOf('shown');
    await sh.waitFor();
    await sh.locator('.badge', { hasText: 'untested' }).waitFor();
    await sh.getByText(/has no key\. Set SHOWN_API_KEY, or add a key in Settings > Providers\./).waitFor();
    await sh.getByText(host).waitFor();
    // the built-in Claude provider has no login in this home: its row says so and offers Log in (no env, no saved login)
    const built = rowOf('claude-sub');
    await built.waitFor();
    await built.locator('.pstatus').getByText('not logged in', { exact: false }).waitFor();
    expect(await built.getByText('not logged in', { exact: false }).count()).toBe(1);   // once: the status says it, the meta line does not repeat it
    await built.getByRole('button', { name: 'Log in', exact: true }).waitFor();
    expect(await built.locator('.badge').count()).toBe(0);

    // 3. set a key on the manifest row: the field is empty afterwards and the page never shows the key
    await more(sh, 'Shown', 'Set key');
    await sh.getByLabel('Key for shown').fill(KEY2);
    await sh.getByRole('button', { name: 'Save key' }).click();
    await sh.getByText('key set').waitFor();
    await sh.getByLabel('Key for shown').waitFor({ state: 'detached' });
    await openMore(sh, 'Shown');
    await sh.getByRole('menuitem', { name: 'Clear key', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    expect(await bodyText()).not.toContain(KEY2);
    expect((await inputValues()).join('|')).not.toContain(KEY2);
    // opening the key field again starts empty: the saved key is not kept in the page
    await more(sh, 'Shown', 'Set key');
    expect(await sh.getByLabel('Key for shown').inputValue()).toBe('');
    await more(sh, 'Shown', 'Set key');
    await sh.getByLabel('Key for shown').waitFor({ state: 'detached' });

    // 4. add a custom endpoint through the form, with a key
    await main.getByRole('button', { name: 'Add custom endpoint' }).click();
    const form = page.getByRole('form', { name: 'Add custom endpoint' });
    await form.getByLabel('Label', { exact: true }).fill('Formed');
    await form.getByLabel('Id', { exact: true }).fill('formed');
    await form.getByRole('button', { name: 'Chat completions' }).click();
    await form.getByLabel('Base URL', { exact: true }).fill(`${fake.url}/v1`);
    await form.getByLabel('Environment variable name (instead of a key)').fill('FORMED_API_KEY');
    await form.getByLabel(/^Key \(saved to Reins/).fill(KEY);
    await form.getByLabel('Model id').fill('fake-model-1');
    await form.getByRole('button', { name: 'Add endpoint' }).click();
    const fm = rowOf('formed');
    await fm.waitFor();
    await fm.getByText('key set').waitFor();
    await form.waitFor({ state: 'detached' });
    expect(await bodyText()).not.toContain(KEY);
    expect((await inputValues()).join('|')).not.toContain(KEY);
    // the key went to the secrets file, never into the manifest
    expect(fs.readFileSync(path.join(dir, 'mods', 'formed', 'mod.json'), 'utf8')).not.toContain(KEY);
    expect(fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8')).toContain(KEY);

    // 5. Test connection asks first; Cancel sends nothing to the fake
    const before = fake.requests.length;
    await fm.getByRole('button', { name: 'Test connection' }).click();
    const dlg = fm.getByRole('dialog', { name: 'Allow sending' });
    await dlg.waitFor();
    await dlg.getByText(host).waitFor();
    // The yes covers sessions too (the same record a chat reply checks), and the dialog says so.
    expect(await dlg.innerText()).toContain(`Allow Reins to send your key, and your prompts and files in sessions on this provider, to ${host}?`);
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await dlg.waitFor({ state: 'detached' });
    await fm.getByText('Not tested. Nothing was sent.').waitFor();
    expect(fake.requests.length).toBe(before);

    // 6. Allow records the yes, then the 7.6 words appear in the row
    await fm.getByRole('button', { name: 'Test connection' }).click();
    await dlg.waitFor();
    await dlg.getByRole('button', { name: 'Allow' }).click();
    await fm.getByText(`Reached ${host}: 2 models.`).waitFor();
    expect(fake.listRequests().length).toBeGreaterThan(0);
    expect(fake.listRequests().every((r) => r.headers.authorization === `Bearer ${KEY}`)).toBe(true);

    // 7. there is no Disable; Remove (after a confirm) removes it
    await openMore(fm, 'Formed');
    await fm.getByRole('menuitem', { name: 'Remove', exact: true }).waitFor();
    expect(await fm.getByRole('menuitem', { name: /^(Disable|Enable)$/ }).count()).toBe(0);
    expect(await fm.getByRole('button', { name: /^(Disable|Enable)$/ }).count()).toBe(0);
    await page.keyboard.press('Escape');
    await more(fm, 'Formed', 'Remove');
    await fm.getByRole('button', { name: 'Remove formed' }).click();
    await fm.waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(dir, 'mods', 'formed'))).toBe(false);
    await sh.waitFor();

    expect(errors).toEqual([]);
  }, T);
});
