// Milestone P, Task 24 (spec 7.3, 7.7): the first-run chooser, Skip, and the import dialog with its trust prompts, in headless Chromium against a
// real server, the real loader and a fake provider server. The catalog is the fixture folder (`fixtures/catalog`), copied with the fake's port.
// No network, no real key.
import { describe, it, expect, afterAll } from 'vitest';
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
import { toBoard } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;
// Spec 7.7, word for word.
const CODE_PROMPT = 'This mod runs its own code inside Reins, with your rights: it can read your files and your keys, and use the network. Reins cannot limit what it does. Trust it only if you trust its author.';

describe.skipIf(skip)('first run and import (spec 7.3, 7.7)', () => {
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
  async function world(o: { done?: boolean } = {}) {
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
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { root, dir, srv, page, errors, fake };
  }

  it('import: the summary as text, the code prompt with its two choices, the built-in confirm, a refusal, and export', async () => {
    const w = await world({ done: true });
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

    await page.goto(w.srv.url);
    await toBoard(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    // Import is in Add-ons; the imported providers are rows of Providers
    const go = (name: string) => page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true }).click();
    const panel = page.getByRole('region', { name: 'Import a mod file' });
    const paste = async (text: string) => {
      await panel.getByLabel('Mod file text').fill(text);
      await panel.getByRole('button', { name: 'Preview' }).click();
    };
    const rowOf = (id: string) => main.locator(`li.prow[data-id="${id}"]`);

    // 1. a mod with code: the summary, then the second prompt (the server's words) and two choices; "without code" leaves it untrusted
    await go('Add-ons');
    await main.getByRole('button', { name: 'Import', exact: true }).click();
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
    await go('Providers');
    await rowOf('codey').getByText('needs trust', { exact: true }).waitFor();
    expect(ran()).toEqual([]);

    // 2. the same file again: it says it replaces the user's copy; "Trust and import" runs the code, once
    await go('Add-ons');
    await main.getByRole('button', { name: 'Import', exact: true }).click();
    await paste(codeFile);
    await lines.getByText('replaces your codey', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Trust and import' }).click();
    await go('Providers');
    await rowOf('codey').getByText('ready', { exact: true }).waitFor();
    expect(ran()).toEqual(['ran']);

    // 3. export: the download is named after the id
    const [dl] = await Promise.all([page.waitForEvent('download'), rowOf('codey').getByRole('button', { name: 'Export' }).click()]);
    expect(dl.suggestedFilename()).toBe('codey.reins-mod.json');
    const exported = JSON.parse(fs.readFileSync((await dl.path())!, 'utf8'));
    expect(Object.keys(exported.files).sort()).toEqual(['index.js', 'mod.json']);

    // 4. a built-in replacement asks first; "Keep" writes nothing, the confirm writes it
    await go('Add-ons');
    await main.getByRole('button', { name: 'Import', exact: true }).click();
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
    await go('Providers');
    await rowOf('claude-sub').getByText('replaces the built-in claude-sub').waitFor();
    expect(fs.existsSync(path.join(w.dir, 'mods', 'claude-sub', 'mod.json'))).toBe(true);

    // 5. a refusal shows in place and Import stays off
    await go('Add-ons');
    await main.getByRole('button', { name: 'Import', exact: true }).click();
    await paste(asFile({ 'mod.json': JSON.stringify(prov('evil')), '../x': 'nope' }));
    await panel.getByRole('alert').filter({ hasText: /a file name must not hold/ }).waitFor();
    expect(await panel.getByRole('button', { name: 'Import', exact: true }).isDisabled()).toBe(true);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'evil'))).toBe(false);
    await panel.getByRole('button', { name: 'Cancel' }).click();

    // 6. text with markup characters is shown as text, from a picked file
    const label = '<b>bold</b> & <i>x</i>';
    await go('Add-ons');
    await main.getByRole('button', { name: 'Import', exact: true }).click();
    await panel.locator('input[type=file]').setInputFiles({ name: 'plainy.json', mimeType: 'application/json', buffer: Buffer.from(asFile({ 'mod.json': JSON.stringify(prov('plainy', { label })) })) });
    await lines.getByText(`Label: ${label}`, { exact: true }).waitFor();
    expect(await lines.locator('b, i').count()).toBe(0);
    await panel.getByRole('button', { name: 'Import', exact: true }).click();
    await go('Providers');
    await rowOf('plainy').getByText(label, { exact: true }).waitFor();
    expect(await rowOf('plainy').locator('b b, b i').count()).toBe(0);
    // the one console line is the browser's note on the refused file of step 5
    expect(w.errors).toEqual(['Failed to load resource: the server responded with a status of 400 (Bad Request)']);
  }, T);
});
