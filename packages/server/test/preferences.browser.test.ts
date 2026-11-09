// W4 D1: the Preferences tab of the Memory page by keyboard, in the built app in headless Chromium against a real server with the fake memory backend.
// One server and one browser boot. Nothing here waits on a timer: every change is a request and a reply.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const EMPTY = 'No preferences yet. Add one, or use "Make this a preference" on a message you sent.';
const KEPT = 'Preferences are kept per project.';
const HIDDEN_WORDS = 'Hidden preferences are not sent. Show them again any time.';

describe.skipIf(skip)('W4 D1 the Preferences tab by keyboard', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('adds, edits, hides and shows a preference, counts them, and keeps focus where the work is', async () => {
    const folder = tmpDir();
    const f = fakeMemory();
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: f.factory,
    });
    const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-code' }) });
    expect(r.ok).toBe(true);
    const served = async (hidden = false): Promise<Array<{ text: string; hidden: boolean }>> => {
      const q = `cwd=${encodeURIComponent(folder)}${hidden ? '&hidden=1' : ''}`;
      const got = await fetch(new URL(`/api/memory/preferences?${q}`, srv!.url), { headers: { Authorization: `Bearer ${srv!.token}` } });
      return (await got.json() as { preferences: Array<{ text: string; hidden: boolean }> }).preferences;
    };

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await context.newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let refusing = false;   // the one refused save below makes the browser log its status; nothing else may log an error
    page.on('console', (m) => { if (m.type() === 'error' && !refusing) errors.push(m.text()); });

    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    const focused = (l: Locator) => l.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'));
    const tabs = page.getByRole('tablist');
    const prefsTab = tabs.getByRole('tab', { name: /^Preferences/ });
    const box = page.getByRole('textbox', { name: 'Add a preference' });
    const add = page.getByRole('button', { name: 'Add', exact: true });
    const list = page.getByRole('list', { name: 'Preferences' });
    const row = (text: string) => list.getByRole('listitem').filter({ hasText: text });
    const hiddenToo = page.getByRole('checkbox', { name: 'Hidden too' });

    // 1. Memory, then the Preferences tab by the arrow key from Notes; the empty words and the per-project line
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    await press(page.getByRole('button', { name: 'Memory', exact: true }));
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    await tabs.getByRole('tab', { name: /^Notes/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => prefsTab.getAttribute('aria-selected')).toBe('true');
    await page.getByText(EMPTY, { exact: true }).waitFor();
    await page.getByText(KEPT, { exact: true }).waitFor();
    expect(await prefsTab.innerText()).toBe('Preferences');

    // 2. type and Add: the line shows, the counter says 1 of 50, focus is back in the empty box, the tab label counts
    // polish: the Add button of an empty box is dimmed by colour but keeps a full-strength border
    expect(await add.isDisabled()).toBe(true);
    expect(await add.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { opacity: string } }).getComputedStyle(el).opacity)).toBe('1');
    await box.fill('Run tests with vitest.');
    await press(add);
    await row('Run tests with vitest.').waitFor();
    await page.getByRole('status').getByText('Added.', { exact: true }).waitFor();
    expect(await page.getByText('From your message. Change it if you like, then press Add.').count()).toBe(0);   // typed by hand: no "from your message" line
    await page.getByText('1 of 50', { exact: true }).waitFor();
    await expect.poll(() => focused(box)).toBe(true);
    expect(await box.inputValue()).toBe('');
    expect(await page.getByText(EMPTY, { exact: true }).count()).toBe(0);
    await expect.poll(() => prefsTab.innerText()).toBe('Preferences 1');
    expect((await served()).map((p) => p.text)).toEqual(['Run tests with vitest.']);

    // 3. Edit inline: Enter saves (the next GET shows it); Escape leaves it unchanged and focus goes back to Edit
    const edit = row('Run tests with vitest.').getByRole('button', { name: 'Edit', exact: true });
    await press(edit);
    const field = page.getByRole('textbox', { name: 'Edit preference' });
    await expect.poll(() => focused(field)).toBe(true);
    await field.fill('Run tests with vitest, then lint.');
    await page.keyboard.press('Enter');
    await row('Run tests with vitest, then lint.').waitFor();
    expect(await field.count()).toBe(0);
    await expect.poll(async () => (await served()).map((p) => p.text)).toEqual(['Run tests with vitest, then lint.']);
    await expect.poll(() => focused(row('then lint').getByRole('button', { name: 'Edit', exact: true }))).toBe(true);
    await press(row('then lint').getByRole('button', { name: 'Edit', exact: true }));
    await page.getByRole('textbox', { name: 'Edit preference' }).fill('Something else entirely.');
    await page.keyboard.press('Escape');
    await row('Run tests with vitest, then lint.').waitFor();
    expect(await page.getByRole('textbox', { name: 'Edit preference' }).count()).toBe(0);
    expect(await row('Something else entirely.').count()).toBe(0);
    await expect.poll(() => focused(row('then lint').getByRole('button', { name: 'Edit', exact: true }))).toBe(true);
    expect((await served()).map((p) => p.text)).toEqual(['Run tests with vitest, then lint.']);

    // 3b. a refused edit keeps the box open with the typed text and says why (N13); the row is unchanged
    refusing = true;
    const prefUrl = (u: URL) => u.pathname.startsWith('/api/memory/preferences/');
    await page.route(prefUrl, (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'That preference was refused.' }) }));
    await press(row('then lint').getByRole('button', { name: 'Edit', exact: true }));
    const refused = page.getByRole('textbox', { name: 'Edit preference' });
    await refused.fill('A change the server refuses.');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('That preference was refused.', { exact: true }).waitFor();
    expect(await refused.inputValue()).toBe('A change the server refuses.');
    await expect.poll(() => focused(refused)).toBe(true);
    await page.unroute(prefUrl);
    refusing = false;
    await page.keyboard.press('Escape');
    await row('Run tests with vitest, then lint.').waitFor();
    expect(await page.getByRole('textbox', { name: 'Edit preference' }).count()).toBe(0);
    // 4. Hide: the row is gone; Hidden too shows it with Show again; Show again restores it
    await press(row('then lint').getByRole('button', { name: 'Hide', exact: true }));
    await expect.poll(() => row('then lint').count()).toBe(0);
    await page.getByText(EMPTY, { exact: true }).waitFor();
    await expect.poll(() => prefsTab.innerText()).toBe('Preferences');
    expect(await served()).toEqual([]);
    expect(await served(true)).toHaveLength(1);
    await hiddenToo.focus();
    await page.keyboard.press('Space');
    await page.getByText(HIDDEN_WORDS, { exact: true }).waitFor();
    await row('then lint').waitFor();
    await row('then lint').getByText('Hidden', { exact: true }).waitFor();
    expect(await row('then lint').getByRole('button', { name: 'Hide', exact: true }).count()).toBe(0);
    await press(row('then lint').getByRole('button', { name: 'Show again', exact: true }));
    await expect.poll(async () => (await served()).length).toBe(1);
    await expect.poll(() => row('then lint').getByText('Hidden', { exact: true }).count()).toBe(0);
    await expect.poll(() => prefsTab.innerText()).toBe('Preferences 1');
    await hiddenToo.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => page.getByText(HIDDEN_WORDS, { exact: true }).count()).toBe(0);
    await row('then lint').waitFor();
    expect(errors).toEqual([]);
  }, T);
});
