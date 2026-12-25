// W65: the AI's task list above the text box; long pages draw a part and grow while the person scrolls; the groups of Mods start folded.
// Headless Chromium on the built app against a real server; the rows are written to the store.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { skipWelcome } from './browser-start.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000, W = 30_000, CHATS = 75;

describe.skipIf(skip)('long pages and the task list (W65)', () => {
  let browser: Browser | undefined;
  let w: Awaited<ReturnType<typeof browserLoop>> | undefined;
  const ids: string[] = [];
  beforeAll(async () => {
    w = await browserLoop([], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    for (let i = 0; i < CHATS; i++) ids.push((await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string);
    browser = await chromium.launch();
  }, T);
  afterAll(async () => { await browser?.close(); await w?.close(); await cleanup(); }, T);
  async function open(hash: string): Promise<Page> {
    const page = await (await browser!.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w!.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = '${hash}'`);
    return page;
  }

  it('Agents draws 30 rows, and all of them once the person scrolls down', async () => {
    const page = await open('v=agents');
    const rows = page.locator('.agents .ag');
    await rows.first().waitFor();
    expect(await rows.count()).toBe(30);
    for (let i = 0; i < 30 && (await rows.count()) < CHATS; i++) { await page.locator('main.page').evaluate((el: any) => { el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(100); }
    expect(await rows.count()).toBe(CHATS);
    expect(await page.locator('.grow-end').count()).toBe(0);
    await page.context().close();
  }, T);

  it('Back from a job past the first 30 finds its row, with the focus on it', async () => {
    for (let i = 1; i <= 45; i++) expect((await request(w!.srv, 'POST', '/api/cron', { body: { name: `Job ${i}`, schedule: 'every 24h', prompt: 'look', cwd: w!.cwd } })).status).toBeLessThan(300);
    const page = await open('v=schedule');
    const main = page.getByRole('main', { name: 'Schedule' }), rows = main.locator('li.lrow .ropen');
    await rows.first().waitFor();
    expect(await rows.count()).toBe(30);
    for (let i = 0; i < 30 && (await rows.count()) < 45; i++) { await page.locator('main.page').evaluate((el: any) => { el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(100); }
    const name = await rows.nth(40).innerText();
    await rows.nth(40).click();
    await main.locator('.pback button').click();
    await expect.poll(() => page.evaluate('document.activeElement.textContent'), { timeout: W }).toBe(name);
    await page.context().close();
  }, T);

  it('Mods opens as its groups; a press draws one, a search shows the matches at once, and the group is still open later', async () => {
    const page = await open('v=mods');
    const main = page.getByRole('main', { name: 'Mods' }), rows = main.locator('li.lrow'), heads = main.locator('.pfold');
    await heads.first().waitFor();
    expect(await rows.count()).toBe(0);
    const head = main.getByRole('button', { name: /^Providers/ });
    await head.click();
    expect(await head.getAttribute('aria-expanded')).toBe('true');
    const open1 = await rows.count();
    expect(open1).toBeGreaterThan(0);
    await main.getByRole('searchbox', { name: 'Search mods' }).fill('knowl');
    await expect.poll(() => heads.count()).toBe(0);
    expect(await rows.count()).toBeGreaterThan(0);
    await main.getByRole('searchbox', { name: 'Search mods' }).fill('');
    await head.waitFor();
    await expect.poll(() => rows.count()).toBe(open1);
    await page.context().close();
  }, T);

  it('the task list says where the AI is, opens to the whole list, and keeps that over a reload', async () => {
    const id = ids[0]!, add = (type: string, data: unknown) => w!.store.appendLog(id, { type, data });
    const list = (...at: string[]) => add('engine', { type: 'tool_call', tool: 'TodoWrite', input: { todos: at.map((status, i) => ({ content: `Task ${i + 1}`, status })) } });
    add('message', { role: 'user', text: 'do three things' });
    const page = await open(`s=${id}&v=sessions`);
    await page.locator('#chat-input').waitFor();
    const box = page.getByRole('region', { name: 'Task list' });
    expect(await box.count()).toBe(0);
    // written behind the server's back, so the page reads them at a reload
    list('completed', 'in_progress', 'pending');
    await page.reload();
    await box.waitFor();
    expect((await box.innerText()).replace(/\s+/g, ' ')).toContain('1 of 3 done');
    expect(await box.locator('li').count()).toBe(0);
    await box.getByRole('button').click();
    expect(await box.locator('li').allInnerTexts()).toEqual(['Task 1', 'Task 2', 'Task 3']);
    expect(await box.getByRole('img', { name: 'Now' }).count()).toBe(1);
    list('completed', 'completed', 'completed');
    await page.reload();
    await box.getByText('3 of 3 done').waitFor();
    expect(await box.locator('li').count()).toBe(3);
    add('message', { role: 'user', text: 'thanks, now something else' });
    await page.reload();
    await page.locator('#chat-input').waitFor();
    await page.getByText('thanks, now something else').first().waitFor();
    expect(await box.count()).toBe(0);
    await page.context().close();
  }, T);
});
