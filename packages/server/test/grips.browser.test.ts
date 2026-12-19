// W45 T2: the side panel and the inspector have a grip you drag or step with the keys, in the built app in headless Chromium against a real server (no engine starts).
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

describe.skipIf(skip)('W45 T2 grips', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('drags and steps the side panel and the inspector, and keeps the widths', async () => {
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
    const open = async (width: number): Promise<Page> => {
      const p = await (await browser!.newContext({ viewport: { width, height: 900 } })).newPage();
      await skipWelcome(p);
      p.setDefaultTimeout(W);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(srv!.url);
      await p.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}&v=sessions`)}`);
      await p.reload();
      await p.getByRole('navigation', { name: 'Chats' }).waitFor();
      return p;
    };
    const errors: string[] = [];
    const page = await open(1440);
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const grip = page.getByRole('separator', { name: 'Resize side panel' });
    const width = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.width;
    const dragBy = async (l: ReturnType<Page['locator']>, dx: number) => {
      const b = (await l.boundingBox())!;
      const x = b.x + b.width / 2, y = b.y + Math.min(200, b.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 2, y, { steps: 5 });
      await page.mouse.move(x + dx, y, { steps: 5 });
      await page.mouse.up();
    };

    // a real drag of the side panel grip widens the panel, and a reload keeps it
    expect(await width(chats)).toBe(256);
    expect(await grip.getAttribute('aria-orientation')).toBe('vertical');
    await dragBy(grip, 100);
    const dragged = await width(chats);
    expect(Math.abs(dragged - 356)).toBeLessThanOrEqual(2);
    await page.reload();
    await chats.waitFor();
    expect(await width(chats)).toBe(dragged);

    // a narrow window: the dragged width still wins; undragged it is 200 and the grip sits on the panel's edge
    await page.setViewportSize({ width: 1300, height: 900 });
    expect(await width(chats)).toBe(dragged);
    const fresh = await open(1300);
    const fchats = fresh.getByRole('navigation', { name: 'Chats' });
    expect(await width(fchats)).toBe(200);
    const nb = (await fchats.boundingBox())!;
    const gb = (await fresh.getByRole('separator', { name: 'Resize side panel' }).boundingBox())!;
    expect(Math.abs(gb.x + gb.width / 2 - (nb.x + nb.width))).toBeLessThanOrEqual(1);
    await fresh.context().close();
    await page.setViewportSize({ width: 1440, height: 900 });

    // the keys: two Left arrows drop two steps, Enter goes back to 256
    await grip.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await width(chats)).toBe(dragged - 32);
    expect(await grip.getAttribute('aria-valuenow')).toBe(String(dragged - 32));
    await page.keyboard.press('Enter');
    expect(await width(chats)).toBe(256);

    // hidden side panel: no grip
    await page.keyboard.press('Control+b');
    await chats.waitFor({ state: 'hidden' });
    await grip.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+b');
    await chats.waitFor({ state: 'visible' });

    // the inspector: dragging its grip left by 80 widens the panel by 80 and leaves the other panel's width alone
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${NAME}$`) }) }).click();
    await page.locator('.ebar b', { hasText: `${NAME}.reins.md` }).waitFor();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.locator('.cv-start').click();
    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    await inspector.waitFor();
    const before = await width(inspector);
    await dragBy(page.getByRole('separator', { name: 'Resize inspector' }), -80);
    expect(Math.abs(await width(inspector) - (before + 80))).toBeLessThanOrEqual(2);
    expect(await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--w-insp').trim()")).toBe('300px');
    expect(errors).toEqual([]);
  }, T);
});
