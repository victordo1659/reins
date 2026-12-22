// W46 T7: the Files side and a file shown in the focused pane. Headless Chromium, a real server, a scripted engine (no model call).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('the Files side (W46 T7)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('lists lazily, shows a file in the focused pane, refuses keys and outside folders, says a failed read, and Esc never stops a chat', async () => {
    store = openStore(':memory:');
    const eng = testEngine([{ hold: true }]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(r.ok).toBe(true);
      const text = await r.text();
      return (text ? JSON.parse(text) : {}) as { id: string };
    };
    const cwd = tmpDir();
    fs.mkdirSync(path.join(cwd, 'src'));
    fs.writeFileSync(path.join(cwd, 'src', 'a.ts'), 'const one = 1;\nconst two = 2;\nconst three = 3;\n');
    fs.mkdirSync(path.join(cwd, 'big'));
    for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(cwd, 'big', `f${String(i).padStart(3, '0')}.txt`), 'x');
    fs.writeFileSync(path.join(cwd, '.env'), 'KEY=secret\n');
    const away = tmpDir();
    fs.writeFileSync(path.join(away, 'out.txt'), 'outside');
    fs.symlinkSync(away, path.join(cwd, 'outside'), 'junction');
    const a = (await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).id;
    const b = (await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).id;
    await call('POST', `/api/sessions/${a}/settings`, { title: 'Alpha chat' });
    await call('POST', `/api/sessions/${b}/settings`, { title: 'Bravo chat' });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const stops: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/card') && (r.postDataJSON() as { kind?: string }).kind === 'stop') stops.push(r.url()); });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${a}&v=sessions'`);
    await page.reload();
    const message = page.getByRole('textbox', { name: 'Message' });
    await message.waitFor();
    const side = page.locator('aside[aria-label="Files"]');
    const ent = side.locator('.fent');
    const lines = page.locator('.cv-row');
    const hash = () => page.evaluate('location.hash') as Promise<string>;
    const entry = (name: string) => side.locator('.fent', { has: page.locator('.fname', { hasText: new RegExp(`^${name.replace('.', '\\.')}$`) }) });

    const openA = async () => { if ((await entry('src').getAttribute('aria-expanded')) !== 'true') await entry('src').click(); await entry('a.ts').click(); };

    // 1. the tree: folders first, then the files; the key file is dimmed
    await page.locator('header.titlebar').getByRole('button', { name: 'Files', exact: true }).click();   // W53: Files is a button of the chat's title bar
    await side.waitFor();
    await expect.poll(() => ent.count()).toBe(4);
    expect((await ent.locator('.fname').allInnerTexts()).slice(0, 3)).toEqual(['big', 'src', '.env']);
    expect(await entry('.env').getAttribute('class')).toContain('secret');

    // 2. a big folder lists 500 and says how many are left; a small one lists on its first open
    await entry('big').click();
    await expect.poll(() => ent.count()).toBe(504);
    await side.getByText('100 more not shown.').waitFor();
    expect(await entry('big').getAttribute('aria-expanded')).toBe('true');
    await entry('big').click();
    await expect.poll(() => ent.count()).toBe(4);
    await entry('src').click();
    await expect.poll(() => ent.count()).toBe(5);

    // 3. a file shows in the focused pane with its numbered lines; the address holds it; a reload keeps it; Back shows the chat
    await entry('a.ts').click();
    await expect.poll(() => lines.count()).toBe(3);
    await expect.poll(hash).toContain('f=src%2Fa.ts');
    expect(await page.locator('.fv-path').innerText()).toBe('src/a.ts');
    expect(await message.count()).toBe(0);
    await page.reload();
    await expect.poll(() => lines.count()).toBe(3);
    await page.goBack();
    await message.waitFor();
    expect(await lines.count()).toBe(0);
    expect(await side.count()).toBe(1);

    // 4. a key file and a folder outside the chat's folder: the server's words in the toast, no file view
    await entry('.env').click();
    await page.getByText('Reins does not open files that may hold keys.').first().waitFor();
    await message.waitFor();
    expect(await lines.count()).toBe(0);
    await entry('outside').click();
    await page.getByText("This is outside the chat's folder.").first().waitFor();
    await message.waitFor();
    expect(await lines.count()).toBe(0);

    // 5. a failed read shows its words in the file view
    await page.route('**/api/files/read*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) }));
    await openA();
    await page.getByRole('alert').filter({ hasText: 'Could not read the file: boom' }).waitFor();
    await page.getByRole('button', { name: 'Back to chat' }).click();
    await message.waitFor();
    await page.unroute('**/api/files/read*');

    // 6. Esc closes the file and never stops a running chat
    await message.fill('go');
    await message.press('Enter');
    await expect.poll(() => eng.turns.length).toBe(1);
    await expect.poll(() => page.locator('.dot.running').count()).toBeGreaterThan(0);
    await openA();
    await expect.poll(() => lines.count()).toBe(3);
    await page.evaluate('document.activeElement instanceof HTMLElement && document.activeElement.blur()');
    await page.keyboard.press('Escape');
    await message.waitFor();
    expect(await lines.count()).toBe(0);
    await page.waitForTimeout(500);
    expect(stops).toEqual([]);
    expect(eng.interrupts).toBe(0);
    expect(await page.locator('.dot.running').count()).toBeGreaterThan(0);

    // 7. two panes: the file shows in the focused pane only; the other pane keeps its chat and its box
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    const search = bar.getByRole('combobox', { name: 'Search' });
    await page.keyboard.press('Control+k');
    await search.fill('Bravo chat');
    await page.keyboard.press('Enter');
    await bar.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+k');
    await search.fill('Split right');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.locator('.pane').count()).toBe(2);
    const files = page.locator('.pane.on header.titlebar').getByRole('button', { name: 'Files', exact: true });
    if ((await files.getAttribute('aria-pressed')) !== 'true') await files.click();
    await openA();
    await expect.poll(() => page.locator('.pane.on .cv-row').count()).toBe(3);
    expect(await page.locator('.pane:not(.on) .cv-row').count()).toBe(0);
    expect(await page.locator('.pane:not(.on) .composer textarea').count()).toBe(1);
    expect(await page.locator('#chat-input').count()).toBe(0);
    expect(errors).toEqual([]);
    eng.release();
  }, T);
});
