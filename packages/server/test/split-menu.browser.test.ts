// W45 T5: split and move without dragging, from the tab menu and the command bar.
// Headless Chromium, a real server, a scripted engine (no model call).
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
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('split from the menu and the bar (W45 T5)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('Split right, Split down, Move to pane 1 by keyboard, one pane again, and no room when narrow', async () => {
    store = openStore(':memory:');
    const eng = testEngine([{ hold: true }]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const cwd = tmpDir();
    const ids: Record<string, string> = {};
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat']) {
      const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, engine: 'claude-sub' }) });
      const { id } = await r.json() as { id: string };
      await fetch(new URL(`/api/sessions/${id}/settings`, srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
      ids[title] = id;
    }
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids['Alpha chat']}&v=sessions'`);
    await page.reload();
    const list = page.getByRole('navigation', { name: 'Chats' });
    const panes = page.locator('section.pane');
    const tab = (t: string) => page.getByRole('tab', { name: t, exact: true });
    const paneOf = (t: string) => panes.filter({ has: tab(t) });
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    const menu = page.getByRole('menu', { name: 'Actions' });
    const viaBar = async (words: string) => {
      await page.keyboard.press('Control+k');
      await bar.getByRole('combobox', { name: 'Search' }).fill(words);
      await page.keyboard.press('Enter');
      await bar.waitFor({ state: 'hidden' });
    };

    for (const t of ['Alpha chat', 'Bravo chat', 'Charlie chat']) await list.locator('.item', { hasText: t }).click();
    await expect.poll(() => panes.count()).toBe(1);

    // 1. right-click a tab, Split right: two panes, the chat alone in the new one
    await tab('Bravo chat').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Split right' }).click();
    await expect.poll(() => panes.count()).toBe(2);
    expect(await paneOf('Bravo chat').locator('.ctabs [role=tab]').count()).toBe(1);

    // 2. Ctrl+K, "split down": the focused pane needs two tabs first
    await list.locator('.item', { hasText: 'Delta chat' }).click();
    await expect.poll(() => paneOf('Bravo chat').locator('.ctabs [role=tab]').count()).toBe(2);
    await viaBar('split down');
    await expect.poll(() => panes.count()).toBe(3);

    // 3. Shift+F10 on Delta's tab, then the keyboard only: Move to pane 1
    await tab('Delta chat').focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    for (let i = 0; i < 8; i++) {
      if ((await page.evaluate('document.activeElement?.textContent ?? ""')) === 'Move to pane 1') break;
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await paneOf('Alpha chat').locator('.ctabs [role=tab]').allInnerTexts()).some((x) => x.includes('Delta chat'))).toBe(true);
    await expect.poll(() => page.evaluate('document.activeElement?.id')).toBe(`ctab-${ids['Delta chat']}`);

    // 4. one pane with every tab
    await viaBar('put all chats');
    await expect.poll(() => panes.count()).toBe(1);
    expect(await panes.first().locator('.ctabs [role=tab]').count()).toBe(4);

    // 5. a narrow window: no room to split right
    await page.setViewportSize({ width: 600, height: 900 });   // W53: under 880 the sidebar is a 56 px strip, so 800 has room
    await tab('Charlie chat').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Split right' }).click();
    await page.getByText('No room for another pane here.').waitFor();
    expect(await panes.count()).toBe(1);
    expect(errors).toEqual([]);
  }, T);
});
