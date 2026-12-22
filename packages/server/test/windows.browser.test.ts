// W59 T2: two windows of one browser. A chat opens in a new window, each window keeps its own panes, a sent text leaves the other
// window's box, only a browser with no focused window makes an alert, and a deleted chat leaves no dead page.
// Headless Chromium, the built app, a real server and the real loop on the fake Messages server.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { openChat } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { tmpDir, request, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;

// Focus is what the test says it is (headless pages can all report focus); a Notification only records.
const STUB = `
  window.__notes = [];
  window.__focused = false;
  document.hasFocus = () => window.__focused;
  try { localStorage.setItem('reins-notify', '1'); } catch { /* a popup's first, blank document has no storage */ }
  window.Notification = class {
    static permission = 'granted';
    constructor(title, o) { window.__notes.push({ title, ...o }); }
    close() {}
  };
`;
const focus = (p: Page) => p.evaluate(`window.__focused = true; window.dispatchEvent(new Event('focus'))`);
const blur = (p: Page) => p.evaluate(`window.__focused = false; window.dispatchEvent(new Event('blur'))`);

describe.skipIf(skip)('two windows (W59 T2)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('keeps each window its own panes, shares drafts and focus, and leaves no dead page', async () => {
    const elsewhere = path.join(tmpDir(), 'upload.mjs');
    fs.writeFileSync(elsewhere, 'one\n');
    // an edit outside the project folder is a tool question under the loop's default rules
    const edit = { name: 'Edit', input: { file_path: elsewhere, old_string: 'one', new_string: 'two' } };
    const w = await browserLoop([{ on: 'a draft', text: 'ok' }, { on: 'first ask', tools: [edit] }, { on: 'second ask', tools: [edit] }], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    const srv = w.srv;
    await request(srv, 'POST', '/api/mods/first-run/done');
    const make = async (title: string) => {
      const id = (await request(srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string;
      await request(srv, 'POST', `/api/sessions/${id}/settings`, { body: { title } });
      return id;
    };
    const one = await make('Alpha chat');
    const two = await make('Bravo chat');
    const three = await make('Charlie chat');

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(STUB);
    const errors: string[] = [];
    const watch = (p: Page) => { p.setDefaultTimeout(W); p.on('pageerror', (e) => errors.push(e.message)); };
    const tabs = (p: Page) => p.locator('[id^="ctab-"]').evaluateAll((els) => (els as unknown as Array<{ id: string }>).map((e) => e.id.slice('ctab-'.length)));
    const tab = (p: Page, name: string) => p.getByRole('tab', { name, exact: true });
    const box = (p: Page) => p.getByRole('textbox', { name: 'Message' });

    const a = await context.newPage();
    watch(a);
    await a.goto(srv.url);
    await a.getByRole('contentinfo').waitFor();
    await a.evaluate(`location.hash = 's=${one}&v=sessions'`);
    await a.reload();
    await tab(a, 'Alpha chat').waitFor();
    await openChat(a, 'Bravo chat');
    await expect.poll(() => tabs(a)).toEqual([one, two]);

    // 1. "Open in new window": that chat only, and no token in the address
    await tab(a, 'Alpha chat').click({ button: 'right' });
    const [b] = await Promise.all([context.waitForEvent('page'), a.getByRole('menuitem', { name: 'Open in new window', exact: true }).click()]);
    watch(b);
    await tab(b, 'Alpha chat').waitFor();
    expect(await tabs(b)).toEqual([one]);
    expect(b.url()).not.toContain(srv.token);
    expect(b.url()).not.toContain('token=');
    expect(b.url()).toContain('w=1');
    expect(await b.evaluate('window.opener')).toBeNull();

    // 2. a layout change in each, then a reload of both
    await openChat(b, 'Charlie chat');
    await expect.poll(() => tabs(b)).toEqual([one, three]);
    await tab(a, 'Bravo chat').click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Close tab', exact: true }).click();
    await expect.poll(() => tabs(a)).toEqual([one]);
    await openChat(a, 'Bravo chat');
    await expect.poll(() => tabs(a)).toEqual([one, two]);
    await a.reload();
    await b.reload();
    await expect.poll(() => tabs(a)).toEqual([one, two]);
    await expect.poll(() => tabs(b)).toEqual([one, three]);

    // 3. a text sent in one leaves the other's box
    await tab(a, 'Alpha chat').click();
    await tab(b, 'Alpha chat').click();
    await focus(a);
    await box(a).fill('a draft');
    await expect.poll(() => box(b).inputValue()).toBe('a draft');
    await box(a).press('Enter');
    await expect.poll(() => box(b).inputValue()).toBe('');

    // 4. no alert while a window has the focus; one when none has
    const inbox = (p: Page, n: number) => p.locator(`button[aria-label="Inbox, ${n} need${n === 1 ? 's' : ''} you"]`).first().waitFor();
    await b.waitForTimeout(500);
    await request(srv, 'POST', `/api/sessions/${two}/message`, { body: { text: 'first ask' } });
    await inbox(b, 1);
    await b.waitForTimeout(500);
    expect(await a.evaluate('window.__notes.length')).toBe(0);
    expect(await b.evaluate('window.__notes.length')).toBe(0);
    await blur(a);
    await request(srv, 'POST', `/api/sessions/${three}/message`, { body: { text: 'second ask' } });
    await expect.poll(() => b.evaluate('window.__notes.map((n) => n.tag)')).toEqual([three]);
    await expect.poll(() => a.evaluate('window.__notes.map((n) => n.tag)')).toEqual([three]);

    // 5. delete an open archived chat: the front door shows in both windows (the other one hears of it from the server's `chats` event)
    await request(srv, 'POST', `/api/sessions/${three}/close`);
    for (const p of [a, b]) {
      await p.evaluate(`location.hash = 's=${three}&v=sessions'`);
      await p.reload();
      await p.getByRole('navigation', { name: 'Chats' }).getByText('Archived (1)', { exact: true }).waitFor();
    }
    const chats = a.getByRole('navigation', { name: 'Chats' });
    await chats.getByText('Archived (1)', { exact: true }).click();
    await chats.locator('.item', { hasText: 'Charlie chat' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await a.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await a.getByRole('main', { name: 'Front door' }).waitFor();
    await b.getByRole('main', { name: 'Front door' }).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
