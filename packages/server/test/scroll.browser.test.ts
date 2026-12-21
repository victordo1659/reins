// W49 T6: thin themed scroll bars. Headless Chromium, a real server, no model call.
// The side list, the chat feed and the Settings body are thin and use the --scroll token in both themes.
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
const SHOTS = process.env.SCROLL_SHOTS;

describe.skipIf(skip)('scroll bars (W49 T6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('side list, feed and Settings are thin and use the token colours in dark and light', async () => {
    store = openStore(':memory:');
    const eng = testEngine([]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const cwd = tmpDir();
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, engine: 'claude-sub' }) });
      expect(r.ok).toBe(true);
      ids.push(((await r.json()) as { id: string }).id);
    }
    for (let i = 0; i < 60; i++) {
      store.appendLog(ids[0]!, { type: 'message', data: { role: 'user', text: `question number ${i}` } });
      store.appendLog(ids[0]!, { type: 'engine', data: { type: 'text', text: `answer number ${i} with a few words to fill the line` } });
      store.appendLog(ids[0]!, { type: 'turn_ended', data: { cost: 0 } });
    }
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 700 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`);
    await page.reload();
    await page.locator('.rail').waitFor();
    await page.locator('.log').first().waitFor();

    // what a token resolves to: a probe element coloured by it (page code is strings: this package has no DOM types)
    const token = (name: string) => page.evaluate(`(() => { const el = document.createElement('i'); el.style.color = 'var(${name})'; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; })()`) as Promise<string>;
    const style = (sel: string) => page.evaluate(`(() => { const cs = getComputedStyle(document.querySelector('${sel}')); return { width: cs.scrollbarWidth, color: cs.scrollbarColor, gutter: cs.scrollbarGutter }; })()`) as Promise<{ width: string; color: string; gutter: string }>;
    const theme$ = (t: string) => page.evaluate(`document.documentElement.dataset.theme = '${t}'`);
    for (const theme of ['dark', 'light']) {
      await theme$(theme);
      const scroll = await token('--scroll');
      const hi = await token('--scroll-hi');
      expect(scroll).not.toBe(hi);
      for (const sel of ['.rail', '.log']) {
        const s = await style(sel);
        expect(s.width, `${theme} ${sel}`).toBe('thin');
        expect(s.color.startsWith(scroll), `${theme} ${sel} ${s.color} vs ${scroll}`).toBe(true);
      }
      const rail = await style('.rail');
      expect(rail.gutter).toContain('stable');
      const w = (await page.evaluate(`(() => { const r = document.querySelector('.rail'); return { client: r.clientWidth, offset: r.offsetWidth }; })()`)) as { client: number; offset: number };
      expect(w.client).toBeLessThanOrEqual(w.offset);
      if (SHOTS) await page.locator('.rail').screenshot({ path: path.join(SHOTS, `rail-${theme}.png`) });
    }

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.locator('main[aria-label="Settings"]').waitFor();
    for (const theme of ['dark', 'light']) {
      await theme$(theme);
      const scroll = await token('--scroll');
      const s = await style('main[aria-label="Settings"]');
      expect(s.width, `${theme} settings`).toBe('thin');
      expect(s.color.startsWith(scroll), `${theme} settings ${s.color} vs ${scroll}`).toBe(true);
    }
  }, T);

  it('keeps the hidden tab strip bar hidden', async () => {
    const css = fs.readFileSync(fileURLToPath(new URL('../../app/src/tabs.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/\.ctabs\s*\{[^}]*scrollbar-width:\s*none/);
  });
});
