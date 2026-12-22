// W53 T12: what the lead saw on the shots, as measurements. Build first. Headless, a temp home, a fake model, a stubbed folder picker.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { browserLoop, cleanup } from './browser-loop.js';
import { openChat, openSetting, skipWelcome } from './browser-start.js';
import { request, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const T = 180_000;

describe.skipIf(!fs.existsSync(path.join(APP, 'index.html')))('the sweep (W53 T12)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('sidebar, status bar, Agents columns, and the two Memory pages', async () => {
    const script = path.join(tmpDir(), 'wait.mjs');
    fs.writeFileSync(script, `console.log('listening'); setInterval(() => {}, 1000);`);
    const wait = `${process.platform === 'win32' ? '& ' : ''}'${process.execPath}' '${script}'`;
    const w = await browserLoop([
      { tools: [{ name: shellToolName(process.platform), input: { command: wait, background: true } }], text: 'The server is up.' },
      { text: 'checked' },
    ], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => '' } });
    close = w.close;
    w.store.putSetting('autoApprove', true);
    const api = async (url: string, body: unknown) => {
      const r = await request(w.srv, 'POST', url, { body });
      expect(r.status, r.text).toBeLessThan(300);
      return r.json as { id: string };
    };
    const made = await api('/api/sessions', { cwd: w.cwd, engine: w.engine });
    await api(`/api/sessions/${made.id}/message`, { text: 'Start the server' });
    await until(() => w.store.readLog(made.id).some((r) => r.type === 'turn_ended'), 30_000);
    await api('/api/cron', { name: 'Nightly check', schedule: 'every 24h', prompt: 'look', cwd: w.cwd });
    const { jobs } = (await request(w.srv, 'GET', '/api/cron')).json as { jobs: Array<{ id: string }> };
    await api(`/api/cron/${jobs[0]!.id}/run`, {});

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(w.srv.url);
    const views = page.getByRole('navigation', { name: 'Views' });
    const box = async (l: Locator) => (await l.boundingBox())!;
    const right = async (l: Locator) => { const b = await box(l); return Math.round(b.x + b.width); };

    await openChat(page, 'Start the server');
    const summary = page.locator('.sched summary');
    await summary.waitFor();
    expect.soft((await box(summary)).height, 'Scheduled keeps the rhythm of the chats').toBeGreaterThanOrEqual((await box(page.getByRole('navigation', { name: 'Chats' }).locator('button.item:visible').first())).height);

    // every button of the status bar is inside it
    const bar = await box(page.locator('footer.statusbar'));
    for (const b of await page.locator('footer.statusbar button:visible').all()) {
      const r = await box(b);
      expect.soft(r.y, await b.innerText()).toBeGreaterThanOrEqual(bar.y);
      expect.soft(r.y + r.height, await b.innerText()).toBeLessThanOrEqual(bar.y + bar.height);
    }

    // the grey mark of the chosen place is as wide as the search box; only Settings leaves room for the theme button
    await views.getByRole('button', { name: 'Agents', exact: true }).click();
    expect.soft(await right(views.getByRole('button', { name: 'Agents', exact: true }))).toBe(await right(page.locator('.search')));
    const theme = await box(page.getByRole('button', { name: /^Use the .* theme$/ }));
    expect.soft(await right(views.getByRole('button', { name: 'Settings', exact: true }))).toBeLessThanOrEqual(Math.round(theme.x));

    // Agents: one right aligned cost column, and a Stop that reads as Stop
    const board = page.getByRole('main', { name: 'Agents' });
    const bg = board.locator('.ag', { hasText: 'background ·' });
    await bg.waitFor();
    const edges = await Promise.all((await board.locator('.agmeter').all()).map(right));
    expect(edges.length).toBeGreaterThan(1);
    expect.soft(new Set(edges).size, edges.join()).toBe(1);
    expect.soft(await board.locator('.agmeter').allInnerTexts()).not.toContainEqual(expect.stringMatching(/\$0\.0+(?!\d)/));
    expect.soft((await bg.getByRole('button', { name: 'Stop', exact: true }).innerText()).trim()).toBe('Stop');

    // Memory off for the server is not a dead end
    await views.getByRole('button', { name: 'Memory', exact: true }).click();
    const memory = page.getByRole('main', { name: 'Memory' });
    await memory.getByText('Memory is off for this server.').waitFor();
    expect.soft(await memory.getByRole('button', { name: 'Settings', exact: true }).count()).toBe(1);
    if (await memory.getByRole('button', { name: 'Settings', exact: true }).count()) {
      await memory.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('main', { name: 'Settings' }).getByRole('checkbox', { name: 'Learn from my corrections' }).waitFor();
    }

    // Settings > Memory: the two switches sit in the same kind of card
    await openSetting(page, 'Memory');
    const remember = page.locator('.memp-card', { has: page.getByRole('checkbox', { name: 'Remember and recall for me' }) });
    await page.getByRole('checkbox', { name: 'Remember and recall for me' }).waitFor();
    expect.soft(await remember.count(), 'the switch is in a card').toBeGreaterThan(0);
    expect.soft(await page.getByRole('main', { name: 'Settings' }).getByText('Off', { exact: true }).count()).toBe(0);

    // by keyboard only: Tab reaches every control of each page, and the one with the focus has a ring
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const theme of ['dark', 'light']) {
      await page.evaluate(`localStorage.setItem('reins-theme', '${theme}')`);
      await page.reload();
      for (const place of ['Inbox', 'Agents', 'Schedule', 'Memory', 'Mods', 'Settings']) {
        await views.getByRole('button', { name: new RegExp(`^${place}(,|$)`) }).click();
        await page.locator('.frame main h1').waitFor();
        await page.waitForTimeout(500);
        const left = await page.evaluate(`document.querySelectorAll('.frame main :is(button, input, a[href], textarea, summary):not([disabled]):not([tabindex="-1"])').length`) as number;
        const seen = new Set<string>();
        const noRing: string[] = [];
        for (let i = 0; i < 600 && seen.size < Math.min(left, 40); i++) {
          await page.keyboard.press('Tab');
          const at = await page.evaluate(`(() => { const e = document.activeElement; if (!e?.closest('.frame main') || !e.matches('button, input, a[href], textarea, summary')) return null;
            const all = [...document.querySelectorAll('.frame main *')]; const ring = [getComputedStyle(e), getComputedStyle(e, '::after')].some((s) => s.outlineStyle !== 'none');   // a row draws its ring on the area it covers
            return [String(all.indexOf(e)), ring ? 'ring' : 'none', (e.getAttribute('aria-label') || e.textContent || e.tagName).slice(0, 30)]; })()`) as [string, string, string] | null;
          if (!at) continue;
          seen.add(at[0]);
          if (at[1] === 'none') noRing.push(at[2]);
        }
        expect.soft(seen.size, `${place}, ${theme}: reached by Tab`).toBeGreaterThanOrEqual(Math.min(left, 40));
        expect.soft(noRing, `${place}, ${theme}: focus ring`).toEqual([]);
      }
    }
    expect(errors).toEqual([]);
  }, T);
});
