// W42 T6: the composer keeps unsent text per chat, across a quick switch and a reload, and clears it on send.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { request, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(APP + 'index.html') && !process.env.CI;
const T = 180_000;

describe.skipIf(skip)('unsent text (W42 T6)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } await cleanup(); }, T);

  it('keeps each chat\'s text over a fast switch and a reload; send clears it', async () => {
    const browser: Browser = await chromium.launch();
    opened.push(() => browser.close());
    const { srv, cwd, close } = await browserLoop([{ text: 'ONE' }], { server: { appDir: APP } });
    opened.push(close);
    const a = (await request(srv, 'POST', '/api/sessions', { body: { cwd } })).json.id as string;
    const b = (await request(srv, 'POST', '/api/sessions', { body: { cwd } })).json.id as string;
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${a}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const val = () => page.getByRole('textbox', { name: 'Message' }).inputValue();

    // 1. type in A, switch to B at once, type there, come back
    await box.fill('text of A');
    await page.locator('nav[aria-label="Chats"] button.item:not([aria-current])').first().click();
    await expect.poll(() => page.evaluate(`location.hash`)).toContain(`s=${b}`);
    await expect.poll(val).toBe('');
    await box.fill('text of B');
    await page.locator('nav[aria-label="Chats"] button.item:not([aria-current])').first().click();
    await expect.poll(() => page.evaluate(`location.hash`)).toContain(`s=${a}`);
    await expect.poll(val).toBe('text of A');

    // 2. reload keeps both
    await page.waitForTimeout(400);
    await page.reload();
    await expect.poll(val).toBe('text of A');
    await page.locator('nav[aria-label="Chats"] button.item:not([aria-current])').first().click();
    await expect.poll(val).toBe('text of B');

    // 3. send in B: empty after a reload
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect.poll(val).toBe('');
    await page.waitForTimeout(400);
    await page.reload();
    await expect.poll(val).toBe('');
  }, T);
});

