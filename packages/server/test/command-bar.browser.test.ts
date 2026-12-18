// W42 T11: the full command bar, the shortcut list, and the words for a failed read. Headless Chromium, a real server, a scripted engine (no model call).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('the command bar (W42 T11)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('finds a view, opens a Settings section, lists the shortcuts, says a failed read', async () => {
    store = openStore(':memory:');
    const eng = testEngine([{ hold: true }]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) });
    expect(r.ok).toBe(true);
    const { id } = await r.json() as { id: string };

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    const search = bar.getByRole('combobox', { name: 'Search' });

    // 1. Ctrl+K, sched, Enter: the Schedule page shows
    await page.keyboard.press('Control+k');
    await search.waitFor();
    expect(await search.getAttribute('placeholder')).toBe('Search chats, playbooks, steps and actions');
    await search.fill('sched');
    await page.keyboard.press('Enter');
    await bar.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'Schedule', exact: true }).waitFor();

    // 2. Settings: Roles opens that section
    await page.keyboard.press('Control+k');
    await search.fill('Settings: Roles');
    await bar.getByRole('option', { name: /^Settings: Roles/ }).click();
    await page.waitForURL(/set=roles/);
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Roles', exact: true }).waitFor();

    // 3. Keyboard shortcuts: the dialog lists New chat with its key (a browser: the Alt form)
    await page.keyboard.press('Control+k');
    await search.fill('Keyboard shortcuts');
    await page.keyboard.press('Enter');
    const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await keys.waitFor();
    expect(await keys.getByRole('listitem').filter({ hasText: 'New chat in this folder' }).innerText()).toContain('Alt T');
    for (const fixed of ['Stop the reply', 'Send the message', 'New line in the message']) await keys.getByText(fixed).waitFor();
    expect(await keys.getByRole('listitem').filter({ hasText: 'Duplicate the block' }).innerText()).toContain('Ctrl D');   // read from keys.ts
    // F1: focus is taken once (the Close button keeps it), and Close shuts the dialog
    await keys.getByRole('button', { name: 'Close', exact: true }).focus();
    await page.waitForTimeout(300);
    expect(await page.evaluate(`document.activeElement?.textContent`)).toBe('Close');
    await keys.getByRole('button', { name: 'Close', exact: true }).click();
    await keys.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+k');
    await search.fill('Keyboard shortcuts');
    await page.keyboard.press('Enter');
    await keys.waitFor();
    await page.keyboard.press('Escape');
    await keys.waitFor({ state: 'hidden' });

    // 4. ? opens it when focus is not in a field, and typing ? in the message box does not
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Chats' }).click();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('');
    await box.press('?');
    expect(await box.inputValue()).toBe('?');
    expect(await keys.count()).toBe(0);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('?');
    await keys.waitFor();
    await page.keyboard.press('Escape');

    // 5. a failing playbook read says so, in the bar
    await page.route('**/api/workflows**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk gone' }) }));
    await page.keyboard.press('Control+k');
    await page.getByText(/^Could not read the playbooks: /).waitFor();
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  }, T);
});
