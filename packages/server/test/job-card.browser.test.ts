// W5 V1b (spec 13.3): the job card of a chat whose model edits files: its words, See changes, Keep, Restore with its preview, Put files back and
// Undo restore, and the browser's Back and Forward. Headless Chromium, the built app, a real server and the real loop on the fake Messages server; the project folder is not a git repo.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { chosen, skipWelcome } from './browser-start.js';
import type { Server } from '../src/server.js';
import type { Store } from '../src/store.js';
import { browserLoop } from './browser-loop.js';
import { tmpDir, request, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1b/', import.meta.url)));
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('job card and restore (W5 5.5, 5.6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('one job: the card names files, check and times; See changes, Keep, Restore preview, Put files back, Undo restore, Back and Forward', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    // the job rewrites cart.js, adds cart.test.js and empties .gitignore, which un-hides ignored.log (it was there before the job)
    const w = await browserLoop([
      { on: 'fix the discount', tools: [{ name: 'Read', input: { file_path: 'cart.js' } }, { name: 'Read', input: { file_path: '.gitignore' } }, { name: 'Write', input: { file_path: 'cart.js', content: 'export const total = (a) => a * 0.9;\n' } }, { name: 'Write', input: { file_path: 'cart.test.js', content: 'test\n' } }, { name: 'Write', input: { file_path: '.gitignore', content: '' } }] },
      { on: 'tweak it', tools: [{ name: 'Write', input: { file_path: 'tweak.txt', content: 'x\n' } }] },
    ], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    store = w.store;
    srv = w.srv;
    const dir = w.cwd;
    const BEFORE = { 'cart.js': 'export const total = (a) => a;\n', '.gitignore': 'ignored.log\n', 'ignored.log': 'kept\n' };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'node -e 0' } }));
    for (const [f, t] of Object.entries(BEFORE)) fs.writeFileSync(path.join(dir, f), t);
    const disk = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : undefined);

    const made = await request(srv, 'POST', '/api/sessions', { body: { cwd: dir } });
    expect((await request(srv, 'PUT', '/api/check', { body: { cwd: dir, command: 'npm test' } })).status).toBe(200);   // a chat must be open on the folder
    const id = made.json.id as string;
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const shot = (n: string) => page.screenshot({ path: path.join(SHOTS, `job-card-${n}.png`) });

    await page.goto(srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('fix the discount');
    await box.press('Enter');
    const card = page.getByRole('region', { name: 'Job card' });
    await card.waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();   // the job ends with its point and check

    // 1. the card: times, files, the check, and the four choices
    expect((await card.locator('.pt-head').textContent()) ?? '').toMatch(/^Job \d\d:\d\d( to \d\d:\d\d)? · \S+/);
    const lines = (await card.locator('.pt-line').allTextContents()).join('\n');
    expect(lines).toMatch(/Changed 4 files: /);
    expect(lines).toMatch(/cart\.js \+1 -1/);
    expect(lines).toMatch(/cart\.test\.js new/);
    expect(lines).toMatch(/\.gitignore /);
    expect(lines).toMatch(/Check passed: npm test · /);
    for (const name of ['Keep', 'Revise', 'Restore', 'See changes']) await card.getByRole('button', { name, exact: true }).waitFor();
    await shot('01-card');
    const rowsNow = store.readLog(id);
    const point = rowsNow.find((r) => r.type === 'point')!;
    expect(rowsNow.filter((r) => r.type === 'point').length).toBe(1);
    expect(rowsNow.indexOf(point)).toBeLessThan(rowsNow.map((r) => r.type).lastIndexOf('status'));   // the card comes before the idle status
    const pid = (point.data as { id: string }).id;
    expect(disk('cart.js')).toBe('export const total = (a) => a * 0.9;\n');

    // 2. See changes opens that job's patch; the address holds c=; Back returns to the chat and drops it
    await card.getByRole('button', { name: 'See changes' }).click();
    const changes = page.getByRole('main', { name: 'Changes' });
    await changes.waitFor();
    expect(page.url()).toContain(`c=${pid}`);
    await changes.getByRole('combobox', { name: 'Show' }).waitFor();
    expect(await chosen(changes.getByRole('combobox', { name: 'Show' }))).toBe(pid);
    const files = changes.getByRole('navigation', { name: 'Changed files' });
    await files.getByRole('button', { name: /cart\.js/ }).waitFor();
    await files.getByRole('button', { name: /cart\.js/ }).click();
    await changes.locator('.jobdiff').getByText('+export const total = (a) => a * 0.9;', { exact: false }).waitFor();
    await changes.locator('.jobdiff').getByText('-export const total = (a) => a;', { exact: false }).waitFor();
    await shot('02-changes');
    await changes.getByRole('button', { name: 'Back' }).click();
    await changes.waitFor({ state: 'detached' });
    await card.waitFor();
    expect(page.url()).not.toContain('c=');
    // the browser's Back goes to the Changes view the Back button left (the button adds an address of its own), Forward returns to the chat on its Chat tab
    await page.goBack();
    await page.waitForURL(/c=/);
    await changes.waitFor();
    await page.goForward();
    await card.waitFor();
    await changes.waitFor({ state: 'detached' });
    expect(page.url()).not.toContain('c=');
    expect(page.url()).not.toContain('t=');
    expect(await box.isVisible()).toBe(true);

    // 3. Restore preview lists the exact files, and the ignored file that stays
    await card.getByRole('button', { name: 'Restore', exact: true }).click();
    const preview = page.getByRole('region', { name: 'Restore preview' });
    await preview.waitFor();
    const items = preview.locator('ul.rp-files li');
    await items.first().waitFor();
    const text = (await items.allTextContents()).join('\n');
    expect(await items.count()).toBe(4);
    expect(text).toMatch(/cart\.js goes back \(\+1 -1\)/);
    expect(text).toMatch(/cart\.test\.js is removed \(made after \d\d:\d\d\)/);
    expect(text).toMatch(/\.gitignore goes back/);
    expect(text).toMatch(/ignored\.log stays \(it was there before \d\d:\d\d; git ignored it then\)/);
    await shot('03-restore-preview');
    // nothing is touched by looking
    expect(disk('cart.js')).toBe('export const total = (a) => a * 0.9;\n');

    // 4. Put files back: the card says Restored with Undo restore, and the disk is as it was (the ignored file untouched)
    // the POST waits 800 ms, so the words that say it is working are on screen first
    await page.route(/\/restore$/, async (route) => { if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 800)); await route.continue(); });
    await preview.getByRole('button', { name: 'Put files back' }).click();
    await preview.getByRole('status').getByText('Putting files back...').waitFor();
    await preview.waitFor({ state: 'detached' });
    await page.unroute(/\/restore$/);
    await card.getByText(/^Restored \d\d:\d\d/).waitFor();
    expect(disk('cart.js')).toBe(BEFORE['cart.js']);
    expect(disk('cart.test.js')).toBeUndefined();
    expect(disk('.gitignore')).toBe(BEFORE['.gitignore']);
    expect(disk('ignored.log')).toBe(BEFORE['ignored.log']);
    expect(disk('package.json')).toContain('"test"');
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);   // the folder never gains a .git
    await shot('04-restored');

    // 5. Undo restore brings the job's files back
    await card.getByRole('button', { name: 'Undo restore' }).click();
    const again = page.getByRole('region', { name: 'Restore preview' });
    await again.getByText(/before the restore/).waitFor();
    await again.getByRole('button', { name: 'Put files back' }).click();
    await again.waitFor({ state: 'detached' });
    await expect.poll(() => disk('cart.test.js')).toBe('test\n');
    expect(disk('cart.js')).toBe('export const total = (a) => a * 0.9;\n');
    expect(disk('cart.test.js')).toBe('test\n');
    expect(disk('.gitignore')).toBe('');
    expect(disk('ignored.log')).toBe(BEFORE['ignored.log']);
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
    await shot('05-undone');

    // 6. a second job: Keep folds its card (no Keep or Revise; a Kept line with the later actions) and Restore waits under More
    await box.fill('tweak it');
    await box.press('Enter');
    const second = page.getByRole('region', { name: 'Job card' }).nth(1);
    await second.waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await second.getByText('Changed 1 file: tweak.txt new', { exact: false }).waitFor();
    await second.getByRole('button', { name: 'Keep', exact: true }).click();
    await second.getByText(/^Kept \d\d:\d\d/).waitFor();
    expect(await second.getByRole('button', { name: 'Keep', exact: true }).count()).toBe(0);
    expect(await second.getByRole('button', { name: 'Revise', exact: true }).count()).toBe(0);
    await second.getByRole('button', { name: 'See changes', exact: true }).waitFor();
    expect(await second.getByRole('button', { name: 'Save as playbook', exact: true }).isVisible()).toBe(false);   // under More (W67)
    expect(await second.getByRole('button', { name: 'Remember something' }).count()).toBe(0);   // note drafts are gone (W6 U3)
    expect(await second.getByRole('button', { name: 'Restore', exact: true }).isVisible()).toBe(false);
    await second.getByLabel('More').click();
    for (const name of ['Restore', 'Save as playbook']) await second.getByRole('button', { name, exact: true }).waitFor();
    await shot('06-kept');

    expect(errors).toEqual([]);
    expect(bad).toEqual([]);
  }, T);
});
