// W33 V1: the horse replaces the glyph. A running turn gallops, live thinking thinks, an open question has no horse (its card says it), and reduced motion is a still horse.
// Headless Chromium against a real server; sessions are seeded in the log (no engine starts), as agents.browser.test does.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toChat } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const STEPS = [{ id: 'work', kind: 'phase', title: 'work' }];

describe.skipIf(skip)('the horse (W33 V1)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('gallops on a running turn, thinks while thinking, has no horse on a question, is still under reduced motion', async () => {
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const api = async (url: string, body: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return await r.json() as { id: string };
    };
    const make = async () => (await api('/api/sessions', { cwd: tmpDir(), engine: 'claude-sub' })).id;
    const seed = (id: string, ...rows: [string, unknown][]) => {
      store!.appendLog(id, { type: 'run_started', data: { workflow: 'w', steps: STEPS, budget: { turns: 40, minutes: 60, usd: 4 } }, runId: 'r1' });
      store!.appendLog(id, { type: 'step_started', data: { step: 'work', parents: [] }, runId: 'r1' });
      for (const [type, data] of rows) store!.appendLog(id, { type, data, runId: 'r1' });
    };
    const running = await make();
    seed(running, ['engine', { type: 'tool_call', tool: 'Read', input: { path: 'held.txt' } }]);
    const thinking = await make();
    seed(thinking, ['engine', { type: 'thinking', tokens: 321 }]);
    store.appendLog(thinking, { type: 'status', data: { status: 'running' } });   // the live head says "thinking" only while the session is busy
    const asking = await make();
    seed(asking, ['question', { id: 'q1', kind: 'tool', prompt: 'Wants to run npm test' }]);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const open = async (id: string) => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
      await page.reload();
      await toChat(page);
      return page.getByRole('region', { name: 'Run log' });
    };
    const names = (loc: ReturnType<Page['locator']>) => loc.evaluate((el: any) => el.getAnimations().map((a: any) => a.animationName));
    const bodyStyle = (loc: ReturnType<Page['locator']>) => loc.evaluate((el: any) => { const s = el.ownerDocument.defaultView.getComputedStyle(el); return { transform: s.transform, animation: s.animationName }; });

    let log = await open(running);
    await log.locator('.sx-working .horse.gallop').waitFor();
    expect(await log.locator('.sx-working').innerText()).not.toContain('⌁');
    expect(await names(log.locator('.sx-working .horse .strip'))).toEqual(['h-strip']);
    expect(await names(log.locator('.sx-working .horse .body').first())).toContain('g-body');
    // the strip is the one thing that runs: a part that moves by itself paints the page on every frame of the screen
    const runs = await log.locator('.sx-working .horse').evaluate((el: any) => el.getAnimations({ subtree: true }).filter((a: any) => a.playState === 'running').map((a: any) => a.animationName));
    expect(runs).toEqual(['h-strip']);
    // and its poses differ, or the horse would stand still
    const poses = await log.locator('.sx-working .horse .body').evaluateAll((els: any[]) => els.map((el) => el.ownerDocument.defaultView.getComputedStyle(el).transform));
    expect(poses).toHaveLength(12);
    expect(new Set(poses).size).toBeGreaterThan(6);

    log = await open(thinking);
    await log.locator('.row.think .horse.think').waitFor();
    expect(await log.locator('.sx-working').count()).toBe(0);

    // W57 T3: an open question has its card and no line of its own, so no horse
    log = await open(asking);
    await log.getByRole('region', { name: 'tool question' }).waitFor();
    expect(await log.locator('.horse').count()).toBe(0);

    log = await open(running);
    const body = log.locator('.horse.gallop .strip');
    await body.waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect((await bodyStyle(body)).animation).toBe('none');
    // app.css also stops every animation under reduced motion, so the horse's own rule is checked too: no horse animation sits outside the no-preference block
    const loose = await page.evaluate(() => {
      const walk = (rules: any, safe: boolean): string[] => [...rules].flatMap((r: any) => r.cssRules && r.media
        ? walk(r.cssRules, safe || r.conditionText.includes('no-preference'))
        : !safe && r.selectorText && /\.(gallop|think)\b/.test(r.selectorText) && r.style.animationName ? [r.selectorText] : []);
      return [...(globalThis as any).document.styleSheets].flatMap((s) => walk(s.cssRules, false));
    });
    expect(loose).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});
