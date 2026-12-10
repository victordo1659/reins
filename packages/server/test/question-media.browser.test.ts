// W33 K1b: a tool question that carries media shows the image on its card, in headless Chromium against a real server. No network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startMods } from '../src/engines.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { idleMachine, PROBE } from './http-helpers.js';
import { testEngine } from './test-engine.js';
import { GREEN_PNG } from './media-fixtures.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('the approval card with an image (W33 K1b)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } }, T);

  it('shows the image of a tool question', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-qmedia-b-')));
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    const mods = await startMods({ dir, env: {} });
    const store = openStore(':memory:');
    const srv = await startServer({ store, dir, appDir: APP, mods, env: {}, probe: async () => PROBE, makeEngine: testEngine([]).makeEngine, machine: idleMachine });
    const browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await srv.close();
      store.close();
      mods.dispose();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const auth = { Authorization: `Bearer ${srv.token}` };
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'reins-qmedia-w-')), engine: 'claude-sub' }) });
    const id = (await made.json() as { id: string }).id;
    const up = await fetch(new URL('/api/media', srv.url), { method: 'POST', headers: { ...auth, 'x-name': 'shot.png' }, body: GREEN_PNG() });
    const media = await up.json() as { sha: string };
    expect(up.status).toBe(200);
    store.appendLog(id, { type: 'question', data: { id: 'q1', kind: 'tool', prompt: '? Allow browser: open  [y / n <reason>]', detail: '{}', plain: 'Opens a page.', media: [media] } });

    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    const card = page.locator('section.qcard.tool');
    await card.waitFor();
    const img = card.locator('img.mimg');
    await img.waitFor();
    expect(await img.getAttribute('src')).toMatch(/^blob:/);
    expect(await img.evaluate((e) => (e as unknown as { naturalWidth: number }).naturalWidth)).toBeGreaterThan(0);
    await card.getByRole('button', { name: 'Allow', exact: true }).waitFor();
  }, T);
});
