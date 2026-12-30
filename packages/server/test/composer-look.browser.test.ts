// W50 T5, the composer half (split from chat-look in W53): a real message to the fake provider, the working line, the composer and Stop.
// Screenshots go to docs/plan/w50-shots (name prefix: CHAT_LOOK_SHOTS, default after-).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard } from './browser-start.js';
import { shellToolName } from '../src/loop/tools.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const SHOTS = fileURLToPath(new URL('../../../docs/plan/w50-shots/', import.meta.url));
const PREFIX = process.env.CHAT_LOOK_SHOTS ?? 'after';
const shot = async (page: Page, name: string) => { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${PREFIX}-${name}.png`) }); };

describe.skipIf(skip)('composer look (W50)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('send to Stop: one working line, a short composer, a true stop', async () => {
    let folder = '';
    const w = await browserLoop([], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    // one Bash call, then a text reply that hangs: the working line must not repeat the command (W50 review 5)
    w.fake.push({ toolCalls: [{ id: 'toolu_0', name: shellToolName(process.platform), args: JSON.stringify({ command: 'echo wl-marker-7' }) }] }, { text: 'DONE', hangMs: 4000 });
    folder = w.cwd;
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 520, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const idleH = (await page.locator('.composer').boundingBox())!.height;
    await page.getByRole('switch', { name: 'Auto-approve' }).check();   // a turn held on a question has no working line (W57 T3)
    await box.fill('hello there');
    await box.press('Enter');
    await page.locator('.msg.user', { hasText: 'hello there' }).first().waitFor({ timeout: 300 });
    await shot(page, 'start');

    // every 100 ms until idle: exactly one working line, and it is the last item of the feed
    const bad: string[] = [];
    const t0 = Date.now();
    let stopped = false;
    let shotRunning = false;
    while (Date.now() - t0 < 20_000) {
      const s = await page.evaluate(() => {
        const rein = (globalThis as any).document.querySelector('.sx-rein');
        const lines = (globalThis as any).document.querySelectorAll('.sx-working');
        const last = rein?.lastElementChild;
        return { text: lines[0]?.textContent ?? '', ended: [...(globalThis as any).document.querySelectorAll('.sx-turn')].some((n: any) => n.textContent.includes('stopped')), kstate: [...(globalThis as any).document.querySelectorAll('.sx-turn .sx-kstate')].some((n: any) => n.getBoundingClientRect().width > 0), idle: !!(globalThis as any).document.querySelector('.statusbar [data-status="idle"]'), n: lines.length, last: !!last && (last === lines[0] || last.contains(lines[0] ?? null)) };
      });
      const elapsed = Date.now() - t0;
      if (elapsed > 300 && s.idle) break;
      if (!s.idle) {
        // after Stop is pressed the turn ends and the line goes; the status bar says idle a moment later
        // W50 F1 N7: from Stop to the real end (the head says stopped) the working line stays
        if (stopped) { if (!s.ended && s.n !== 1) bad.push(`${elapsed} ms: after Stop the working line is gone before the turn ended`); await page.waitForTimeout(100); continue; }
        if (s.n !== 1) bad.push(`${elapsed} ms: ${s.n} working lines`);
        else if (!s.last) bad.push(`${elapsed} ms: the working line is not last`);
        if (s.text.includes('wl-marker-7')) bad.push(`${elapsed} ms: the working line repeats the command`);
        if (s.kstate) bad.push(`${elapsed} ms: the turn head shows its running words`);
        if (!shotRunning) {
          shotRunning = true;
          expect.soft(await page.locator('.cnote').count()).toBe(0);
          expect.soft(await box.getAttribute('placeholder')).toBe('Steer the agent: it reads this at its next step');
          const kids = await page.locator('.cfoot > *').evaluateAll((els: any[]) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
          // W53: at 520 px the sidebar is a strip, so the composer is past its 260 px rule and the round send button is --ctl (36); the chips are 32
          for (const h of kids) expect.soft(h).toBeLessThanOrEqual(36);
          // W53: two chip rows of --ctl-sm (32) and the bigger type make it 156
          expect.soft(idleH, 'idle composer height at 520 px').toBeLessThanOrEqual(156);
          expect.soft((await page.locator('.composer').boundingBox())!.height, 'busy composer height at 520 px').toBeLessThanOrEqual(156);
          console.log('cfoot child heights: ' + kids.join(','));
          console.log(`composer height idle/busy at 520 px: ${Math.round(idleH)}/${Math.round((await page.locator('.composer').boundingBox())!.height)}`);
          await shot(page, 'running');
          await page.emulateMedia({ reducedMotion: 'reduce' });
          expect.soft(await page.locator('.sx-wtext').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).animationName), 'reduced motion').toBe('none');
          await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        if (!stopped && elapsed > 2000) { stopped = true; await page.getByRole('button', { name: 'Stop' }).click(); }
      }
      await page.waitForTimeout(100);
    }
    expect.soft(bad).toEqual([]);
    expect(stopped).toBe(true);
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await page.waitForTimeout(1200);   // longer than one tick of the seconds counter
    const rein = await page.locator('.sx-rein').innerText();
    const head = await page.locator('.sx-turn').first().innerText();
    await shot(page, 'stopped');
    expect.soft(head).toContain('stopped');
    const secs = Number(/stopped · (\d+) s/.exec(head)?.[1] ?? 0);
    expect.soft(secs).toBeGreaterThanOrEqual(2);
    expect.soft(rein).not.toContain('done');
    expect.soft(rein.toLowerCase()).not.toContain('nothing to save');
    expect.soft(rein).not.toContain('<1 s');
    expect.soft(await page.locator('.sx-feed .chip', { hasText: /^Stop$/ }).count(), 'a Stop chip in the feed').toBe(0);
    expect.soft(rein).not.toContain('failed');
  }, T);
});
