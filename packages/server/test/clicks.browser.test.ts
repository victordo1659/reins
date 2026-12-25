// W53 T12: plan section 7, five jobs. Each must be done in no more clicks than the "New" column says.
// Build first. Headless, a temp home, a fake model, a stubbed folder picker.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { browserLoop, cleanup } from './browser-loop.js';
import { skipWelcome } from './browser-start.js';
import { request, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const T = 180_000;

describe.skipIf(!fs.existsSync(path.join(APP, 'index.html')))('the click counts (W53 plan section 7)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('start a chat, find an old one, see what needs me, see why a run failed, turn a mod off', async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'cron'), { recursive: true });
    const at = Date.now() - 60_000;
    fs.writeFileSync(path.join(dir, 'cron', 'jobs.json'), JSON.stringify([{
      id: 'j1', name: 'Nightly check', schedule: 'every 24h', prompt: 'look around', cwd: tmpDir(), deliver: [], paused: false, by: 'user', nextAt: Date.now() + 86_400_000,
      runs: [{ at, endedAt: at + 2000, status: 'failed', why: 'The model stopped with an error.' }],
    }]));
    const catalogDir = tmpDir();
    fs.mkdirSync(path.join(catalogDir, 'beta'));
    fs.writeFileSync(path.join(catalogDir, 'beta', 'mod.json'), fs.readFileSync(fileURLToPath(new URL('./fixtures/catalog/beta/mod.json', import.meta.url)), 'utf8').replaceAll('__PORT__', '9'));   // nothing is ever called
    const w = await browserLoop([
      { text: 'hello' },
      { tools: [{ name: shellToolName(process.platform), input: { command: 'echo hi' } }], text: 'done' },
    ], { dir, server: { appDir: APP, catalogDir, pickFolder: async () => '' } });
    close = w.close;
    const chat = async (text: string, until_: string) => {
      const id = ((await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd, engine: w.engine } })).json as { id: string }).id;
      await request(w.srv, 'POST', `/api/sessions/${id}/message`, { body: { text } });
      await until(() => w.store.readLog(id).some((r) => r.type === until_ || JSON.stringify(r.data ?? '').includes(until_)), 30_000);
    };
    await chat('The old chat', 'turn_ended');
    await chat('The waiting chat', 'question');

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const views = page.getByRole('navigation', { name: 'Views' });
    const chats = page.getByRole('navigation', { name: 'Chats' });

    /** One job, from a fresh page: every click goes through `click`, and there are at most `most`. */
    const job = async (name: string, most: number, go: (click: (l: Locator) => Promise<void>) => Promise<void>) => {
      await page.goto(w.srv.url);
      await views.waitFor();
      let n = 0;
      await go(async (l) => { n++; await l.click(); });
      expect(n, name).toBeLessThanOrEqual(most);
    };

    await job('see what needs me', 1, async (click) => {
      await click(views.getByRole('button', { name: /^Inbox/ }));
      await page.getByRole('region', { name: 'Needs you' }).getByRole('button', { name: 'Allow', exact: true }).waitFor();
    });
    await job('see why a scheduled run failed', 1, async (click) => {
      await click(views.getByRole('button', { name: /^Inbox/ }));
      await page.getByRole('region', { name: 'Finished' }).getByText('The model stopped with an error.').waitFor();
    });
    await job('find an old chat', 2, async (click) => {
      await click(page.locator('.side .search'));
      await click(page.getByRole('option', { name: /The old chat/ }).first());
      await page.getByRole('region', { name: 'Run log' }).getByText('hello').waitFor();
    });
    // 3 since W65: the groups of Mods start folded (the owner's wish)
    await job('turn a mod off', 3, async (click) => {
      await click(views.getByRole('button', { name: 'Mods', exact: true }));
      await click(page.getByRole('main', { name: 'Mods' }).getByRole('button', { name: /^Providers/ }));
      const sw = page.locator('li.lrow[data-id="chatgpt-sub"]').getByRole('switch');
      await click(sw);
      await expect.poll(() => sw.isChecked()).toBe(false);
    });
    // the button on a mod's page must be seen: Playwright also clicks one with opacity 0
    await job('add a mod from its page', 4, async (click) => {
      await click(views.getByRole('button', { name: 'Mods', exact: true }));
      const mods = page.getByRole('main', { name: 'Mods' });
      await click(mods.getByRole('tab', { name: /^Browse/ }));
      await click(mods.locator('li.lrow[data-id="beta"] .ropen'));
      const acts = mods.locator('aside.mdetail .acts');
      const add = acts.getByRole('button', { name: 'Add', exact: true });
      await add.waitFor();
      expect(await acts.evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).opacity), 'Add can be seen').toBe('1');
      await click(add);
    });
    await job('start a chat in a folder you use', 1, async (click) => {
      const before = await chats.locator('button.item').count();
      await click(chats.getByRole('button', { name: `New chat in ${path.basename(w.cwd)}` }));
      await expect.poll(() => chats.locator('button.item').count()).toBe(before + 1);
      await page.locator('#chat-input').waitFor();
    });
    expect(errors).toEqual([]);
  }, T);
});
