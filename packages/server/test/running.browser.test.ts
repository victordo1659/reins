// W44 T5: the Running page. Headless Chromium against a real server with a fake model: a running chat, a live background job, a hold.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { shellToolName } from '../src/loop/tools.js';
import { openRunning, skipWelcome } from './browser-start.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const win = process.platform === 'win32';

/** A user tool `holder` that takes the `computer` hold (the same fixture as background-routes.test.ts). */
function holderMod(dir: string) {
  const mod = path.join(dir, 'mods', 'holder');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'holder', kind: 'tool', version: '1.0.0', label: 'Holder', description: 'Takes the computer hold', main: 'index.js', order: 130, provides: { tools: ['holder'] } }));
  fs.writeFileSync(path.join(mod, 'index.js'), `export default (api) => api.registerTool({ spec: { name: 'holder', description: 'Holds.', schema: { type: 'object', properties: {}, additionalProperties: false }, readOnly: true }, run: async (i, ctx) => { ctx.hold('computer', 'Using the computer', () => {}); return 'held'; } });\n`);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ holder: hashFiles(readFolder(mod, 'holder')) }));
}

describe.skipIf(skip)('the Running page (W44 T5)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  it('lists what runs, opens its log and chat, takes back the computer, stops, and stays quiet while hidden', async () => {
    const dir = tmpDir();
    holderMod(dir);
    const script = path.join(tmpDir(), 'wait.mjs');
    fs.writeFileSync(script, `console.log('waiting'); setInterval(() => {}, 1000);`);
    const run = (bg: boolean) => ({ name: shellToolName(process.platform), input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}'`, ...(bg ? { background: true } : {}) } });
    // chat B: a background job, then the hold; chat A: a shell call that keeps it running
    const w = await bootLoop([{ tools: [run(true)], text: 'started' }, { tools: [{ name: 'reins_call', input: { id: 'tool:holder', input: {} } }], text: 'held' }, { tools: [run(false)], text: 'done' }], { dir });
    w.store.putSetting('autoApprove', true);
    const b = await w.session();
    await w.say(b, 'go');
    await w.settled(b, 1);
    await w.say(b, 'hold');
    await w.settled(b, 2);
    const a = await w.session();
    await w.say(a, 'work');

    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const origin = new URL(w.srv.url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let polls = 0;
    await page.route('**/api/running', (route) => { polls++; return route.continue(); });
    await page.goto(w.srv.url);
    await openRunning(page);
    const now = page.getByRole('main', { name: 'Running' });
    const chatRow = now.locator('.lrow', { hasText: 'working' });
    const bgRow = now.locator('.lrow', { hasText: 'waiting' });
    const holdRow = now.locator('.lrow', { hasText: 'Using the computer' });

    // 1. the three kinds show, with elapsed time and cost
    await chatRow.waitFor();
    expect(await chatRow.innerText()).toMatch(/working \d+(s|m)/);
    expect(await chatRow.innerText()).not.toContain('$0.00');   // a turn that has not ended has spent nothing to show
    await bgRow.waitFor();
    expect(await bgRow.innerText()).toMatch(/running \d+(s|m)/);
    await holdRow.waitFor();

    // 2. Open log shows the output (from the right-click menu)
    await bgRow.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open log', exact: true }).click();
    await bgRow.locator('pre', { hasText: 'waiting' }).waitFor();

    // 3. Open as tab opens that row's chat
    await bgRow.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Open as tab', exact: true }).click();
    await page.getByRole('tablist', { name: 'Open chats' }).getByRole('tab').first().waitFor();
    await openRunning(page);
    await bgRow.waitFor();

    // 4. Take back control removes the hold
    await holdRow.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Take back control', exact: true }).click();
    await holdRow.waitFor({ state: 'detached' });

    // 5. Stop on the background row takes it off this page; the Inbox lists it under Finished, with its log
    await bgRow.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Stop', exact: true }).click();
    await bgRow.waitFor({ state: 'detached' });
    expect(await now.getByRole('heading', { name: 'Finished' }).count()).toBe(0);
    expect((await w.api('GET', `/api/background?session=${b}`)).json.items[0].state).toBe('ended');
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: /^Inbox/ }).click();
    const ended = page.getByRole('main', { name: 'Inbox' }).getByRole('region', { name: 'Finished' }).locator('.lrow', { hasText: /ended/i }).first();
    await ended.getByRole('button', { name: 'Open log', exact: true }).click();
    await ended.locator('pre', { hasText: 'waiting' }).waitFor();
    await ended.getByRole('button', { name: 'Close log', exact: true }).click();
    await ended.locator('pre').waitFor({ state: 'detached' });
    await openRunning(page);

    // 6. Stop on the running chat takes it off Now
    await chatRow.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Stop', exact: true }).click();
    await chatRow.waitFor({ state: 'detached' });
    await now.getByText('Nothing is running.').waitFor();

    // 7. plain words
    const text = await now.innerText();
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('—');

    // 8. hidden: no poll for longer than the 2 s interval; visible again: it polls
    await page.evaluate("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));");
    await page.waitForTimeout(500);
    const before = polls;
    await page.waitForTimeout(2500);
    expect(polls).toBe(before);
    await page.evaluate("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'));");
    await expect.poll(() => polls).toBeGreaterThan(before);
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);
});
