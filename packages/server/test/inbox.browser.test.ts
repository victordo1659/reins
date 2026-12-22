// W53 T4: the Inbox. Headless Chromium against a real server with a fake model: a chat that waits, and a scheduled run that failed. No window, no folder picker.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { skipWelcome } from './browser-start.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('the Inbox (W53 T4)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  const open = async (url: string) => {
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const origin = new URL(url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    await page.goto(url);
    const views = (name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();
    await views('Inbox');
    return { page, errors, views, inbox: page.getByRole('main', { name: 'Inbox' }) };
  };

  it('the badge and the page count the queue question the same', async () => {
    const w = await bootLoop([]);
    await w.session();
    const { page, inbox, views } = await open(w.srv.url);
    const ask = { id: 'q1', words: 'A job waits to start.' };
    await page.route('**/api/jobs', async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: { ...(await res.json() as object), ask } }); });
    await page.route('**/api/running', async (route) => { const res = await route.fetch(); const body = await res.json() as { queue: object }; await route.fulfill({ response: res, json: { ...body, queue: { ...body.queue, ask } } }); });
    await page.reload();
    await views('Inbox');
    await inbox.getByRole('region', { name: 'Needs you' }).getByRole('button', { name: 'Start now' }).waitFor();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Inbox, 1 needs you', exact: true }).waitFor();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.context().close();
  }, T);

  it('both empty states show their words, and New job goes to Schedule', async () => {
    const w = await bootLoop([]);
    await w.session();
    const { page, errors, inbox } = await open(w.srv.url);
    await inbox.getByText('Nothing needs you.').waitFor();
    await inbox.getByText('No finished runs yet. A scheduled job puts its result here.').waitFor();
    await inbox.getByRole('button', { name: 'New job', exact: true }).click();
    await page.getByRole('main', { name: 'Schedule' }).waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);

  it('Allow answers the chat and the count drops; a failed run shows why; Run again starts it', async () => {
    const dir = tmpDir();
    const folder = tmpDir();
    fs.mkdirSync(path.join(dir, 'cron'), { recursive: true });
    const at = Date.now() - 60_000;
    fs.writeFileSync(path.join(dir, 'cron', 'jobs.json'), JSON.stringify([{
      id: 'j1', name: 'Nightly check', schedule: 'every 24h', prompt: 'look around', cwd: folder, deliver: [], paused: false, by: 'user', nextAt: Date.now() + 86_400_000,
      runs: [{ at, endedAt: at + 2000, status: 'failed', why: 'The model stopped with an error.' }],
    }]));
    const w = await bootLoop([{ tools: [{ name: shellToolName(process.platform), input: { command: 'echo hi' } }], text: 'done' }, { text: 'checked' }], { dir });
    const chat = await w.session();
    await w.say(chat, 'go');
    const { page, errors, views, inbox } = await open(w.srv.url);

    const needs = inbox.getByRole('region', { name: 'Needs you' });
    await needs.getByRole('button', { name: 'Allow', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Inbox, 1 needs you', exact: true }).waitFor();

    const done = inbox.getByRole('region', { name: 'Finished' });
    const failed = done.locator('.lrow', { hasText: 'Nightly check' });
    await failed.waitFor();
    expect(await failed.getAttribute('data-tone')).toBe('bad');
    expect(await failed.innerText()).toContain('failed');
    expect(await failed.innerText()).toContain('The model stopped with an error.');
    await failed.getByRole('img', { name: 'New' }).waitFor();

    await needs.getByRole('button', { name: 'Allow', exact: true }).click();
    await inbox.getByText('Nothing needs you.').waitFor();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Inbox', exact: true }).waitFor();

    await failed.getByRole('button', { name: 'Run again', exact: true }).click();
    await page.getByRole('status').getByText('Started.').waitFor();
    await expect.poll(async () => (await w.api('GET', '/api/cron')).json.jobs[0].runs.length, { timeout: W }).toBe(2);
    await expect.poll(() => done.locator('.lrow', { hasText: 'Nightly check' }).count(), { timeout: W }).toBe(2);

    // the dots are gone after the page was closed once
    await views('Schedule');
    await views('Inbox');
    await failed.last().waitFor();
    await expect.poll(() => done.getByRole('img', { name: 'New' }).count()).toBe(0);
    const text = await inbox.innerText();
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('—');
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);
});
