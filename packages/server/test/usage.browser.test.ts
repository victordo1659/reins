// W55 T8: the Usage page and the live figures. Headless Chromium against the built app and a real server with a fake model, in temp homes.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { skipWelcome } from './browser-start.js';
import { askedQuestion, bootLoop, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 300_000;
const W = 30_000;


async function openApp(browser: Browser, url: string) {
  const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await skipWelcome(page);
  page.setDefaultTimeout(W);
  const origin = new URL(url).origin;
  await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
    const p = new URL(route.request().url()).pathname;
    const f = path.join(APP, p === '/' ? 'index.html' : p);
    return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { page, errors };
}

describe.skipIf(skip)('the Usage page in the browser (W55 T8)', () => {
  let browser: Browser | undefined;
  
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  it('shows the cost so far while a second call is held, keeps it over a reload, then shows the final one', async () => {
    const w = await bootLoop();
    w.fake.push(
      { toolCalls: [{ id: 'toolu_0', name: shellToolName(process.platform), args: JSON.stringify({ command: `node -e "require('fs').writeFileSync('a.txt','A')"` }) }], usage: { input_tokens: 10_000 } },
      { text: 'DONE', usage: { input_tokens: 20_000 } },
    );
    const id = await w.session();
    browser ??= await chromium.launch();
    const { page, errors } = await openApp(browser, w.srv.url);
    await page.goto(`${w.srv.url}&s=${id}&v=sessions`);
    const bar = page.locator('.statusbar');
    const cost = () => bar.locator('[data-key="cost"]').innerText();
    await bar.locator('[data-key="cost"]').waitFor();
    await w.say(id, 'go');
    const question = await askedQuestion(w.store, id, 'tool', W);
    // The first call has ended and asks to run its command; the second is not made yet.
    await expect.poll(cost, { timeout: W }).toBe('$0.010 so far');
    await expect.poll(() => bar.locator('[data-key="context"]').innerText()).toContain('at least 5% full');
    await page.reload();
    await expect.poll(cost, { timeout: W }).toBe('$0.010 so far');
    await w.answer(id, question.id, 'y');
    await w.settled(id, 1, W);
    await expect.poll(cost, { timeout: W }).toBe('$0.030');
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);
});
