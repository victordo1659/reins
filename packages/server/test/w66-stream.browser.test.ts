// W66: a reply grows on the page while the model writes it, a page that loads in the middle has its start, and its saved row takes its place once.
// The chats without a project stand first in the chat list. `SHOTS=<folder>` keeps pictures.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { skipWelcome, toChat } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = process.env.APP_DIST ?? fileURLToPath(new URL('../../app/dist/', import.meta.url));   // APP_DIST: a build beside the one in use
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 20_000;

describe.skipIf(skip)('a reply while it is written', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } await cleanup(); }, T);
  const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };

  it('grows, lives through a reload, and ends as one saved reply; a Stop leaves nothing', async () => {
    const browser = await chromium.launch();
    opened.push(() => browser.close());
    const { srv, cwd, fake, close } = await browserLoop([], { claudeSub: 'key', server: { appDir: APP, userHome: tmpDir() } });
    opened.push(close);
    const text = `FIRST words of the reply.\n\n${Array.from({ length: 40 }, (_, i) => `- point ${i + 1} of the list`).join('\n')}\n\nThe LAST words.`;
    fake.push({ text, split: 50, delayMs: 150 });
    const id = ((await request(srv, 'POST', '/api/sessions', { body: { cwd } })).json as { id: string }).id;

    const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await skipWelcome(page);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await toChat(page);

    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('go');
    await box.press('Enter');
    const live = page.locator('[data-live]');
    await live.waitFor();
    const size = async () => ((await live.count()) ? (await live.first().innerText()).length : 0);
    const early = await size();
    await expect.poll(size, { timeout: W }).toBeGreaterThan(early + 60);
    expect(await live.innerText()).not.toContain('LAST');
    // letter by letter: the hidden end of each piece shrinks over some frames and is gone before the next piece (150 ms)
    const hidden = await page.evaluate(`new Promise((ok) => {
      const seen = []; const t0 = performance.now();
      const look = () => { seen.push([...(CSS.highlights.get('unsaid') ?? [])].reduce((n, r) => n + r.toString().length, 0)); performance.now() - t0 < 1200 ? requestAnimationFrame(look) : ok(seen); };
      requestAnimationFrame(look);
    })`) as number[];
    expect(Math.min(...hidden)).toBe(0);
    expect(new Set(hidden).size).toBeGreaterThan(4);
    await shot(page, 'stream-1-half');

    await page.reload();
    await toChat(page);
    await live.waitFor();
    expect(await live.innerText()).toContain('FIRST words');   // not only what came after the reload

    // still being written, longer than the screen: the page follows its end
    await live.getByText('point 30 of the list').waitFor();
    await expect.poll(() => page.evaluate(`(() => { const r = document.querySelector('[data-live]').getBoundingClientRect(); return r.bottom < innerHeight && r.top < 0; })()`), { timeout: 2000 }).toBe(true);

    await page.getByText('The LAST words.').waitFor();
    await expect.poll(() => live.count(), { timeout: W }).toBe(0);
    expect(await page.getByText('FIRST words of the reply.').count()).toBe(1);
    await shot(page, 'stream-2-done');

    fake.push({ text: 'UNWANTED words that go on and on and on and on', split: 40, delayMs: 200 });
    await box.fill('again');
    await box.press('Enter');
    await live.waitFor();
    expect((await request(srv, 'POST', `/api/sessions/${id}/card`, { body: { text: '', kind: 'stop' } })).status).toBeLessThan(300);
    await expect.poll(() => page.getByText('UNWANTED').count(), { timeout: 5000 }).toBe(0);   // well before the 8 s the whole reply takes

    // one press starts a chat with no folder to pick, and its group stands first, above the folder that has a chat
    const chats = page.getByRole('navigation', { name: 'Chats' });
    await shot(page, 'quick-1-before');
    await chats.getByRole('button', { name: 'Quick chat', exact: true }).click();
    await expect.poll(async () => (await chats.locator('.group header .gname').allTextContents())[0], { timeout: W }).toBe('Chats');
    fake.push({ text: 'Hello with no project.' });
    await box.fill('hi');
    await box.press('Enter');
    await page.getByText('Hello with no project.').waitFor();
    await shot(page, 'quick-2-chat');
    expect(errors).toEqual([]);
  }, T);
});
