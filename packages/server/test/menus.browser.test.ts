// W42 T9: right-click menus on chats, tabs and the page. Headless Chromium, a real server, a scripted engine (no model call).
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

describe.skipIf(skip)('right-click menus (W42 T9)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('chat menu, delete, keyboard open, page rules, tab menu', async () => {
    store = openStore(':memory:');
    const eng = testEngine([{ hold: true }]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return await r.json() as { id: string };
    };
    const cwd = tmpDir();
    const ids: Record<string, string> = {};
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat']) {
      const { id } = await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' });
      await call('POST', `/api/sessions/${id}/settings`, { title });
      ids[title] = id;
    }
    store.appendLog(ids['Alpha chat']!, { type: 'message', data: { role: 'user', text: 'hello' } });
    store.appendLog(ids['Alpha chat']!, { type: 'engine', data: { type: 'text', text: 'See [the docs](https://example.com/docs) for more.' } });
    store.appendLog(ids['Alpha chat']!, { type: 'turn_ended', data: { cost: 0 } });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage();   // a menu's place is read once: not while it slides in
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids['Alpha chat']}&v=sessions'`);
    await page.reload();
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const row = (t: string) => chats.locator('.item', { hasText: t });
    await row('Alpha chat').waitFor();
    // every contextmenu event, and whether the app prevented it, as seen by a listener that runs after the app's
    await page.addInitScript(`window.__ctx = []; window.addEventListener('contextmenu', (e) => window.__ctx.push(e.defaultPrevented))`);
    await page.reload();
    await row('Alpha chat').waitFor();
    const last = () => page.evaluate(`window.__ctx.at(-1)`);
    const menu = page.getByRole('menu');

    // 1. the chat's menu
    await row('Alpha chat').click({ button: 'right' });
    await menu.waitFor();
    for (const n of ['Rename', 'Archive', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    expect(await page.evaluate(`document.activeElement?.textContent`)).toContain('Alpha chat');

    // 2. Delete… asks first (Keep has the focus), Keep leaves the chat, Delete removes it for good and the focus goes to the next row
    await row('Bravo chat').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByText('Delete "Bravo chat"? Its messages are removed for good.').waitFor();
    expect(await menu.getAttribute('aria-label')).toBe('Delete "Bravo chat"? Its messages are removed for good.');
    expect(await page.evaluate(`document.activeElement?.textContent`)).toBe('Keep');
    await menu.getByRole('menuitem', { name: 'Keep', exact: true }).click();
    expect(await row('Bravo chat').count()).toBe(1);
    const nextText = await page.evaluate(`(() => { const all = [...document.querySelectorAll('.rail .item')]; const i = all.findIndex((b) => b.textContent.includes('Bravo chat')); return (all[i + 1] ?? all[i - 1]).querySelector('.ititle').textContent; })()`) as string;
    await page.evaluate(`localStorage.setItem('reins-unsent:' + '${ids['Bravo chat']}', 'half a message')`);
    await row('Bravo chat').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await row('Bravo chat').waitFor({ state: 'detached' });
    expect(await page.evaluate(`localStorage.getItem('reins-unsent:')`)).toBeNull();
    expect(await page.evaluate(`document.activeElement?.textContent`)).toContain(nextText!);
    await page.reload();
    await row('Alpha chat').waitFor();
    expect(await row('Bravo chat').count()).toBe(0);

    // 3. a running chat cannot be deleted
    await call('POST', `/api/sessions/${ids['Charlie chat']}/message`, { text: 'go' });
    await expect.poll(async () => (await (await fetch(new URL('/api/state', srv!.url), { headers: { Authorization: `Bearer ${srv!.token}` } })).json() as { sessions: Array<{ id: string; status: string }> }).sessions.find((s) => s.id === ids['Charlie chat'])?.status).toBe('running');
    await row('Charlie chat').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Stop the chat first.' }).waitFor();
    expect(await row('Charlie chat').count()).toBe(1);
    expect(await page.evaluate(`document.activeElement?.textContent`)).toContain('Charlie chat');
    eng.release();

    // 4. Shift+F10 on a focused row opens the same menu next to that row
    await row('Delta chat').focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    const rb = (await row('Delta chat').boundingBox())!;
    const mb = (await menu.boundingBox())!;
    expect(Math.abs(mb.x - rb.x)).toBeLessThan(40);
    expect(mb.y).toBeGreaterThanOrEqual(rb.y + rb.height - 2);
    expect(mb.y).toBeLessThan(rb.y + rb.height + 40);
    await menu.getByRole('menuitem', { name: 'Rename', exact: true }).waitFor();
    await page.keyboard.press('Escape');

    // 5. an empty spot of the chat shows no menu, and the browser's is stopped
    await menu.waitFor({ state: 'detached' });
    const feed = (await page.locator('main.chat').boundingBox())!;
    await page.mouse.click(feed.x + feed.width - 6, feed.y + feed.height / 2, { button: 'right' });
    expect(await last()).toBe(true);
    expect(await menu.count()).toBe(0);

    // 6. the message box and a link keep the browser's menu
    await page.getByRole('textbox').first().click({ button: 'right' });
    expect(await last()).toBe(false);
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'the docs' }).click({ button: 'right' });
    expect(await last()).toBe(false);
    await page.keyboard.press('Escape');

    // 8. the tab menu: Close other tabs keeps one, Archive and Delete… are there
    for (const t of ['Alpha chat', 'Charlie chat', 'Delta chat']) await row(t).click();
    const strip = page.getByRole('tablist', { name: 'Open chats' });
    await expect.poll(() => strip.getByRole('tab').count()).toBe(3);
    await strip.getByRole('tab', { name: 'Charlie chat', exact: true }).click({ button: 'right' });
    for (const n of ['Close tab', 'Close other tabs', 'Archive', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    // every tab count the strip shows from now on: closed all at once, it goes 3 to 1 and never shows 2
    await page.evaluate(`window.__counts = []; new MutationObserver(() => window.__counts.push(document.querySelectorAll('[aria-label="Open chats"] [role="tab"]').length)).observe(document.querySelector('[aria-label="Open chats"]'), { childList: true, subtree: true })`);
    await menu.getByRole('menuitem', { name: 'Close other tabs', exact: true }).click();
    await expect.poll(() => strip.getByRole('tab').allInnerTexts()).toEqual(['Charlie chat']);
    expect(await page.evaluate<number[]>('window.__counts')).not.toContain(2);

    // 9. Close tab and Archive from a tab menu: the focus goes to a tab, never the page
    for (const t of ['Alpha chat', 'Delta chat']) await row(t).click();
    await expect.poll(() => strip.getByRole('tab').count()).toBe(3);
    await strip.getByRole('tab', { name: 'Delta chat', exact: true }).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Close tab', exact: true }).click();
    await expect.poll(() => strip.getByRole('tab').count()).toBe(2);
    await expect.poll(() => page.evaluate(`document.activeElement?.getAttribute('role')`)).toBe('tab');
    await strip.getByRole('tab', { name: 'Alpha chat', exact: true }).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect.poll(() => strip.getByRole('tab').count()).toBe(1);
    await expect.poll(() => page.evaluate(`document.activeElement?.getAttribute('role')`)).toBe('tab');
    expect(errors).toEqual([]);
  }, T);
});
