// W49 T9: the app shows one bar when the server stops answering ("Reins is not answering (N s)") and "Reins is back" when it does, with no reload.
// Headless Chromium against a real server; the stream is cut with `page.route` and let through again.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;

describe.skipIf(skip)('the server link bar (W49 T9)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  async function open(w: LoopWorld): Promise<Page> {
    browser ??= await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(30_000);
    const origin = new URL(w.srv.url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    return page;
  }

  it('a stream that goes quiet shows the bar with the time, and it clears when the stream comes back', async () => {
    const w = await bootLoop([], { heartbeatMs: 300 });
    await w.session();
    const page = await open(w);
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.route('**/api/stream*', (route) => route.abort());
    await page.reload();
    const bar = page.getByRole('status').filter({ hasText: /Reins is not answering/ });
    await bar.waitFor({ timeout: 20_000 });
    expect(await bar.innerText()).toMatch(/^Reins is not answering \(\d+ s\)$/);
    await page.unroute('**/api/stream*');
    const back = page.getByRole('status').filter({ hasText: 'Reins is back' });
    await back.waitFor({ timeout: 20_000 });
    await bar.waitFor({ state: 'detached', timeout: 20_000 });
    await back.waitFor({ state: 'detached', timeout: 20_000 });
  }, T);

  it('a model call with no output shows "No output for N s" on the chat with Stop, and Stop ends the turn', async () => {
    const w = await bootLoop([{ text: 'late', hangMs: 60_000 }]);
    w.store.putSetting('silence.showSecs', 1);
    const id = await w.session();
    await w.say(id, 'go');
    const page = await open(w);
    await page.goto(w.srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    const line = page.locator('[data-watch="silent"]');
    await line.waitFor({ timeout: 30_000 });
    expect(await line.innerText()).toMatch(/^No output for \d+ s\s+Stop$/);
    await line.getByRole('button', { name: 'Stop' }).click();
    await line.waitFor({ state: 'detached', timeout: 30_000 });
  }, T);

  it('a stream that keeps beating shows no bar', async () => {
    const w = await bootLoop([], { heartbeatMs: 300 });
    await w.session();
    const page = await open(w);
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.waitForTimeout(7_000);
    expect(await page.getByText(/Reins is not answering/).count()).toBe(0);
  }, T);
});
