// W45 T6: a small window shows one pane; the others stay mounted (text and bar positions survive).
// Headless Chromium, a real server, a scripted engine (no model call).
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

describe.skipIf(skip)('small windows (W45 T6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await Promise.race([srv?.close(), new Promise((r) => setTimeout(r, 5_000))]);
    store?.close();
    await cleanup();
  }, T);

  it('shows one pane under 640 x 440 and keeps the others', async () => {
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: testEngine([]).makeEngine, machine: idleMachine,
    });
    const cwd = tmpDir();
    const ids: string[] = [];
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat']) {
      const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, engine: 'claude-sub' }) });
      const { id } = (await r.json()) as { id: string };
      await fetch(new URL(`/api/sessions/${id}/settings`, srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
      ids.push(id);
    }
    const layout = {
      v: 1, focus: 'p1',
      root: { dir: 'row', at: 34, a: { pane: 'p1' }, b: { dir: 'row', at: 50, a: { pane: 'p2' }, b: { pane: 'p3' } } },
      panes: { p1: { tabs: [ids[0]], active: ids[0] }, p2: { tabs: [ids[1]], active: ids[1] }, p3: { tabs: [ids[2]], active: ids[2] } },
    };

    store.appendLog(ids[2]!, { type: 'question', data: { id: 'q1', kind: 'tool', prompt: 'Wants to run npm test' } });   // a waiting chat in the third pane

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(`if (!localStorage.getItem('reins-layout')) localStorage.setItem('reins-layout', ${JSON.stringify(JSON.stringify(layout))});`);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`);
    await page.reload();

    const panes = page.locator('section.pane');
    const shown = () => page.locator('section.pane:visible').count();
    const note = page.getByText('Showing this pane only. Make the window bigger to see all 3.');
    const bars = async () => Promise.all((await page.getByRole('separator', { name: 'Resize panes' }).all()).map((l) => l.getAttribute('aria-valuenow')));
    await expect.poll(() => panes.count()).toBe(3);
    await expect.poll(shown).toBe(3);
    expect(await note.count()).toBe(0);
    const barsBefore = await bars();
    expect(barsBefore.length).toBe(2);
    // the Inbox counts a waiting chat that is not on screen: none of the three here
    const inbox = () => page.locator('button[aria-label^="Inbox"]').first().getAttribute('aria-label');
    await expect.poll(inbox).toBe('Inbox');

    // text in the middle pane, then focus the first
    const box2 = panes.nth(1).locator('.composer textarea');
    await box2.fill('keep this text');
    await page.getByRole('tab', { name: 'Alpha chat', exact: true }).click();
    await expect.poll(() => panes.nth(0).getAttribute('aria-label')).toMatch(/, focused$/);

    await page.setViewportSize({ width: 700, height: 500 });
    await expect.poll(shown).toBe(1);
    await note.waitFor();
    expect(await panes.nth(0).isVisible()).toBe(true);
    expect(await panes.count()).toBe(3);   // the others stay mounted
    await expect.poll(inbox).toBe('Inbox, 1 needs you');   // the waiting chat's pane is hidden now

    await page.keyboard.press('Alt+Backslash');
    await expect.poll(() => panes.nth(1).isVisible()).toBe(true);
    expect(await shown()).toBe(1);
    expect(await box2.inputValue()).toBe('keep this text');

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(shown).toBe(3);
    expect(await note.count()).toBe(0);
    expect(await box2.inputValue()).toBe('keep this text');
    expect(await bars()).toEqual(barsBefore);
    expect(errors).toEqual([]);
  }, T);
});
