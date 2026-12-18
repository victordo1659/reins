// W42 T7: the open-chat tabs and their keys, in headless Chromium against a real server (no engine starts).
// Keys: the Alt forms are the browser's; Control+Tab is dispatched too (Playwright can, a real browser never sends it to a page).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;

describe.skipIf(skip)('open-chat tabs (W42 T7)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('opens, switches, closes, keeps tabs over a reload, and shows them only in Chat', async () => {
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const api = async (url: string, body: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return await r.json() as { id: string };
    };
    const cwd = tmpDir();
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat']) {
      const { id } = await api('/api/sessions', { cwd, engine: 'claude-sub' });
      await api(`/api/sessions/${id}/settings`, { title });
    }

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const picks: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/pick-folder')) picks.push(r.url()); });

    await page.goto(srv.url);
    await page.evaluate(`location.hash = 'v=sessions'`);
    await page.reload();
    const strip = page.getByRole('tablist', { name: 'Open chats' });
    const names = () => strip.getByRole('tab').allInnerTexts();
    const selected = () => strip.locator('[role="tab"][aria-selected="true"]').innerText();
    const item = (t: string) => page.locator('.item', { hasText: t });

    // 1. open A, B and C from Chats: three tabs, in that order
    for (const t of ['Alpha chat', 'Bravo chat', 'Charlie chat']) await item(t).click();
    await expect.poll(names).toEqual(['Alpha chat', 'Bravo chat', 'Charlie chat']);
    expect(await selected()).toBe('Charlie chat');

    // 2. Alt+] goes to the next tab (it wraps), Alt+[ to the one before
    await page.keyboard.press('Alt+BracketRight');
    await expect.poll(selected).toBe('Alpha chat');
    await page.keyboard.press('Alt+BracketLeft');
    await expect.poll(selected).toBe('Charlie chat');

    // 3. Alt+1 is the first, Alt+9 the last
    await page.keyboard.press('Alt+1');
    await expect.poll(selected).toBe('Alpha chat');
    await page.keyboard.press('Alt+9');
    await expect.poll(selected).toBe('Charlie chat');
    await page.keyboard.press('Alt+2');
    await expect.poll(selected).toBe('Bravo chat');

    // 4. Close tab closes it and shows the right neighbour
    await page.getByRole('button', { name: 'Close tab Bravo chat' }).click();
    await expect.poll(names).toEqual(['Alpha chat', 'Charlie chat']);
    await expect.poll(selected).toBe('Charlie chat');
    // a middle click closes too
    await strip.getByRole('tab', { name: 'Alpha chat', exact: true }).click({ button: 'middle' });
    await expect.poll(names).toEqual(['Charlie chat']);
    await item('Bravo chat').click();
    await expect.poll(names).toEqual(['Charlie chat', 'Bravo chat']);

    // arrow keys move between tabs
    await strip.getByRole('tab', { name: 'Bravo chat', exact: true }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(selected).toBe('Charlie chat');

    // 5. Alt+T opens a new chat in the same folder, with no folder window
    await page.keyboard.press('Alt+KeyT');
    await expect.poll(names).toEqual(['Charlie chat', 'New chat', 'Bravo chat']);
    expect(await selected()).toBe('New chat');
    expect(picks).toEqual([]);
    const sessions = await (await fetch(new URL('/api/state', srv.url), { headers: { Authorization: `Bearer ${srv.token}` } })).json() as { sessions: Array<{ cwd: string }> };
    expect(sessions.sessions.filter((s) => s.cwd === cwd)).toHaveLength(4);

    // 6. a reload keeps the tabs
    await page.reload();
    await expect.poll(names).toEqual(['Charlie chat', 'New chat', 'Bravo chat']);

    // 7. the desktop form: Control+Tab does what Alt+] does
    await page.keyboard.press('Control+Tab');
    await expect.poll(selected).toBe('Bravo chat');
    await page.keyboard.press('Control+Shift+Tab');
    await expect.poll(selected).toBe('New chat');

    // Alt+L focuses the message box
    await page.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Not now')?.click()`);   // the welcome can open late (no provider ready) and is modal
    await page.keyboard.press('Alt+KeyL');
    await expect.poll(() => page.evaluate(`document.activeElement?.matches('.composer textarea')`)).toBe(true);

    // 8. no tab strip outside the Chat view
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: /^Memory/ }).click();
    await page.locator('.memp-state').waitFor();
    expect(await page.getByRole('tablist', { name: 'Open chats' }).count()).toBe(0);

    expect(errors).toEqual([]);
  }, T);
});
