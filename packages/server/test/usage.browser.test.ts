// W55 T8: the Usage page and the live figures. Headless Chromium against the built app and a real server with a fake model, in temp homes.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { openStore } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { FAKE_PROVIDER } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const SHOTS = fileURLToPath(new URL('../../../spike/tmp/w55-T8/', import.meta.url));
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 300_000;
const W = 30_000;

/** 822 calls in 119 files of 4.65 MB (the largest 1.5 MB) over 89 days, as the owner's old files are: no line has a time. */
const FILES = 119;
const CALLS = 822;
const HELD = 40;   // files read before the backfill is held
const callsOf = (i: number) => Math.floor(CALLS / FILES) + (i < CALLS % FILES ? 1 : 0);
const backOf = (i: number) => Math.floor((i * 88) / (FILES - 1));
const within = (days: number, files = FILES) => Array.from({ length: files }, (_, i) => i).reduce((n, i) => n + (backOf(i) < days ? callsOf(i) : 0), 0);
const titleOf = (i: number) => `${i % 11 === 1 ? 'Scheduled: ' : ''}Chat ${String(i).padStart(3, '0')}`;

function seed(dir: string) {
  const store = openStore(path.join(dir, 'reins.db'));
  const folder = path.join(dir, 'conversations');
  const cwd = tmpDir();
  fs.mkdirSync(folder, { recursive: true });
  const today = new Date();
  const clock = vi.spyOn(Date, 'now');
  const ids = new Map<string, string>();
  for (let i = 0; i < 131; i++) {
    const id = `chat-${i}`;
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (i < FILES ? backOf(i) : 0), 12).getTime();
    clock.mockReturnValue(day - i * 1000);
    store.createSession({ id, cwd, engine: FAKE_PROVIDER, title: titleOf(i) });
    ids.set(titleOf(i), id);
    if (i >= FILES) continue;   // 12 chats have no file
    const conv = `conversation-${i}`;   // an id the backfill takes has 8 characters or more
    store.updateSession(id, { engineSessionId: conv });
    const pad = 'word '.repeat(i === 0 ? 42_000 : 760);
    const lines = Array.from({ length: callsOf(i) }, (_, k) => {
      const tool = `toolu_${i}_${k}`;
      store.appendLog(id, { type: 'engine', data: { type: 'tool_call', id: tool, tool: 'Read', input: {} } });
      return JSON.stringify({ t: 'msg', role: 'assistant', blocks: [{ type: 'text', text: pad }, { type: 'tool_call', id: tool, name: 'Read', input: {} }],
        usage: { model: i % 5 === 0 ? 'other-model' : 'fake-model', input: 1000 + i, output: 400, cacheRead: 90_000, cacheWrite: 6000, cost: (1 + (i % 13)) / 100 } });
    });
    const file = path.join(folder, `${conv}.jsonl`);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    fs.utimesSync(file, new Date(day), new Date(day));
  }
  clock.mockRestore();
  return { store, ids };
}

/** Holds the backfill when it opens file number `HELD + 1`, until `release`. */
function holdBackfill(dir: string) {
  const folder = path.join(dir, 'conversations') + path.sep;
  const open = fs.promises.open.bind(fs.promises);
  let release!: () => void;
  const gate = new Promise<void>((ok) => { release = ok; });
  let opened = 0;
  const spy = vi.spyOn(fs.promises, 'open').mockImplementation(async (...a) => {
    if (String(a[0]).startsWith(folder) && ++opened > HELD) await gate;
    return open(...a);
  });
  return { release, restore: () => { release(); spy.mockRestore(); } };
}

async function openApp(browser: Browser, url: string) {
  const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await skipWelcome(page);
  page.setDefaultTimeout(W);
  const origin = new URL(url).origin;
  await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
    const p = new URL(route.request().url()).pathname;
    const f = path.join(APP, p === '/' ? 'index.html' : p);
    return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { page, errors };
}

describe.skipIf(skip)('the Usage page in the browser (W55 T8)', () => {
  let browser: Browser | undefined;
  let undo: (() => void) | undefined;
  afterEach(async () => { undo?.(); undo = undefined; vi.restoreAllMocks(); await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  it('counts 822 old calls, shows them fast, and every part of the page works', async () => {
    const dir = tmpDir();
    const { store, ids } = seed(dir);
    const held = holdBackfill(dir);
    undo = held.restore;
    const w = await bootLoop([], { dir, store });
    browser ??= await chromium.launch();
    const { page, errors } = await openApp(browser, w.srv.url);
    await page.goto(w.srv.url);
    const views = page.getByRole('navigation', { name: 'Views' });
    const nav = (name: string) => views.getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();
    const usage = page.getByRole('main', { name: 'Usage' });
    const figure = (name: string) => usage.locator('.usage-totals div', { has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd');
    const range = (days: number) => usage.getByRole('button', { name: `${days} days`, exact: true }).click();
    const callsShow = (n: number) => expect.poll(() => figure('Calls').innerText(), { timeout: W }).toBe(String(n));

    // 1. opened during the backfill: what it has, the words, and then all of it with no click
    await nav('Settings');
    await page.getByRole('button', { name: 'Usage', exact: true }).click();
    await range(90);
    await usage.getByText(`Still counting older chats: ${HELD} of ${FILES}. The numbers will go up.`).waitFor();
    await callsShow(within(90, HELD));
    held.release();
    await callsShow(CALLS);
    await usage.getByText('Still counting').waitFor({ state: 'detached' });
    expect(await usage.innerText()).not.toMatch(/could not be read|no saved time/);

    // 2. within 300 ms of the click, median of 5
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      await nav('Settings');
      await usage.waitFor({ state: 'detached' });
      times.push(await page.evaluate<number>(`new Promise((done) => {
        const at = performance.now();
        const seen = new MutationObserver(() => {
          if (!document.querySelector('.usage-totals')) return;
          seen.disconnect();
          requestAnimationFrame(() => setTimeout(() => done(performance.now() - at)));
        });
        seen.observe(document.body, { childList: true, subtree: true });
        document.querySelector('[data-id="usage"] .ropen').click();
      })`));
    }
    process.stdout.write(`W55 T8: ms from the click to the totals: ${times.map((t) => t.toFixed(0)).join(', ')}\n`);
    expect([...times].sort((a, b) => a - b)[2]).toBeLessThan(300);

    // 3. 7, 30 and 90 days change the numbers
    const seen: string[] = [];
    for (const days of [7, 30, 90]) {
      await range(days);
      await callsShow(within(days));
      seen.push(await figure('Tokens').innerText());
      expect(await usage.locator('.usage-col').count()).toBe(days);
    }
    expect(new Set(seen).size).toBe(3);

    // 4. Tab reaches every control, and the graph's table
    const controls = usage.locator('button, summary');
    const count = await controls.count();
    expect(count).toBe(1 + 3 + 1 + 10);   // Back, the ranges, the table's fold, the chats
    await controls.first().focus();
    const reached = new Set<number>();
    for (let i = 0; i < count + 5; i++) {
      const at = await page.evaluate<number>(`[...document.querySelectorAll('main[aria-label="Usage"] button, main[aria-label="Usage"] summary')].indexOf(document.activeElement)`);
      if (at >= 0) reached.add(at);
      await page.keyboard.press('Tab');
    }
    expect(reached.size).toBe(count);
    await usage.locator('summary').focus();
    await page.keyboard.press('Enter');
    const table = usage.locator('details table');
    await table.waitFor();
    expect(await table.locator('tbody tr').count()).toBe(90);

    // 5. shots for the lead: light and dark, wide and 900 px, tall enough for the whole page
    await usage.locator('summary').click();
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
      // the chosen range (90) is the only raised one: [pressed, no shadow, no background]
      await expect.poll(() => page.evaluate(`[...document.querySelectorAll('.usage-ranges button')].map((b) => { const s = getComputedStyle(b); return [b.getAttribute('aria-pressed'), s.boxShadow === 'none', s.backgroundColor === 'rgba(0, 0, 0, 0)']; })`), { message: theme })
        .toEqual([['false', true, true], ['false', true, true], ['true', false, false]]);
      for (const width of [1440, 900]) {
        await page.setViewportSize({ width, height: 1700 });
        await page.screenshot({ path: path.join(SHOTS, `usage-${theme}-${width}.png`) });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // 6. a 500 from the server: the words and Try again, which then works
    const sums = store.usageSums.bind(store);
    store.usageSums = () => { throw new Error('disk gone'); };
    await nav('Settings');
    await page.getByRole('button', { name: 'Usage', exact: true }).click();
    await usage.getByText('Reins could not read your usage.').waitFor();
    expect(await usage.locator('.usage-totals').count()).toBe(0);
    expect(await usage.innerText()).not.toContain('disk gone');
    store.usageSums = sums;
    await usage.getByRole('button', { name: 'Try again' }).click();
    await figure('Calls').waitFor();
    await usage.getByRole('alert').waitFor({ state: 'detached' });

    // 7. a chat row opens that chat
    const row = usage.locator('button.usage-chat').first();
    const title = await row.innerText();
    await row.click();
    await usage.waitFor({ state: 'detached' });
    await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('s')).toBe(ids.get(title));

    expect(errors).toEqual([]);
    await page.context().close();
  }, T);

  it('shows the cost so far while a second call is held, keeps it over a reload, then shows the final one', async () => {
    const w = await bootLoop();
    w.fake.push(
      { toolCalls: [{ id: 'toolu_0', name: shellToolName(process.platform), args: JSON.stringify({ command: `node -e "require('fs').writeFileSync('a.txt','A')"` }) }], usage: { input_tokens: 10_000 } },
      { text: 'DONE', usage: { input_tokens: 20_000 } },
    );
    const id = await w.session();
    browser ??= await chromium.launch();
    const { page, errors } = await openApp(browser, w.srv.url);
    await page.goto(`${w.srv.url}&s=${id}&v=sessions`);
    const bar = page.locator('.statusbar');
    const cost = () => bar.locator('[data-key="cost"]').innerText();
    await bar.locator('[data-key="cost"]').waitFor();
    await w.say(id, 'go');
    const question = await askedQuestion(w.store, id, 'tool', W);
    // The first call has ended and asks to run its command; the second is not made yet.
    await expect.poll(cost, { timeout: W }).toBe('$0.010 so far');
    await expect.poll(() => bar.locator('[data-key="context"]').innerText()).toContain('at least 5% full');
    await page.reload();
    await expect.poll(cost, { timeout: W }).toBe('$0.010 so far');
    await w.answer(id, question.id, 'y');
    await w.settled(id, 1, W);
    await expect.poll(cost, { timeout: W }).toBe('$0.030');
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);
});
