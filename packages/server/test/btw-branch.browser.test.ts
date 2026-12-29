// `/btw` and Branch in the built app, against the fake provider.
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

describe.skipIf(skip)('/btw and Branch', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('branches from a reply and from a message, and shows a side question with its answer', async () => {
    let folder = '';
    const w = await browserLoop([{ text: 'ONE' }, { text: 'TWO' }, { text: 'ASIDE' }], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    folder = w.cwd;
    browser = await chromium.launch();
    const page = await browser.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    const mine = page.locator('.msg.user');
    const reply = (text: string) => page.locator('.msg.agent', { hasText: text });
    const idle = () => page.locator('.statusbar [data-status="idle"]').waitFor();
    for (const [say, back] of [['first words', 'ONE'], ['second words', 'TWO']] as const) {
      await box.fill(say);
      await box.press('Enter');
      await reply(back).waitFor();
      await idle();
    }

    await box.fill('/btw what is this');
    await box.press('Escape');   // closes the command popup
    await box.press('Enter');
    await reply('ASIDE').getByText('side answer').waitFor();
    await mine.filter({ hasText: 'what is this' }).getByText('side question').waitFor();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-btw.png` });

    // from the second message: what came before it, and its words in the box
    await mine.filter({ hasText: 'second words' }).hover();
    await mine.filter({ hasText: 'second words' }).getByRole('button', { name: 'Branch' }).click();
    await reply('TWO').waitFor({ state: 'detached' });
    await reply('ONE').waitFor();
    expect(await mine.count()).toBe(1);
    await expect.poll(() => box.inputValue()).toBe('second words');
    await page.getByRole('navigation', { name: 'Chats' }).getByText('first words (branch)').waitFor();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-branch.png` });

    // from a reply: up to and with it, and an empty box
    await reply('ONE').hover();
    await reply('ONE').getByRole('button', { name: 'Branch from here' }).click();
    await expect.poll(() => w.store.listSessions().length).toBe(3);
    await expect.poll(() => box.inputValue()).toBe('');
    await reply('ONE').waitFor();
    expect(await mine.count()).toBe(1);
  }, T);
});
