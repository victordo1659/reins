// W53 T1b: the shell. The sidebar at three widths, pages that fill the frame, one tab row in the Playbook view. Build first. Headless, a temp home.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop, cleanup } from './browser-loop.js';
import { openChat, openSetting, skipWelcome } from './browser-start.js';
import { askedQuestion, request, tmpDir } from './http-helpers.js';
import { shellToolName } from '../src/loop/tools.js';
import { until } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const T = 180_000;

describe.skipIf(!fs.existsSync(path.join(APP, 'index.html')))('the shell (W53)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  const closers: Array<() => Promise<void>> = [];
  afterAll(async () => { await browser?.close(); await close?.(); for (const c of closers) await c(); await cleanup(); }, T);

  it('sidebar, strip, overlay, pages and the Playbook view', async () => {
    const w = await browserLoop([{ text: 'hello there' }], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => '' } });
    close = w.close;
    const made = await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd, engine: w.engine } });
    const id = (made.json as { id: string }).id;
    await request(w.srv, 'POST', `/api/sessions/${id}/message`, { body: { text: 'Say hello' } });
    await until(() => w.store.readLog(id).some((r) => r.type === 'turn_ended'), 30_000);
    await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd, engine: w.engine } });   // a second chat in the same folder

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(w.srv.url);
    const views = page.getByRole('navigation', { name: 'Views' });
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const width = async (sel: string) => Math.round((await page.locator(sel).boundingBox())!.width);
    const places = ['Inbox', 'Agents', 'Schedule', 'Playbooks', 'Memory', 'Mods', 'Settings'];

    await openChat(page, 'Say hello');
    expect(await width('.side')).toBe(272);
    for (const p of places) await views.getByRole('button', { name: p, exact: true }).waitFor();

    // a page takes the whole frame: no chat beside it
    for (const [p, main] of [['Inbox', 'Inbox'], ['Agents', 'Agents'], ['Schedule', 'Schedule'], ['Mods', 'Mods'], ['Settings', 'Settings']] as const) {
      await views.getByRole('button', { name: p, exact: true }).click();
      await page.getByRole('main', { name: main }).waitFor();
      expect(await page.locator('#chat-input').count(), p).toBe(0);
      expect(await width('.frame main'), p).toBeGreaterThan(1440 - 272 - 20);
      expect(await chats.locator('[aria-current="true"]').count(), p).toBe(0);
    }
    await openSetting(page, 'Voice');
    await page.getByRole('main', { name: 'Settings' }).getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('main', { name: 'Settings' }).getByRole('button', { name: 'Chat apps', exact: true }).waitFor();

    // F1: a reload keeps the Schedule page
    await views.getByRole('button', { name: 'Schedule', exact: true }).click();
    await page.reload();
    await page.getByRole('main', { name: 'Schedule' }).waitFor();
    // openMarketplace() opens the page
    await page.evaluate(() => { (globalThis as unknown as { dispatchEvent: (e: Event) => void }).dispatchEvent(new Event('reins:marketplace')); });
    await page.getByRole('main', { name: 'Mods' }).waitFor();
    // Running now is a tab of Agents
    await views.getByRole('button', { name: 'Agents', exact: true }).click();
    await page.getByRole('tab', { name: 'Running now' }).click();
    await page.getByRole('main', { name: 'Running' }).waitFor();
    await page.getByRole('tab', { name: 'All agents' }).click();
    await page.getByRole('main', { name: 'Agents' }).waitFor();

    // the Playbook view has one row of tabs
    await openChat(page, 'Say hello');
    await page.getByRole('button', { name: 'Playbook', exact: true }).click();
    await page.getByRole('tab', { name: 'Code', exact: true }).waitFor();
    expect(await page.getByRole('tablist').count()).toBe(1);
    // opened from a chat, the page has the list to pick from (W64)
    await page.locator('.editor').getByRole('button', { name: 'New playbook' }).waitFor();
    // left there, the folder's chats still open on the chat: only the address says which view is open (W64)
    await page.evaluate("location.hash = location.hash.replace('&t=blocks', '')");
    await page.locator('#chat-input').waitFor();
    await page.reload();
    await page.locator('#chat-input').waitFor();
    await page.waitForTimeout(700);   // the folder's saved layout has come in by now
    expect(await page.locator('#chat-input').count()).toBe(1);
    await page.getByRole('button', { name: 'Playbook', exact: true }).click();
    await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
    await page.locator('#chat-input').waitFor();
    // Files is in the chat's title bar
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.locator('aside[aria-label="Files"]').waitFor();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.locator('aside[aria-label="Files"]').waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 1100, height: 760 });
    await expect.poll(() => width('.side')).toBe(240);

    // hidden by the person: the strip
    await page.getByRole('button', { name: 'Hide side panel', exact: true }).click();
    await expect.poll(() => width('.side')).toBe(56);
    await page.getByRole('button', { name: 'Show side panel', exact: true }).click();
    await expect.poll(() => width('.side')).toBe(240);

    await page.setViewportSize({ width: 700, height: 760 });
    await expect.poll(() => width('.side')).toBe(56);
    await expect.poll(() => chats.count()).toBe(0);   // the width is CSS and changes first: React takes the list out a render later
    for (const name of ['Show side panel', 'New chat', 'Search', ...places]) {
      const b = page.locator('.side').getByRole('button', { name, exact: true });
      expect(await b.getAttribute('title'), name).toBeTruthy();
    }
    const overlay = page.getByRole('dialog', { name: 'Side panel' });
    await page.keyboard.press('Control+b');
    await overlay.getByRole('navigation', { name: 'Chats' }).waitFor();
    // two chats of a folder sit one above the other
    const items = overlay.getByRole('navigation', { name: 'Chats' }).locator('.group li');
    expect(await items.count()).toBe(2);
    const [a, b] = [(await items.nth(0).boundingBox())!, (await items.nth(1).boundingBox())!];
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
    // the panel takes the focus, and Esc gives it back to its button
    const focused = () => page.evaluate('document.activeElement?.getAttribute("aria-label")');
    await expect.poll(focused).toBe('Side panel');
    await page.keyboard.press('Escape');
    await overlay.waitFor({ state: 'detached' });
    await expect.poll(focused).toBe('Show side panel');
    // Rename from the title bar opens the panel with the name box; so does Rename picked inside the panel
    const nameBox = overlay.locator('.rename input');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await nameBox.waitFor();
    await page.waitForTimeout(300);
    await nameBox.press('Escape');
    await nameBox.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await overlay.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+b');
    await items.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await nameBox.waitFor();
    await page.waitForTimeout(300);
    await nameBox.press('Escape');
    await nameBox.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await overlay.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+b');
    await overlay.waitFor();
    await page.mouse.click(600, 300);
    await overlay.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+b');
    await overlay.getByRole('button', { name: 'Memory', exact: true }).click();
    await overlay.waitFor({ state: 'detached' });
    await page.getByRole('main', { name: 'Memory' }).waitFor();
    expect(errors).toEqual([]);
  }, T);

  it('pins a chat for every window, and the Inbox badge leaves out the chat on screen (W57 T5)', async () => {
    const w = await browserLoop([{ tools: [{ name: shellToolName(process.platform), input: { command: 'node -e 0' } }], text: 'done' }], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => '' } });
    closers.push(w.close);
    w.store.putSetting('learn.on', false);
    const post = async (url: string, body: unknown) => (await request(w.srv, 'POST', url, { body })).json as { id: string };
    const other = await post('/api/sessions', { cwd: w.cwd, engine: w.engine });
    await post(`/api/sessions/${other.id}/settings`, { title: 'Quiet one' });
    const chat = await post('/api/sessions', { cwd: w.cwd, engine: w.engine });
    await post(`/api/sessions/${chat.id}/settings`, { title: 'Asking one' });
    await post(`/api/sessions/${chat.id}/message`, { text: 'go' });
    await askedQuestion(w.store, chat.id, 'tool');

    browser ??= await chromium.launch();
    const errors: string[] = [];
    const window = async (): Promise<Page> => {
      const page = await (await browser!.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      await skipWelcome(page);
      page.setDefaultTimeout(15_000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(w.srv.url);
      return page;
    };
    const page = await window();
    const second = await window();
    const views = page.getByRole('navigation', { name: 'Views' });
    const pinned = (p: Page) => p.locator('nav[aria-label="Chats"] section.pinned .ititle').allInnerTexts();
    const badge = () => views.locator('button', { hasText: 'Inbox' }).locator('.badge').count();

    // the badge: the open chat does not count, and counts again on the Memory page
    await openChat(page, 'Asking one');
    await page.getByRole('region', { name: 'tool question' }).waitFor();
    await expect.poll(badge).toBe(0);
    expect(await page.locator('.statusbar').innerText()).not.toMatch(/waiting for you/i);
    await views.getByRole('button', { name: 'Memory', exact: true }).click();
    await expect.poll(badge).toBe(1);
    await expect.poll(() => page.locator('.statusbar').innerText()).toMatch(/waiting for you/i);
    await openChat(page, 'Quiet one');
    await expect.poll(badge).toBe(1);

    // pin from the menu, seen by both windows without a reload, and kept by one
    const item = page.locator('nav[aria-label="Chats"] button.item', { hasText: 'Quiet one' });
    await item.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
    await expect.poll(() => pinned(page)).toEqual(['Quiet one']);
    await expect.poll(() => pinned(second)).toEqual(['Quiet one']);
    // the row moved to another list: the keyboard focus moves with it
    const focused = () => page.evaluate('(document.activeElement?.closest("section.pinned") ? "pinned: " : "") + (document.activeElement?.matches("button.item") ? document.activeElement.querySelector(".ititle").textContent : document.activeElement?.tagName)');
    await expect.poll(focused).toBe('pinned: Quiet one');
    expect(await page.locator('nav[aria-label="Chats"] button.item', { hasText: 'Quiet one' }).count()).toBe(1);
    await page.reload();
    await expect.poll(() => pinned(page)).toEqual(['Quiet one']);
    await item.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
    await expect.poll(() => pinned(page)).toEqual([]);
    await expect.poll(focused).toBe('Quiet one');
    await expect.poll(() => pinned(second)).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});
