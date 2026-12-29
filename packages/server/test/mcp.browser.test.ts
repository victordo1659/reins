// W24 T8: Marketplace > Add MCP server, in the built app in headless Chromium, against a real server and the real pool with the fixture server.
// The model is scripted: it calls `mcp__fake__echo`, and the chat shows the tool row. No network, no real key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome, unfold } from './browser-start.js';
import { keyEnvNames, startMods } from '../src/engines.js';
import { Redactor, setKey } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { cleanup, PROBE, tmpDir } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/mcp-fake.mjs', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 20_000;

describe.skipIf(skip)('W24 MCP servers in the Marketplace', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let mods: Mods | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    mods?.dispose();
    await cleanup();
  }, T);

  it('adds a server with the form, starts it with a chat, shows its tool row and its tools, and removes it', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mcp-b-')));
    const dir = path.join(root, '.reins');
    mods = await startMods({ dir, env: {} });
    setKey(dir, 'claude-sub', 'sk-test-0123456789abcdef'); // a provider is ready, so no welcome comes up over the chat
    const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods!) });
    store = openStore(':memory:');
    const s = store;
    const engine = testEngine([{ tools: [{ tool: 'mcp__fake__echo', input: { text: 'hi' }, result: 'echo {"text":"hi"}' }] }]);
    srv = await startServer({
      store: s, dir, appDir: APP, mods, env: {}, redactor, catalogDir: path.join(root, 'no-catalog'), probe: async () => PROBE,
      makeEngine: engine.makeEngine,
    });
    const folder = tmpDir();

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page); await unfold(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const dialog = page.getByRole('main', { name: 'Mods' });   // W53: Mods is a page
    const open = async () => {
      // The welcome (no provider is ready here) can come up and be dismissed at the same moment: ask again until the Marketplace shows.
      for (let i = 0; ; i++) {
        await page.evaluate(() => { (globalThis as unknown as { dispatchEvent: (e: Event) => void }).dispatchEvent(new Event('reins:marketplace')); });
        try { await dialog.waitFor({ timeout: 2000 }); return; } catch (e) { if (i >= 9) throw e; }
      }
    };
    const close = async () => { await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); };
    const rowOf = () => dialog.locator('li.lrow[data-id="fake"]');

    await page.goto(srv.url);

    // 1. the form: node <fixture>, then the row says "Starts when needed"
    await open();
    await dialog.getByRole('button', { name: 'Add MCP server' }).click();
    const form = dialog.getByRole('form', { name: 'Add MCP server' });
    await form.getByLabel('Label').fill('Fake');
    await form.getByLabel('Id', { exact: true }).fill('fake');
    await form.getByRole('textbox', { name: 'Command' }).fill(`"${process.execPath}" "${FAKE}"`);
    await form.getByRole('button', { name: 'Add server' }).click();
    await form.waitFor({ state: 'detached' });
    await rowOf().waitFor();
    await rowOf().locator('.mpill', { hasText: 'Starts when needed' }).waitFor();
    await close();

    // 2. a chat where the model calls the tool shows the tool row
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    const id = (await made.json() as { id: string }).id;
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('call the echo tool with hi');
    await box.press('Enter');
    await page.getByRole('button', { name: /^Worked for / }).first().click();   // W53: a finished turn folds its work
    await page.locator('details.tool summary').first().waitFor();

    // 3. the row now says it runs, and the detail lists the server
    await open();
    await rowOf().locator('.mpill', { hasText: /^Running/ }).waitFor();
    expect(await rowOf().locator('.mpill').innerText()).toMatch(/Running · 6 tools/);
    await rowOf().locator('.ropen').click();
    await dialog.getByRole('complementary', { name: 'Fake details' }).waitFor();
    const detail = await dialog.getByRole('complementary', { name: 'Fake details' }).innerText();
    expect(detail).toMatch(/Tools\s+echo, /); // the detail names the offered tools
    expect(detail).toContain('mcp-fake.mjs'); // and the command it runs

    // 4. Remove: the confirm, then the row is gone
    await dialog.getByRole('complementary', { name: 'Fake details' }).getByRole('button', { name: 'Remove', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove Fake' }).click();
    await dialog.getByRole('tab', { name: /^Installed/ }).waitFor(); // the list again
    expect(await rowOf().count()).toBe(0);

    expect(errors).toEqual([]);
  }, T);
});
