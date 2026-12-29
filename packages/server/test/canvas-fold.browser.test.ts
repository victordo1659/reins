// A long playbook is folded into lines that fit its pane (W67): every node is in view at a size that can be read, at more than one width.
// FOLD_SHOT=<folder> also writes a picture of each width.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { playbookFile } from '../src/agent-tools.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const T = 120_000;
const STEPS = ['Pick', 'Script', 'Voice', 'Shot list', 'Sets and stills', 'Acting', 'Render', 'Check', "Wait for the user's OK", 'Repeat from step 1 until the queue is empty'];

describe.skipIf(!fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI)('a long playbook on the canvas', () => {
  let browser: Browser | undefined, srv: Server | undefined, store: Store | undefined;
  afterAll(async () => { await browser?.close(); await srv?.close(); store?.close(); await cleanup(); }, T);

  it('shows every node at a readable size, and folds again when the window changes', async () => {
    const folder = tmpDir(), dir = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'long.reins.md'), playbookFile('long', STEPS.map((s, i) => `${i + 1}. ${s}. ${s === 'Voice' ? 'role: build. ' : ''}Do it.`).join('\n')));
    store = openStore(':memory:');
    store.putSetting('roles.map', { build: { provider: 'claude-sub', model: 'claude-sonnet-5-6' } });
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    const c = await made.json() as { id: string };
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1250, height: 990 }, deviceScaleFactor: 2 })).newPage();
    await skipWelcome(page);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^long$/ }) }).click();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    const shot = async (name: string) => { if (process.env.FOLD_SHOT) await page.locator('.sx-view').screenshot({ path: path.join(process.env.FOLD_SHOT, `${name}.png`) }); };
    const check = async (name: string) => {
      await page.waitForTimeout(600);
      await shot(name);
      const seen = await page.evaluate(`(() => {
        const v = document.querySelector('.sx-view').getBoundingClientRect();
        return { zoom: parseInt(document.querySelector('.sx-zoom output').textContent), view: [v.width, v.height],
          out: [...document.querySelectorAll('.blk')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < v.left || r.right > v.right || r.top < v.top || r.bottom > v.bottom; }).length };
      })()`) as { zoom: number; view: number[]; out: number };
      expect(seen.out, `${name}: ${JSON.stringify(seen)}`).toBe(0);
      expect(seen.zoom, `${name}: ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(45);
    };
    await page.locator('.blk[data-id="step-3"] .cv-sub', { hasText: /Sonnet 5\.6/ }).waitFor();   // the block names the model of its role
    await check('narrow');
    await page.setViewportSize({ width: 1900, height: 990 });
    await check('wide');
    expect(errors).toEqual([]);
  }, T);
});
