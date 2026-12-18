// W42 T3: More > Archive hides the chat under Archived (n) in Chats, and the toast's Undo brings it back. Headless Chromium, a real server, no model call.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('archive a chat (W42 T3)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    await cleanup();
  }, T);

  it('Archive moves the chat under Archived (1), and Undo puts it back', async () => {
    const store = openStore(':memory:');
    srv = await startServer({ store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, makeEngine: () => { throw new Error('no run here'); } });
    const post = async (url: string, body: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return await r.json() as { id: string };
    };
    const cwd = tmpDir();
    const { id } = await post('/api/sessions', { cwd, engine: 'claude-sub' });
    await post(`/api/sessions/${id}/settings`, { title: 'Fix the upload retry' });
    const other = await post('/api/sessions', { cwd, engine: 'claude-sub' });
    await post(`/api/sessions/${other.id}/settings`, { title: 'Stays put' });

    browser = await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);   // the address carries the token, so the chat is opened by the hash after it
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const mine = chats.locator('.item', { hasText: 'Fix the upload retry' });
    await mine.waitFor();
    expect(await chats.getByText(/^Archived \(/).count()).toBe(0);

    await page.locator('.titlebar').getByRole('button', { name: 'More', exact: true }).click();
    expect(await page.getByRole('menuitem', { name: 'Close', exact: true }).count()).toBe(0);
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();

    // the row leaves Chats; the fold lists it
    const fold = chats.getByText('Archived (1)', { exact: true });
    await fold.waitFor();
    await mine.waitFor({ state: 'hidden' });   // inside the closed fold it is not shown
    await fold.click();
    await mine.waitFor();
    expect(await chats.locator('details.sched .item', { hasText: 'Fix the upload retry' }).count()).toBe(1);
    expect(await chats.locator('.item', { hasText: 'Stays put' }).count()).toBe(1);

    // Undo brings it back and the fold goes
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await chats.locator('.item', { hasText: 'Fix the upload retry' }).waitFor();
    await chats.getByText(/^Archived \(/).waitFor({ state: 'detached' });
    expect(await chats.locator('details.sched').count()).toBe(0);
    expect(errors).toEqual([]);
  }, T);
});
