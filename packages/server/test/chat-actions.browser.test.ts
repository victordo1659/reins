// W42 T5: Copy, Retry, Resend, Edit and Esc to stop, in the built app against the fake provider. Each hold is a turn the fake delays (`hangMs`).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const HOLD = 60_000;

describe.skipIf(skip)('chat actions', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  async function open(turns: Parameters<typeof browserLoop>[0]) {
    await browser?.close();
    await close?.();
    let folder = '';
    const w = await browserLoop(turns, { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    folder = w.cwd;
    browser = await chromium.launch();
    const ctx = await browser.newContext();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await ctx.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    return { w, page, box };
  }
  const send = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter'); };
  const idle = (page: Page) => page.locator('.statusbar [data-status="idle"]').waitFor();

  it('Copy reply copies the reply and the button says Copied', async () => {
    const { page } = await open([{ text: 'THE REPLY' }]);
    await send(page, 'hello');
    const reply = page.locator('.msg.agent', { hasText: 'THE REPLY' });
    await reply.waitFor();
    await reply.hover();
    await reply.getByRole('button', { name: 'Copy reply' }).click();
    await reply.getByRole('button', { name: 'Copied' }).waitFor();
    expect(await page.evaluate(() => (navigator as unknown as { clipboard: { readText(): Promise<string> } }).clipboard.readText())).toBe('THE REPLY');
    await page.locator('.msg.user', { hasText: 'hello' }).getByRole('button', { name: 'Copy message' }).waitFor({ state: 'attached' });
    await idle(page);
  }, T);

  it('Retry after a failed turn, and Resend, post the message again and a reply follows', async () => {
    const { w, page } = await open([{ text: 'ONE' }, { text: 'TWO' }, { text: 'THREE' }]);
    await send(page, 'say it');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle(page);
    const id = w.store.listSessions()[0]!.id;
    w.store.appendLog(id, { type: 'turn_failed', data: { error: 'Not logged in to Claude.', login: 'claude-sub' } });   // only a login failure is drawn as its own row; the feed folds any other into the turn's line
    await page.reload();   // a seeded row reaches the page on a fresh read
    const failed = page.locator('.row.bad', { hasText: 'Not logged in to Claude.' });
    await failed.waitFor();
    await failed.getByRole('button', { name: 'Retry' }).click();
    await page.locator('.msg.agent', { hasText: 'TWO' }).waitFor();
    expect(await page.locator('.msg.user', { hasText: 'say it' }).count()).toBe(2);
    await idle(page);
    await page.locator('.msg.user', { hasText: 'say it' }).last().getByRole('button', { name: 'Resend' }).click();
    await page.locator('.msg.agent', { hasText: 'THREE' }).waitFor();
    expect(await page.locator('.msg.user', { hasText: 'say it' }).count()).toBe(3);
    await idle(page);
  }, T);

  it('Edit puts the message text in the box (needs T6 merged)', async () => {
    const { page, box } = await open([{ text: 'ONE' }]);
    await send(page, 'first words');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle(page);
    await page.locator('.msg.user', { hasText: 'first words' }).getByRole('button', { name: 'Edit' }).click();
    expect(await box.inputValue()).toBe('first words');
  }, T);

  it('Esc in the box stops a busy turn', async () => {
    const { page, box } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    for (const b of await page.getByRole('button', { name: 'Stop', exact: true }).all()) expect(await b.getAttribute('title')).toBe('Stop (Esc)');
    expect(await page.getByRole('button', { name: 'Stop', exact: true }).count()).toBeGreaterThan(0);
    await box.focus();
    await page.keyboard.press('Escape');
    await idle(page);
  }, T);

  it('Esc closes the command bar and the turn goes on', async () => {
    const { page, box } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    await box.focus();
    await page.keyboard.press('ControlOrMeta+K');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await bar.waitFor();
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);

  it('Esc in the rename box closes it and the turn goes on', async () => {
    const { page } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    await page.getByRole('navigation', { name: 'Chats' }).locator('button.item').first().dblclick();
    const rename = page.getByRole('textbox', { name: 'Chat title' });
    await rename.waitFor();
    await page.keyboard.press('Escape');
    await rename.waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);

  it('Esc while typing in a box inside the log (an answer, a test command) leaves the turn going', async () => {
    const { page } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    // stands in for a question card's reason box: any text box drawn inside the log
    await page.evaluate(`{ const i = document.createElement('input'); i.setAttribute('aria-label', 'Answer'); document.querySelector('.sx-feed').append(i); }`);
    await page.getByRole('textbox', { name: 'Answer' }).focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);
});
