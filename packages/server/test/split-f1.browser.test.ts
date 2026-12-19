// W45 F1: the final review's three blocking fixes. One chat is never drawn in two panes, the title bar fits a quarter pane, keyboard focus survives a drop, a prune and a closed pane.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('panes, final review fixes (W45 F1)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  const ids: Record<string, string> = {};
  const TITLES = ['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat'];
  afterAll(async () => {
    await browser?.close();
    await Promise.race([srv?.close(), new Promise((r) => setTimeout(r, 5_000))]);
    store?.close();
    await cleanup();
  }, T);

  const call = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    expect(r.ok).toBe(true);
    const text = await r.text();
    return (text ? JSON.parse(text) : {}) as { id: string };
  };

  beforeAll(async () => {
    store = openStore(':memory:');
    const eng = testEngine([]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const cwd = tmpDir();
    for (const title of TITLES) {
      const { id } = await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' });
      await call('POST', `/api/sessions/${id}/settings`, { title });
      ids[title] = id;
    }
    for (let i = 0; i < 40; i++) {
      store.appendLog(ids['Alpha chat']!, { type: 'message', data: { role: 'user', text: `question number ${i}` } });
      store.appendLog(ids['Alpha chat']!, { type: 'engine', data: { type: 'text', text: `answer number ${i} with a few words to fill the line` } });
      store.appendLog(ids['Alpha chat']!, { type: 'turn_ended', data: { cost: 0 } });
    }
    browser = await chromium.launch();
  }, T);

  // a fresh page at 1280x800 with the four chats open in one pane (Alpha shown)
  const open = async () => {
    const page: Page = await (await browser!.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(srv!.url);
    await page.evaluate(`location.hash = 's=${ids['Alpha chat']}&v=sessions'`);
    await page.reload();
    const list = page.getByRole('navigation', { name: 'Chats' });
    for (const t of TITLES) await list.locator('.item', { hasText: t }).click();
    const panes = page.locator('section.pane');
    const paneOf = (title: string) => panes.filter({ has: page.getByRole('tab', { name: title, exact: true }) });
    const box = async (l: Locator) => (await l.boundingBox())!;
    const dragTo = async (title: string, pane: Locator, fx: number, fy: number) => {
      const t = await box(page.getByRole('tab', { name: title, exact: true }));
      await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
      await page.mouse.down();
      const b = await box(pane);
      await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 10 });
      await page.mouse.up();
    };
    return { page, panes, paneOf, box, dragTo, root: page.locator('.panes') };
  };
  const active = (page: Page) => page.evaluate('document.activeElement?.id || document.activeElement?.tagName') as Promise<string>;

  it('a hash that names a chat in another pane never draws it twice, and the focused pane keeps its scroll', async () => {
    const { page, panes, paneOf, dragTo, root } = await open();
    await dragTo('Bravo chat', root, 0.97, 0.5);
    await expect.poll(async () => panes.count()).toBe(2);
    await page.getByRole('tab', { name: 'Alpha chat', exact: true }).click();
    await expect.poll(() => paneOf('Alpha chat').getAttribute('aria-label')).toMatch(/, focused$/);
    const feed = (js: string) => page.evaluate(`(() => { const e = [...document.querySelectorAll('section.pane')].find((p) => p.querySelector('.ctabs [aria-selected=true]')?.textContent === 'Alpha chat')?.querySelector('.sx-feed'); return e ? ${js} : null; })()`) as Promise<number | null>;
    await expect.poll(() => feed('e.scrollHeight - e.clientHeight')).toBeGreaterThan(400);
    await feed('(e.scrollTop = Math.max(0, e.scrollTop - 300))');
    const before = (await feed('e.scrollTop'))!;
    expect(before).toBeGreaterThan(0);
    // count Bravo's composers in every frame while the address moves to Bravo (what Back does)
    await page.evaluate(`window.__twice = 0; (function tick() { if (document.querySelectorAll('section.pane .sx-feed').length > 2 || [...document.querySelectorAll('section.pane')].filter((p) => p.querySelector('.ctabs [aria-selected=true]')?.textContent === 'Bravo chat').length > 1) window.__twice++; requestAnimationFrame(tick); })()`);
    await page.evaluate(`location.hash = 's=${ids['Bravo chat']}&v=sessions'`);
    await expect.poll(() => paneOf('Bravo chat').getAttribute('aria-label')).toMatch(/, focused$/);
    await page.waitForTimeout(300);
    expect(await page.evaluate('window.__twice')).toBe(0);
    // Alpha's pane did not redraw: its feed is where it was
    expect(Math.abs((await feed('e.scrollTop'))! - before)).toBeLessThanOrEqual(2);
    expect(await page.getByRole('tab', { name: 'Bravo chat', exact: true }).count()).toBe(1);
    await page.context().close();
  }, T);

  it('the title bar fits a quarter pane at 1280x800: one line, the title wider than the folder, Run folds away', async () => {
    const { page, panes, paneOf, box, dragTo, root } = await open();
    await dragTo('Bravo chat', root, 0.97, 0.5);
    await expect.poll(async () => panes.count()).toBe(2);
    await dragTo('Charlie chat', paneOf('Alpha chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(3);
    await dragTo('Delta chat', paneOf('Bravo chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(4);
    const h = await page.evaluate(`(() => { const d = document.createElement('div'); d.style.height = 'var(--h-title)'; document.body.append(d); const v = d.getBoundingClientRect().height; d.remove(); return v; })()`) as number;
    expect(h).toBeGreaterThan(0);
    for (const t of TITLES) {
      const p = paneOf(t);
      const bar = p.locator('.titlebar');
      await bar.waitFor();
      expect((await box(bar)).height).toBeCloseTo(h, 0);
      const s = await box(bar.locator('.crumb .s'));
      const folder = bar.locator('.crumb .p');
      // the folder name gives way first: it is hidden or narrower than the title
      const pw = (await folder.isVisible()) ? (await box(folder)).width : 0;
      expect(s.width).toBeGreaterThan(pw);
      // no control wraps or leaves the pane
      const pb = await box(p);
      for (const el of await bar.locator('button').all()) {
        if (!(await el.isVisible())) continue;
        const b = await box(el);
        expect(b.x + b.width).toBeLessThanOrEqual(pb.x + pb.width + 1);
        expect(b.height).toBeLessThanOrEqual(h);
      }
    }
    await page.context().close();
  }, T);

  it('keyboard focus lands on a tab after a drop, an archive that removes a pane, and a closed unfocused pane', async () => {
    const { page, panes, paneOf, dragTo, root } = await open();
    // a drop
    await dragTo('Bravo chat', root, 0.97, 0.5);
    await expect.poll(async () => panes.count()).toBe(2);
    await expect.poll(() => active(page)).toBe(`ctab-${ids['Bravo chat']}`);
    // a split under Alpha, then close the only tab of an unfocused pane with its x
    await dragTo('Charlie chat', paneOf('Alpha chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(3);
    await expect.poll(() => active(page)).toBe(`ctab-${ids['Charlie chat']}`);
    await paneOf('Delta chat').getByRole('button', { name: 'Close tab Delta chat' }).click();   // Delta is in Alpha's pane with Alpha: not the last tab
    await expect.poll(async () => panes.count()).toBe(3);
    await paneOf('Alpha chat').getByRole('button', { name: 'Close tab Alpha chat' }).click();
    await expect.poll(async () => panes.count()).toBe(2);
    await expect.poll(() => page.evaluate("document.activeElement?.getAttribute('role')")).toBe('tab');
    // archive the only chat of a pane from its title bar
    await paneOf('Bravo chat').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await expect.poll(async () => panes.count()).toBe(1);
    await expect.poll(() => page.evaluate("document.activeElement?.getAttribute('role')")).toBe('tab');
    await page.context().close();
  }, T);
});
