// W42 T4: the side panel and the inspector collapse, in the built app in headless Chromium against a real server (no engine starts).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const NAME = 'upload-retry';

describe.skipIf(skip)('W42 T4 panels that collapse', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('hides and shows the side panel and the inspector, and keeps both across a reload', async () => {
    const folder = tmpDir();
    const dir = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true });
    const example = (p: string) => fs.readFileSync(fileURLToPath(new URL(`../../../examples/${p}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(path.join(dir, `${NAME}.reins.md`), example(`${NAME}.reins.md`));
    fs.writeFileSync(path.join(dir, 'blocks', 'review-pass.reins.md'), example('blocks/review-pass.reins.md'));
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    const chats = page.getByRole('navigation', { name: 'Chats' });
    const width = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.width;

    // a record of every moment the side panel was in the page while the attribute said open
    await page.addInitScript(`(() => {
      window.__drawn = [];
      new MutationObserver(() => {
        const open = document.documentElement.dataset.side !== 'hidden';
        const nav = document.querySelector('nav[aria-label="Chats"]');
        if (nav && !open && getComputedStyle(nav).display !== 'none') window.__drawn.push('drawn while hidden');
      }).observe(document, { subtree: true, childList: true, attributes: true });
    })()`);

    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}&v=sessions`)}`);
    await page.reload();
    await chats.waitFor();
    const wide = await width(page.getByRole('main').first());
    await page.getByRole('button', { name: 'Hide side panel' }).click();
    await chats.waitFor({ state: 'hidden' });
    expect(await width(page.getByRole('main').first())).toBeGreaterThan(wide);
    expect(await page.evaluate('document.documentElement.dataset.side')).toBe('hidden');
    const show = page.getByRole('button', { name: 'Show side panel' });
    expect(await show.getAttribute('aria-expanded')).toBe('false');

    // the key brings it back, and hides it again
    await page.keyboard.press('Control+b');
    await chats.waitFor({ state: 'visible' });
    expect(await page.getByRole('button', { name: 'Hide side panel' }).getAttribute('aria-expanded')).toBe('true');
    await page.keyboard.press('Control+b');
    await chats.waitFor({ state: 'hidden' });

    // a reload keeps it, and no frame draws the panel
    await page.reload();
    await page.getByRole('button', { name: 'Show side panel' }).waitFor();
    await chats.waitFor({ state: 'hidden' });
    expect(await page.evaluate('window.__drawn')).toEqual([]);
    await page.keyboard.press('Control+b');
    await chats.waitFor({ state: 'visible' });

    // the inspector: on a playbook, one toggle outside the panel
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${NAME}$`) }) }).click();
    await page.locator('.ebar b', { hasText: `${NAME}.reins.md` }).waitFor();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.locator('.cv-start').click();   // the playbook's own settings open the Inspector
    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    await inspector.waitFor();
    const cw = () => page.evaluate("document.querySelector('.canvaswrap').firstElementChild.getBoundingClientRect().width") as Promise<number>;
    const narrow = await cw();
    await page.getByRole('button', { name: 'Hide inspector' }).click();
    await inspector.waitFor({ state: 'hidden' });
    expect(await page.getByRole('button', { name: 'Show inspector' }).getAttribute('aria-expanded')).toBe('false');
    expect(await cw()).toBeGreaterThan(narrow);
    await page.getByRole('button', { name: 'Show inspector' }).click();
    await inspector.waitFor({ state: 'visible' });
    expect(await cw()).toBe(narrow);

    // the inspector state survives a reload too
    await page.getByRole('button', { name: 'Hide inspector' }).click();
    await page.reload();
    expect(await page.evaluate('document.documentElement.dataset.inspector')).toBe('hidden');
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${NAME}$`) }) }).click();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').click();
    await page.getByRole('button', { name: 'Show inspector' }).waitFor({ state: 'visible' });
    await page.getByRole('complementary', { name: 'Inspector' }).waitFor({ state: 'hidden' });
    expect(errors).toEqual([]);
  }, T);
});
