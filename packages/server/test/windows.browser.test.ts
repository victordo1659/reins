// W59 T2: two windows of one browser. A chat opens in a new window, each window keeps its own panes, a sent text leaves the other
// window's box, only a browser with no focused window makes an alert, and a deleted chat leaves no dead page.
// Headless Chromium, the built app, a real server and the real loop on the fake Messages server.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { openChat, openFolders } from './browser-start.js';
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
    await openFolders(a);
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
    await expect.poll(() => b.evaluate('window.__notes.map((n) => n.tag)'), { timeout: W }).toEqual([three]);
    await expect.poll(() => a.evaluate('window.__notes.map((n) => n.tag)'), { timeout: W }).toEqual([three]);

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

  it('never loses typed text or brings it back, between two windows and in one; alerts off in one is off in both', async () => {
    const elsewhere = path.join(tmpDir(), 'upload.mjs');
    fs.writeFileSync(elsewhere, 'one\n');
    const edit = { name: 'Edit', input: { file_path: elsewhere, old_string: 'one', new_string: 'two' } };
    const w = await browserLoop([{ on: 'first words', text: 'ok' }, { on: 'send me', text: 'sent' }, { on: 'third ask', tools: [edit] }], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    const srv = w.srv;
    await request(srv, 'POST', '/api/mods/first-run/done');
    const id = (await request(srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string;
    await request(srv, 'POST', `/api/sessions/${id}/settings`, { body: { title: 'Delta chat' } });
    await request(srv, 'POST', `/api/sessions/${id}/message`, { body: { text: 'first words' } });

    const own = await chromium.launch();
    try {
      const context = await own.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(STUB);
      const errors: string[] = [];
      const open = async () => {
        const p = await context.newPage();
        p.setDefaultTimeout(W);
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(srv.url);
        await p.getByRole('contentinfo').waitFor();
        await p.evaluate(`location.hash = 's=${id}&v=sessions'`);
        await p.reload();
        await p.getByRole('textbox', { name: 'Message' }).waitFor();
        await p.getByText('ok', { exact: true }).waitFor();
        return p;
      };
      const box = (p: Page) => p.getByRole('textbox', { name: 'Message' });
      const text = (p: Page) => expect.poll(() => box(p).inputValue(), { timeout: W });
      const kept = (p: Page) => p.evaluate(`localStorage.getItem('reins-unsent:${id}')`);
      const switchTo = async (from: Page, to: Page) => { await blur(from); await focus(to); };

      // one window: a draft is there after a reload, and fast typing in the middle keeps the caret and every letter
      const a = await open();
      await focus(a);
      await box(a).fill('hello world');
      await a.reload();
      await text(a).toBe('hello world');
      await focus(a);
      await box(a).press('Home');
      for (let i = 0; i < 5; i++) await box(a).press('ArrowRight');
      await box(a).pressSequentially('abcdefghijklmnop');
      await a.waitForTimeout(600);
      expect(await box(a).inputValue()).toBe('helloabcdefghijklmnop world');
      expect(await a.evaluate(`document.querySelector('textarea[aria-label="Message"]').selectionStart`)).toBe(21);

      const b = await open();
      // 1a. an edit is open in A, B types on, A cancels: B's text stays
      await switchTo(b, a);
      await box(a).fill('abc');
      await text(b).toBe('abc');
      await a.locator('.msg.user', { hasText: 'first words' }).getByRole('button', { name: 'Edit' }).click();
      const bar = a.getByRole('group', { name: 'Editing an earlier message' });
      await bar.waitFor();
      await switchTo(a, b);
      await box(b).fill('abc and more');
      await expect.poll(() => kept(b)).toBe('abc and more');
      await switchTo(b, a);
      await bar.getByRole('button', { name: 'Cancel' }).click();
      await text(a).toBe('abc and more');
      await a.waitForTimeout(600);
      expect(await box(b).inputValue()).toBe('abc and more');
      expect(await kept(a)).toBe('abc and more');

      // 1b. typed in A, switched at once, typed in B
      await box(a).fill('');
      await text(b).toBe('');
      await box(a).pressSequentially('from A');
      await switchTo(a, b);
      await text(b).toBe('from A');
      await box(b).press('End');
      await box(b).pressSequentially(' and B');
      await text(a).toBe('from A and B');
      expect(await box(b).inputValue()).toBe('from A and B');

      // 1b. sent in A, switched while it was still on its way
      await switchTo(b, a);
      await box(a).fill('send me');
      await text(b).toBe('send me');
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      await a.route('**/message', async (route) => { await held; await route.continue(); });
      await box(a).press('Enter');
      await switchTo(a, b);
      release();
      await text(a).toBe('');
      await text(b).toBe('');
      await b.getByText('sent', { exact: true }).waitFor();

      // alerts turned off (by the other window): none, with no reload
      await blur(b);
      await a.evaluate(`localStorage.setItem('reins-notify', '0')`);
      await request(srv, 'POST', `/api/sessions/${id}/message`, { body: { text: 'third ask' } });
      await b.locator('section.qcard').first().waitFor();
      await a.waitForTimeout(500);
      expect(await a.evaluate('window.__notes.filter((n) => n.body === "Needs you").length')).toBe(0);
      expect(await b.evaluate('window.__notes.filter((n) => n.body === "Needs you").length')).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await own.close();
      await w.close();
    }
  }, T);
});
