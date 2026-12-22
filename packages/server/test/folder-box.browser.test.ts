// W49 T4: the path box at the front door: suggestions as you type, Enter opens a chat, Recent folders open with one click, and the chooser's toast turns into a hint after 5 s.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;

describe.skipIf(skip)('the folder path box', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('suggests while typing, opens on Enter, lists Recent folders, and the toast becomes a hint after 5 s', async () => {
    const root = fs.realpathSync.native(tmpDir());
    const coding = path.join(root, 'coding');
    fs.mkdirSync(coding);
    fs.mkdirSync(path.join(root, 'other'));
    const w = await browserLoop([], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: () => new Promise<string | null>(() => {}) } });
    close = w.close;
    browser = await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.clock.install();
    await page.goto(w.srv.url);
    const door = page.getByRole('main', { name: 'Front door' });
    await door.waitFor();
    const box = door.getByRole('textbox', { name: 'Folder path' });

    // the chooser never answers: the toast, then after 5 s the hint, and the path box has the keys
    await door.getByRole('button', { name: 'Open a project folder' }).click();
    const toast = page.getByRole('status').filter({ hasText: 'A folder window opened on your computer.' });
    await toast.waitFor();
    await page.clock.fastForward(5000);
    await page.getByRole('status').filter({ hasText: 'Not seeing the folder window? Type the path in the box.' }).waitFor();
    expect(await page.evaluate("document.activeElement?.getAttribute('aria-label')")).toBe('Folder path');

    // suggestions
    await box.fill(`${root}${path.sep}cod`);
    const list = door.getByRole('list', { name: 'Folder suggestions' });
    await list.getByRole('button', { name: coding, exact: true }).waitFor();
    expect(await list.getByRole('button').count()).toBe(1);
    await box.fill(`${root}${path.sep}`);
    await list.getByRole('button', { name: path.join(root, 'other'), exact: true }).waitFor();

    // Enter on a whole path opens a chat there, fast
    await box.fill(coding);
    const t0 = Date.now();
    await box.press('Enter');
    await page.getByRole('textbox', { name: 'Message' }).waitFor({ timeout: 300 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(w.store.listSessions().map((s) => s.cwd)).toEqual([coding]);

    // Recent folders: one click
    await page.evaluate('location.hash = "v=start"');
    await page.reload();
    await door.waitFor();
    await door.getByRole('region', { name: 'Recent folders' }).getByRole('button', { name: 'coding', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message' }).waitFor({ timeout: 300 });
  }, T);
});