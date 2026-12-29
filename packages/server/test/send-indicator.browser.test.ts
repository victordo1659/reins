// W42 T2: the working line shows at once after Send, before the engine's first row (the fake holds its first byte for 2 s).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;

describe.skipIf(skip)('send indicator', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('the working line is under the message within 300 ms of Send, and gone after the reply', async () => {
    let folder = '';
    const w = await browserLoop([{ text: 'DONE', hangMs: 2000 }], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    folder = w.cwd;
    browser = await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    await box.fill('hello there');
    await box.press('Enter');
    const working = page.getByRole('status').filter({ hasText: 'working' });
    await working.waitFor({ timeout: 300 });
    expect(await working.count()).toBe(1);
    const line = page.locator('.sx-working');
    await line.waitFor({ timeout: 300 });
    const user = page.locator('.msg.user', { hasText: 'hello there' });
    // the message's sending row is swapped for its saved row: a box read during the swap is null, so read until both are there
    type Box = NonNullable<Awaited<ReturnType<typeof line.boundingBox>>>;
    let ub!: Box, lb!: Box;
    await expect.poll(async () => { ub = (await user.boundingBox())!; lb = (await line.boundingBox())!; return !!ub && !!lb; }).toBe(true);
    expect(lb.y).toBeGreaterThan(ub.y);
    const view = page.viewportSize()!;
    expect(lb.y).toBeGreaterThanOrEqual(0);
    expect(lb.y + lb.height).toBeLessThanOrEqual(view.height);
    await page.locator('.msg.agent', { hasText: 'DONE' }).waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    expect(await page.locator('.sx-working').count()).toBe(0);
  }, T);
});
