// W49 T3: the app shows what the person did at once: the message, the Auto-approve switch, the recall line.
// Headless Chromium against a real server with a fake model; the live stream is held with page.route so only the app's own work shows.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page, type Route } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('the app shows what you did at once (W49 T3)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  /** The page on the chat. `held`: the live stream never answers until `release()`. */
  async function open(w: LoopWorld, id: string, o: { hold?: boolean } = {}) {
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const origin = new URL(w.srv.url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    const held: Route[] = [];
    let hold = o.hold ?? false;
    await page.route('**/api/stream*', (route) => { if (hold) held.push(route); else void route.continue(); });
    await page.goto(w.srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    return { page, release: async () => { hold = false; for (const r of held.splice(0)) await r.continue(); }, hold: () => { hold = true; } };
  }
  const yos = (page: Page) => page.locator('.msg.user .txt', { hasText: /^yo$/ });

  it('1 and 2: "yo" shows at once with the stream held, and only once when the stream comes', async () => {
    const w = await bootLoop([{ text: 'hi' }]);
    const id = await w.session();
    const { page, release } = await open(w, id, { hold: true });
    await page.getByRole('textbox').fill('yo');
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Send' }).click();
    await yos(page).waitFor({ timeout: 300 });
    expect(Date.now() - t0).toBeLessThan(1000);
    await release();
    await page.getByText('hi', { exact: true }).waitFor();
    expect(await yos(page).count()).toBe(1);
  }, T);

  it('3: a post that fails takes the pending row away, says why, and the text is back in the box', async () => {
    const w = await bootLoop([{ text: 'hi' }]);
    const id = await w.session();
    const { page } = await open(w, id, { hold: true });
    await page.route('**/api/sessions/*/message', (route) => route.fulfill({ status: 500, json: { error: 'The model is not ready.' } }));
    await page.getByRole('textbox').fill('yo');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('The model is not ready.').first().waitFor();
    expect(await yos(page).count()).toBe(0);
    expect(await page.getByRole('textbox').inputValue()).toBe('yo');
  }, T);

  it('4 and 5: the switch is on at once; a failing save puts it back off and says why', async () => {
    const w = await bootLoop([]);
    const id = await w.session();
    const { page } = await open(w, id, { hold: true });
    const sw = page.getByRole('switch', { name: 'Auto-approve' });
    await sw.click();
    await sw.waitFor();
    expect(await sw.isChecked()).toBe(true);
    await page.getByText('Saved.').first().waitFor();
    await sw.click();   // off again, saved
    await page.route('**/api/sessions/*/settings', (route) => route.fulfill({ status: 500, json: { error: 'Could not save.' } }));
    await sw.click();
    await page.getByText('Could not save.').first().waitFor();
    expect(await sw.isChecked()).toBe(false);
  }, T);

  it('6: two sends of the same text give two rows', async () => {
    const w = await bootLoop([{ text: 'a' }, { text: 'b' }]);
    const id = await w.session();
    const { page, release } = await open(w, id, { hold: true });
    for (let i = 0; i < 2; i++) {
      await page.getByRole('textbox').fill('yo');
      await page.getByRole('button', { name: 'Send' }).click();
      await page.locator('.msg.user').nth(i).waitFor();
    }
    expect(await yos(page).count()).toBe(2);
    await release();
    await page.getByText('b', { exact: true }).waitFor();
    expect(await yos(page).count()).toBe(2);
  }, T);

  it('7: a recall row is one closed line', async () => {
    const w = await bootLoop([{ text: 'hi' }]);
    const id = await w.session();
    w.store.appendLog(id, { type: 'memory', data: { op: 'recall', backend: 'b', items: Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, kind: 'k', title: `T${i}` })), tokens: 100, ms: 5 } });
    const { page } = await open(w, id);
    await page.getByText('Memory: 9 notes').waitFor();
    expect(await page.locator('.mem-row details').first().getAttribute('open')).toBeNull();
  }, T);
});
