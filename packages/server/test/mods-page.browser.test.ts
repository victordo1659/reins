// The Mods page (W53), in headless Chromium against a real server, the real loader and a fake provider server: the list and its detail, Add and Remove,
// and the import dialog with its trust prompts (spec 7.7). The catalog is the fixture folder (`fixtures/catalog`), copied with the fake's port.
// These cases lived in settings.browser and firstrun.browser while Mods was a Settings section and a dialog. No network, no real key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { readSecrets, Redactor, setKey } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { PROBE } from './http-helpers.js';
import { openSetting, skipWelcome, unfold } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;
// Spec 7.7, word for word.
const CODE_PROMPT = 'This mod runs its own code inside Reins, with your rights: it can read your files and your keys, and use the network. Reins cannot limit what it does. Trust it only if you trust its author.';

describe.skipIf(skip)('the Mods page', () => {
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

  /** A server on a fresh home with the fixture catalog, one provider that is ready, and the first-run marker. `prep` runs before the loader starts. */
  async function world(prep?: (dir: string) => void) {
    const { browser, fake } = await need();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-modspage-b-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'first-run-done'), '');
    const port = new URL(fake.url).port;
    for (const id of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
      fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), fs.readFileSync(path.join(FIXTURES, id, 'mod.json'), 'utf8').replaceAll('__PORT__', port));
    }
    fs.mkdirSync(path.join(dir, 'mods', 'steady'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', 'steady', 'mod.json'), fs.readFileSync(path.join(catalogDir, 'alpha', 'mod.json'), 'utf8').replace('"alpha"', '"steady"').replace('"Alpha"', '"Steady"'));
    prep?.(dir);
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
    const page: Page = await (await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } })).newPage();
    await skipWelcome(page); await unfold(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const api = async (p: string) => (await fetch(new URL(p, srv.url), { headers: { Authorization: `Bearer ${srv.token}` } })).json() as Promise<any>;
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Front door' }).waitFor();
    return { root, dir, srv, page, errors, fake, api };
  }

  const openMods = async (page: Page) => {
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Mods', exact: true }).click();
    const main = page.getByRole('main', { name: 'Mods' });
    await main.waitFor();
    return main;
  };
  const rowIn = (main: Locator, id: string) => main.locator(`li.lrow[data-id="${id}"]`);
  const openRow = (main: Locator, id: string) => rowIn(main, id).locator('.ropen').click();
  const back = (main: Locator) => main.getByRole('button', { name: 'Back', exact: true }).click();

  it('a Discord bot that stopped says why on its row, and the words stay inside a narrow page', async () => {
    const w = await world((dir) => {
      fs.mkdirSync(path.join(dir, 'discord'));
      fs.writeFileSync(path.join(dir, 'discord', 'config.json'), JSON.stringify({ bot: '100000000000000001', guild: '200000000000000002', users: ['400000000000000004'] }));
      fs.writeFileSync(path.join(dir, 'discord', 'links.json'), '{');   // it stops before it connects: no network
      setKey(dir, 'discord:DISCORD_BOT_TOKEN', 'made-up-token');
    });
    const market = await openMods(w.page);
    await market.getByRole('searchbox', { name: 'Search mods' }).fill('discord');
    const row = rowIn(market, 'discord');
    const pill = row.locator('.mpill.warn', { hasText: 'Stopped: links.json is damaged. Fix or remove it, then restart.' });
    await pill.waitFor();
    for (const width of [1280, 700]) {
      await w.page.setViewportSize({ width, height: 800 });
      const [r, p, name] = [await row.boundingBox(), await pill.boundingBox(), await row.locator('.rtext').boundingBox()];
      expect(p!.x + p!.width, `inside the row at ${width}`).toBeLessThanOrEqual(r!.x + r!.width);
      expect(name!.width, `the name can be read at ${width}`).toBeGreaterThan(120);
    }
    expect(w.errors).toEqual([]);
  }, T);

  it('import: the summary as text, the code prompt with its two choices, the built-in confirm, a refusal, and export', async () => {
    const w = await world();
    const { page, root } = w;
    const base = `${w.fake.url}/v1`;
    const marker = path.join(root, 'marker.log');
    const prov = (id: string, over: Record<string, unknown> = {}) => ({
      reins: 1, id, kind: 'provider', version: '1.0.0', label: id, protocol: 'openai-chat', baseUrl: base, auth: { style: 'none', keyEnv: [] },
      defaultModel: 'm', models: [{ id: 'm', label: 'M', price: { input: 0, output: 0 } }], price: { input: 0, output: 0 }, ...over,
    });
    const asFile = (files: Record<string, string>) => JSON.stringify({ reinsMod: 1, files });
    const codeFile = asFile({
      'mod.json': JSON.stringify(prov('codey', { label: 'Codey', main: 'index.js' })),
      'index.js': `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(marker)}, 'ran\\n');\nexport default function activate() {}\n`,
    });
    const ran = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').split('\n').filter(Boolean) : []);

    // Import is on the Mods page; the imported providers are rows of Settings > Providers
    const main = page.getByRole('main', { name: /^(Mods|Settings)$/ });
    const panel = page.getByRole('region', { name: 'Import a mod file' });
    const importing = async () => { await openMods(page); await main.getByRole('button', { name: 'Import', exact: true }).click(); };
    const providers = async () => { await panel.waitFor({ state: 'detached' }); await openSetting(page, 'Providers'); };
    const paste = async (text: string) => {
      await panel.getByLabel('Mod file text').fill(text);
      await panel.getByRole('button', { name: 'Preview' }).click();
    };
    const rowOf = (id: string) => main.locator(`li.prow[data-id="${id}"]`);

    // 1. a mod with code: the summary, then the second prompt (the server's words) and two choices; "without code" leaves it untrusted
    await importing();
    await paste(codeFile);
    const lines = panel.getByRole('list', { name: 'What importing does' });
    await lines.getByText('Id: codey', { exact: true }).waitFor();
    await lines.getByText('Label: Codey', { exact: true }).waitFor();
    await lines.getByText('Kind: provider', { exact: true }).waitFor();
    await lines.getByText('Protocol: openai-chat', { exact: true }).waitFor();
    await lines.getByText('Has code: it runs inside Reins.', { exact: true }).waitFor();
    await lines.getByText(/^Files: index\.js \(\d+ bytes\), mod\.json \(\d+ bytes\)$/).waitFor();
    await panel.getByText(CODE_PROMPT, { exact: true }).waitFor();
    expect(await panel.getByRole('button', { name: 'Import', exact: true }).count()).toBe(0);
    await panel.getByRole('button', { name: 'Import without running its code' }).click();
    await main.getByText('Imported codey.').waitFor();
    await providers();
    await rowOf('codey').getByText('needs trust', { exact: true }).waitFor();
    expect(ran()).toEqual([]);
    // Cancel on 'Trust this code' runs nothing
    await rowOf('codey').getByRole('button', { name: 'More for Codey' }).click();
    await page.getByRole('menuitem', { name: 'Trust', exact: true }).click();
    const trust = page.getByRole('dialog', { name: 'Trust this code' });
    await trust.getByText(CODE_PROMPT, { exact: true }).waitFor();
    await trust.getByRole('button', { name: 'Cancel' }).click();
    await trust.waitFor({ state: 'detached' });
    expect(ran()).toEqual([]);

    // 2. the same file again: it says it replaces the user's copy; "Trust and import" runs the code, once
    await importing();
    await paste(codeFile);
    await lines.getByText('replaces your codey', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Trust and import' }).click();
    await providers();
    await rowOf('codey').getByText('ready', { exact: true }).waitFor();
    expect(ran()).toEqual(['ran']);

    // 3. export: the download is named after the id
    const [dl] = await Promise.all([page.waitForEvent('download'), rowOf('codey').getByRole('button', { name: 'More for Codey' }).click().then(() => page.getByRole('menuitem', { name: 'Export', exact: true }).click())]);
    expect(dl.suggestedFilename()).toBe('codey.reins-mod.json');
    const exported = JSON.parse(fs.readFileSync((await dl.path())!, 'utf8'));
    expect(Object.keys(exported.files).sort()).toEqual(['index.js', 'mod.json']);

    // 4. a built-in replacement asks first; "Keep" writes nothing, the confirm writes it
    await importing();
    await paste(asFile({ 'mod.json': JSON.stringify(prov('claude-sub', { label: 'Mine' })) }));
    await lines.getByText('replaces the built-in claude-sub', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Import', exact: true }).click();
    const ask = panel.getByRole('dialog', { name: 'Replace the built-in provider' });
    await ask.waitFor();
    expect(fs.existsSync(path.join(w.dir, 'mods', 'claude-sub'))).toBe(false);
    await ask.getByRole('button', { name: 'Keep the built-in' }).click();
    await ask.waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(w.dir, 'mods', 'claude-sub'))).toBe(false);
    await panel.getByRole('button', { name: 'Import', exact: true }).click();
    await ask.getByRole('button', { name: 'Replace the built-in claude-sub' }).click();
    await providers();
    await rowOf('claude-sub').getByText('replaces the built-in claude-sub').waitFor();
    expect(fs.existsSync(path.join(w.dir, 'mods', 'claude-sub', 'mod.json'))).toBe(true);

    // 5. a refusal shows in place and Import stays off
    await importing();
    await paste(asFile({ 'mod.json': JSON.stringify(prov('evil')), '../x': 'nope' }));
    await panel.getByRole('alert').filter({ hasText: /a file name must not hold/ }).waitFor();
    expect(await panel.getByRole('button', { name: 'Import', exact: true }).isDisabled()).toBe(true);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'evil'))).toBe(false);
    // W66: Cancel asks before it throws the pasted text away
    const asked: string[] = [];
    page.once('dialog', (d) => { asked.push(d.message()); void d.accept(); });
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await panel.waitFor({ state: 'detached' });
    expect(asked).toEqual(['Discard unsaved changes?']);

    // 6. text with markup characters is shown as text, from a picked file
    const label = '<b>bold</b> & <i>x</i>';
    await importing();
    await panel.locator('input[type=file]').setInputFiles({ name: 'plainy.json', mimeType: 'application/json', buffer: Buffer.from(asFile({ 'mod.json': JSON.stringify(prov('plainy', { label })) })) });
    await lines.getByText(`Label: ${label}`, { exact: true }).waitFor();
    expect(await lines.locator('b, i').count()).toBe(0);
    await panel.getByRole('button', { name: 'Import', exact: true }).click();
    await providers();
    await rowOf('plainy').getByText(label, { exact: true }).waitFor();
    expect(await rowOf('plainy').locator('b b, b i').count()).toBe(0);
    // the one console line is the browser's note on the refused file of step 5
    expect(w.errors).toEqual(['Failed to load resource: the server responded with a status of 400 (Bad Request)']);
  }, T);


  it('the switch: off then on keeps the key, the default provider asks first, a needed mod is grey, your own has none; reload keeps the detail', async () => {
    const key = 'sk-test-0123456789abcdef';
    const w = await world((dir) => setKey(dir, 'claude-sub', key));
    const { page } = w;
    const market = await openMods(page);
    const row = (id: string) => rowIn(market, id);
    const sw = (id: string) => row(id).getByRole('switch');
    const on = async (id: string) => (await w.api('/api/mods')).mods.find((r: { id: string }) => r.id === id).enabled as boolean;
    await sw('claude-sub').waitFor();

    expect(await row('steady').getByRole('switch').count()).toBe(0);
    expect(await sw('openai-chat').isDisabled()).toBe(true);
    expect(await sw('openai-chat').getAttribute('title')).toMatch(/^Needed by .*Steady/);
    expect(await sw('rules').isDisabled()).toBe(true);

    // the default provider asks; Keep changes nothing
    await sw('claude-sub').click();
    const sure = row('claude-sub').getByRole('alert');
    await sure.getByText(/New chats will use /).waitFor();
    await sure.getByRole('button', { name: 'Keep' }).click();
    await sure.waitFor({ state: 'detached' });
    expect(await on('claude-sub')).toBe(true);
    await sw('claude-sub').click();
    await sure.getByRole('button', { name: /^Turn off / }).click();
    await expect.poll(() => sw('claude-sub').isChecked()).toBe(false);
    expect(await on('claude-sub')).toBe(false);
    expect(readSecrets(w.dir).get('claude-sub')).toBe(key);
    await sw('claude-sub').click();   // still in Installed; on again with one click
    await expect.poll(() => sw('claude-sub').isChecked()).toBe(true);
    expect(await on('claude-sub')).toBe(true);
    expect(readSecrets(w.dir).get('claude-sub')).toBe(key);

    // any other built-in goes off in one click from the list
    await sw('chatgpt-sub').click();
    await expect.poll(() => sw('chatgpt-sub').isChecked()).toBe(false);
    expect(await on('chatgpt-sub')).toBe(false);

    await openRow(market, 'steady');
    await market.getByRole('heading', { level: 1, name: 'Steady' }).waitFor();
    expect(page.url()).toContain('d=steady');
    await page.reload();
    await market.getByRole('heading', { level: 1, name: 'Steady' }).waitFor();
    await back(market);
    await expect.poll(() => page.evaluate(`document.activeElement?.closest('li')?.getAttribute('data-id')`)).toBe('steady');
    expect(w.errors).toEqual([]);
  }, T);
});
