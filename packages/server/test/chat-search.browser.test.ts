// W46 T6: search hits in the command bar, opening at the hit. Headless Chromium, a real server, a scripted engine (no model call).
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

describe.skipIf(skip)('search hits in the command bar (W46 T6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('lists hits after two letters, opens the chat at the row, keeps panes and says failures', async () => {
    store = openStore(':memory:');
    const eng = testEngine([]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(r.ok).toBe(true);
      const text = await r.text();
      return (text ? JSON.parse(text) : {}) as { id: string };
    };
    const cwd = tmpDir();
    const a = (await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).id;
    const b = (await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).id;
    await call('POST', `/api/sessions/${a}/settings`, { title: 'Alpha chat' });
    await call('POST', `/api/sessions/${b}/settings`, { title: 'Bravo chat' });
    for (let i = 0; i < 80; i++) store.appendLog(a, { type: 'message', data: { role: 'user', text: `filler message number ${i} to make the log long` } });
    const hit = store.appendLog(a, { type: 'message', data: { role: 'user', text: 'a purple otter' } }).seq;
    store.appendLog(a, { type: 'engine', data: { type: 'tool_call', text: 'otter', input: { cmd: 'otter' } } });
    store.appendLog(b, { type: 'engine', data: { type: 'text', text: 'otters are fine' } });
    store.appendLog(b, { type: 'engine', data: { type: 'tool_call', text: 'otter', input: { cmd: 'otter' } } });

    // a finished turn whose early words are folded with its work; written before the page loads (the store does not push)
    const c = (await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).id;
    await call('POST', `/api/sessions/${c}/settings`, { title: 'Charlie chat' });
    const add = (type: string, data: unknown) => store!.appendLog(c, { type, data }).seq;
    add('message', { role: 'user', text: 'look around' });
    const hidden = add('engine', { type: 'text', text: 'a quiet heron' });
    add('engine', { type: 'tool_call', id: 't1', tool: 'Read', input: { path: 'x' } });
    add('engine', { type: 'tool_result', id: 't1', tool: 'Read', output: 'ok' });
    add('engine', { type: 'text', text: 'all done' });
    add('turn_ended', {});

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const asked: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));    page.on('request', (r) => { if (r.url().includes('/api/search')) asked.push(r.url()); });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${b}&v=sessions'`);
    await page.reload();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    const search = bar.getByRole('combobox', { name: 'Search' });
    const lines = bar.getByRole('option').filter({ hasText: ' . ' });

    // 1. one letter asks nothing; "otter" lists the two rows (not the tools'), each with its chat title
    await page.keyboard.press('Control+k');
    await search.fill('o');
    await page.waitForTimeout(600);
    expect(asked).toEqual([]);
    await search.fill('otter');
    await expect.poll(() => lines.count()).toBe(2);
    expect(await lines.allInnerTexts()).toEqual(expect.arrayContaining([expect.stringContaining('Alpha chat . you'), expect.stringContaining('Bravo chat . AI')]));

    // 1b. W53: a hit among a finished turn's folded work opens the fold and takes the focus
    await search.fill('heron');
    await expect.poll(() => lines.count()).toBe(1);
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(`document.activeElement?.getAttribute('data-seq') ?? ''`)).toBe(String(hidden));
    expect(await page.getByRole('button', { name: /^Worked for / }).getAttribute('aria-expanded')).toBe('true');
    await page.keyboard.press('Control+k');
    await search.fill('otter');
    await expect.poll(() => lines.count()).toBe(2);

    // 2. Enter on A's line: A opens, the row is in view, outlined and focused
    const mine = lines.filter({ hasText: 'Alpha chat' });
    for (let i = 0; i < 6 && (await mine.getAttribute('aria-selected')) !== 'true'; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await bar.waitFor({ state: 'hidden' });
    await expect.poll(() => page.url()).toContain(`s=${a}`);
    const row = page.locator(`.sx-feed [data-seq="${hit}"]`);
    await row.waitFor();
    await expect.poll(() => row.getAttribute('class')).toContain('sx-hit');
    await expect.poll(() => page.evaluate(`document.activeElement?.getAttribute('data-seq') ?? ''`)).toBe(String(hit));
    const inside = await page.evaluate(`(() => {
      const r = document.querySelector('.sx-feed [data-seq="${hit}"]').getBoundingClientRect();
      const f = document.querySelector('.sx-feed').getBoundingClientRect();
      return r.top >= f.top - 1 && r.bottom <= f.bottom + 1;
    })()`);
    expect(inside).toBe(true);

    // 3. A open in pane 2 of two panes: the hit focuses pane 2 and adds no tab
    await page.keyboard.press('Control+k');
    await search.fill('Split right');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.locator('.pane').count()).toBe(2);
    await page.getByRole('tab', { name: /Bravo chat/ }).first().click();
    const tabs = await page.getByRole('tab').count();
    await page.keyboard.press('Control+k');
    await search.fill('otter');
    await expect.poll(() => lines.count()).toBe(2);
    const again = lines.filter({ hasText: 'Alpha chat' });
    for (let i = 0; i < 6 && (await again.getAttribute('aria-selected')) !== 'true'; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.url()).toContain(`s=${a}`);
    await expect.poll(() => page.locator('.pane.on').count()).toBe(1);
    await expect.poll(() => page.evaluate(`document.activeElement?.getAttribute('data-seq') ?? ''`)).toBe(String(hit));
    await expect.poll(() => page.evaluate(`!!document.activeElement?.closest('.pane.on')`)).toBe(true);
    expect(await page.getByRole('tab').count()).toBe(tabs);

    // 4. a 500 is a toast; a 404 is a line in the bar
    await page.route('**/api/search*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) }));
    await page.keyboard.press('Control+k');
    await search.fill('otter');
    await page.getByText('Could not search the chats', { exact: false }).first().waitFor();
    await page.keyboard.press('Escape');
    await page.unroute('**/api/search*');
    await page.route('**/api/search*', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Not found.' }) }));
    await page.keyboard.press('Control+k');
    await search.fill('otter');
    await bar.getByRole('status').filter({ hasText: 'Search inside chats is off.' }).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
