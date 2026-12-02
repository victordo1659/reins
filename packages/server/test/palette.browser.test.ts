// W23 T5: the one popup for / and # in headless Chromium against a real server, the real loop on the fake Messages server, a home with one skill.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { tmpDir, request, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w23-t5/', import.meta.url)));
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('the / and # popup (W23 4)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('lists groups, filters by prefix, picks a skill chip, opens the Marketplace and closes on Escape', async () => {
    const w = await browserLoop([
      { text: 'ONE' },   // the message with the skill chip
      { tools: [{ name: 'reins_load', input: { id: 'skill:release-notes' } }], text: 'ONE' },   // a plain ask with the skill's trigger word: Reins suggests it, the model loads it
    ], {
      claudeSub: 'key',
      prep: (home) => {
        const dir = path.join(home, 'skills', 'release-notes');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: release-notes\ndescription: Write release notes from the git log\ntriggers: [zorblax]\n---\n\nRead the log, then write the notes.\n');
      },
      server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') },
    });
    close = w.close;
    fs.mkdirSync(SHOTS, { recursive: true });
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    const r = await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } });
    expect(r.status).toBe(200);
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${r.json.id}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const popup = page.getByRole('listbox', { name: 'Commands and skills' });
    const idle = () => page.locator('.statusbar [data-status="idle"]').waitFor();

    // a bare / shows the groups of this folder: the commands, the skill and the tags
    await box.fill('/');
    await popup.waitFor();
    const heads = popup.locator('.dd-group');
    await expect.poll(async () => (await heads.allInnerTexts()).map((s) => s.toLowerCase())).toEqual(expect.arrayContaining(['chat', 'app', 'skills', 'tags']));
    await popup.getByRole('option', { name: /release-notes/ }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'popup.png') });

    // Escape closes it
    await box.press('Escape');
    await popup.waitFor({ state: 'detached' });

    // the name prefix only: `rel` leaves the skill
    await box.fill('/rel');
    await expect.poll(() => popup.getByRole('option').count()).toBe(1);
    await page.screenshot({ path: path.join(SHOTS, 'filtered.png') });

    // Enter makes a chip; the send attaches the skill and says so in the chat
    await box.press('Enter');
    await page.locator('.chip.tag', { hasText: '/release-notes' }).waitFor();
    await box.fill('write release notes for the last commit');
    await box.press('Enter');
    await page.getByText('Skill release-notes is attached to this message.').waitFor();
    await idle();

    // a plain ask with the trigger word: the chat shows what Reins suggested, then the fake model loads the skill and the row says so
    await box.fill('zorblax the notes again');
    await box.press('Enter');
    await page.getByText('Suggested: skill:release-notes.').waitFor();
    await page.locator('details.tool summary', { hasText: 'Load skill:release-notes' }).waitFor();
    await idle();

    // /mods opens the Marketplace and posts nothing
    await box.fill('/mods');
    await box.press('Enter');   // the first Enter picks the item
    await box.press('Enter');   // the second sends it: the view opens
    await page.getByRole('dialog', { name: 'Marketplace' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Marketplace' }).waitFor({ state: 'hidden' });
    expect(await page.locator('.msg.user', { hasText: '/mods' }).count()).toBe(0);   // no message row holds it

    expect(errors).toEqual([]);
  }, T);
});
