// The app shell: keys under the command bar, Rename of a chat that is folded away, New chat with no folder picker in a small window, a long dropdown list.
import { describe, it, expect, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { openSetting, skipWelcome } from './browser-start.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;

describe.skipIf(skip)('the app shell', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  const shut = async () => { await browser?.close(); await close?.(); browser = close = undefined; };
  afterEach(shut, T);
  afterAll(cleanup, T);

  /** One chat per title, the first one open. */
  async function open(titles: string[], size = { width: 1280, height: 800 }, models?: string[]) {
    const w = await browserLoop([], { ...(models ? { models } : {}), server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    const ids: string[] = [];
    for (const title of titles) {
      const id = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string;
      expect((await request(w.srv, 'POST', `/api/sessions/${id}/settings`, { body: { title } })).status).toBe(200);
      ids.push(id);
    }
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: size })).newPage();
    page.setDefaultTimeout(10_000);
    await skipWelcome(page);
    // the picker is never the real one: this machine has none
    await page.route('**/api/pick-folder', (r) => r.fulfill({ status: 501, json: { error: 'no folder picker' } }));
    return { w, page, ids, go: async () => { await page.goto(w.srv.url); await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`); await page.reload(); await page.getByRole('textbox', { name: 'Message' }).waitFor(); } };
  }
  const inBar = async (page: Page, words: string) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Command bar' }).getByRole('combobox', { name: 'Search' }).fill(words);
    await page.keyboard.press('Enter');
  };
  const focused = (page: Page) => page.evaluate(`document.activeElement?.getAttribute('aria-label')`);

  it('a shortcut under the command bar or the shortcuts list leaves the keyboard where it is', async () => {
    const { page, go } = await open(['One', 'Two']);
    await go();
    const box = page.getByRole('textbox', { name: 'Message' });
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await page.keyboard.press('Control+k');
    await bar.waitFor();
    for (const k of ['Control+l', 'Alt+l', 'Control+1', 'Control+b']) await page.keyboard.press(k);
    await page.keyboard.type('sched?');
    expect(await box.inputValue()).toBe('');
    expect(await bar.getByRole('combobox', { name: 'Search' }).inputValue()).toBe('sched?');
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });

    await inBar(page, 'Keyboard shortcuts');
    const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await keys.waitFor();
    await page.keyboard.press('Control+l');
    await page.keyboard.type('x');
    expect(await box.inputValue()).toBe('');
    await page.keyboard.press('Escape');
    await keys.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+l');   // closed: the key works again
    expect(await focused(page)).toBe('Message');
  }, T);

  it('Rename opens the fold of a Scheduled and of an archived chat, and the title box has the keyboard', async () => {
    const { w, page, ids, go } = await open(['Scheduled: tidy up', 'Plain']);
    await go();
    await inBar(page, 'Rename');
    const title = page.getByRole('textbox', { name: 'Chat title' });
    await title.waitFor();
    expect(await focused(page)).toBe('Chat title');
    await title.fill('Scheduled: sweep');
    await page.keyboard.press('Enter');
    await page.locator('.rail .item', { hasText: 'Scheduled: sweep' }).waitFor();

    expect((await request(w.srv, 'POST', `/api/sessions/${ids[0]}/close`)).status).toBeLessThan(300);
    await page.reload();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await inBar(page, 'Rename');
    await title.waitFor();
    expect(await focused(page)).toBe('Chat title');
  }, T);

  it('in a small window Rename works again after the panel was closed over its title box', async () => {
    const { page, go } = await open(['One'], { width: 700, height: 700 });
    await go();
    const title = page.getByRole('textbox', { name: 'Chat title' });
    for (let i = 0; i < 2; i++) {
      await inBar(page, 'Rename');
      await title.waitFor();
      await page.locator('.scrim').click({ position: { x: 650, y: 350 } });
      await title.waitFor({ state: 'detached' });
    }
  }, T);

  it('with no folder picker, New chat in a small window shows the path box each time it is pressed', async () => {
    const { page, go } = await open(['One'], { width: 700, height: 700 });
    await go();
    const field = page.getByRole('textbox', { name: /Absolute folder path/ });
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'New chat', exact: true }).click();
      await field.waitFor();
      await page.locator('.scrim').click({ position: { x: 650, y: 350 } });
      await field.waitFor({ state: 'detached' });
    }
  }, T);

  it('the last entry of a long dropdown is inside the window and takes a click', async () => {
    const models = Array.from({ length: 30 }, (_, i) => `model-${String(i).padStart(2, '0')}`);
    const { page, go } = await open(['One'], { width: 1280, height: 520 }, models);
    await go();
    await openSetting(page, 'Providers');
    await page.getByRole('region', { name: 'Providers' }).locator('details.smore > summary').click();
    const drop = page.getByRole('combobox', { name: 'Add a fallback model' });
    await drop.waitFor();
    for (const top of [40, 220, 440]) {
      await drop.evaluate((el, y) => { const s = (el as unknown as { style: Record<string, string> }).style; s.position = 'fixed'; s.width = '200px'; s.left = '300px'; s.top = `${y}px`; }, top);
      await drop.click();
      const menu = page.locator('.dd-menu');
      await menu.waitFor();
      expect(await menu.evaluate((el) => { const m = el as unknown as { scrollHeight: number; clientHeight: number }; return m.scrollHeight > m.clientHeight; })).toBe(true);   // longer than its box, or this shows nothing
      const b = (await menu.boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(520);
      await drop.press('Escape');
      await menu.waitFor({ state: 'detached' });
    }
    await drop.click();
    await page.mouse.move(400, 300);
    await page.locator('.dd-menu').getByRole('option').last().click();   // the click scrolls the list, as a wheel does
    await page.locator('.dd-menu').waitFor({ state: 'detached' });
  }, T);
});
