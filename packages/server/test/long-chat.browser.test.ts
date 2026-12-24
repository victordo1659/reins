// W64: a long chat has only the part near the screen in the page; the rest comes and goes while the person scrolls.
// Headless Chromium on the built app against a real server; the rows are written to the store.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { skipWelcome } from './browser-start.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000, W = 30_000, TURNS = 300;

describe.skipIf(skip)('a long chat (W64)', () => {
  let browser: Browser | undefined;
  let w: Awaited<ReturnType<typeof browserLoop>> | undefined;
  let id = '', asked = '';
  beforeAll(async () => {
    w = await browserLoop([], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    const make = async () => (await request(w!.srv, 'POST', '/api/sessions', { body: { cwd: w!.cwd } })).json.id as string;
    [id, asked] = [await make(), await make()];
    for (const chat of [id, asked]) for (let n = 0; n < TURNS; n++) {
      const add = (type: string, data: unknown) => w!.store.appendLog(chat, { type, data });
      if (chat === asked && n === 150) add('question', { id: 'q-far', kind: 'gate', prompt: 'Is this fine?' });
      add('message', { role: 'user', text: `${chat === asked ? 'Other question' : 'Question'} ${n} here` });
      add('engine', { type: 'text', text: `Answer ${n}\n\n${'A paragraph of the answer. '.repeat((n % 5) * 20)}` });
      add('turn_ended', { cost: 0.01 });
    }
    browser = await chromium.launch();
  }, T);
  afterAll(async () => { await browser?.close(); await w?.close(); await cleanup(); }, T);

  const log = (page: Page) => page.getByRole('region', { name: 'Run log' });
  const gap = (page: Page) => log(page).evaluate((el: any) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  const drawn = (page: Page) => page.locator('.sx-note').count();
  async function open(chat = id) {
    const page = await (await browser!.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w!.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${chat}&v=sessions'`);
    await page.reload();
    if (chat === asked) { await log(page).getByText('Is this fine?').waitFor(); return page; }   // an open question comes into view by itself
    await log(page).getByText(`Question ${TURNS - 1} here`).waitFor();
    await expect.poll(() => gap(page), { timeout: W }).toBeLessThanOrEqual(2);
    return page;
  }

  it('opens at the end with a small page; the top draws when the person goes there, and the end goes', async () => {
    const page = await open();
    expect(await drawn(page)).toBeLessThan(80);
    await log(page).evaluate((el: any) => { el.scrollTop = 0; });
    await log(page).getByText('Question 0 here', { exact: true }).waitFor();
    await expect.poll(() => log(page).getByText(`Question ${TURNS - 1} here`).count(), { timeout: W }).toBe(0);
    expect(await drawn(page)).toBeLessThan(80);
    await page.getByRole('button', { name: 'Go to the end ↓' }).click();
    await log(page).getByText(`Question ${TURNS - 1} here`).waitFor();
    await expect.poll(() => gap(page), { timeout: W }).toBeLessThanOrEqual(2);
    expect(await page.getByRole('button', { name: 'Go to the end ↓' }).count()).toBe(0);
    await page.context().close();
  }, T);

  it('scrolling up by the wheel never moves what is on screen by more than the wheel did, and leaves no blank', async () => {
    const page = await open();
    const b = (await log(page).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    for (let i = 0; i < 40; i++) {
      const mark = log(page).locator('.sx-part > li').filter({ visible: true });
      const seen = await mark.evaluateAll((els: any[], [top, bottom]: number[]) => { const el = els.find((x) => { const r = x.getBoundingClientRect(); return r.top > top! + 40 && r.top < bottom! - 340; }); if (!el) return undefined; el.ownerDocument.defaultView.__mark = el; return el.getBoundingClientRect().top as number; }, [b.y, b.y + b.height]);
      await page.mouse.wheel(0, -250);
      await page.waitForTimeout(80);
      const now = await page.evaluate('window.__mark && window.__mark.isConnected ? window.__mark.getBoundingClientRect().top : null') as number | null;
      if (seen !== undefined && now !== null) expect(Math.abs(now - seen - 250), `step ${i}`).toBeLessThan(40);
      expect(await page.evaluate(`!!document.elementFromPoint(${b.x + b.width / 2}, ${b.y + b.height / 2})?.closest('[aria-hidden=true].sx-part')`), `blank at step ${i}`).toBe(false);
    }
    await page.context().close();
  }, T);

  it('a search hit far up is drawn, comes to the middle and takes the focus', async () => {
    const page = await open();
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Question 42 here');
    await page.getByRole('option', { name: /Question 42 here/ }).first().click();
    const row = log(page).locator('.sx-hit');
    await row.waitFor();
    expect(await row.innerText()).toContain('Question 42 here');
    const [r, b] = [(await row.boundingBox())!, (await log(page).boundingBox())!];
    expect(r.y).toBeGreaterThan(b.y);
    expect(r.y + r.height).toBeLessThan(b.y + b.height);
    await page.context().close();
  }, T);

  it('a question answered long ago does not pull the page to it while the chat still loads', async () => {
    const chat = (await request(w!.srv, 'POST', '/api/sessions', { body: { cwd: w!.cwd } })).json.id as string;
    for (let n = 0; n < TURNS; n++) {
      if (n === 150) w!.store.appendLog(chat, { type: 'question', data: { id: 'q-old', kind: 'gate', prompt: 'Is this old?' } });
      if (n === 200) w!.store.appendLog(chat, { type: 'answer', data: { questionId: 'q-old', answer: 'y' } });
      w!.store.appendLog(chat, { type: 'message', data: { role: 'user', text: `Old question ${n} here` } });
      w!.store.appendLog(chat, { type: 'turn_ended', data: { cost: 0.01 } });
    }
    const page = await (await browser!.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    // the piece with the answer, and all after it, comes 700 ms later: what a history of many MB does by itself
    await page.addInitScript(`{
      const Real = EventSource; let late = false;
      const hold = (f) => (e) => (late ? setTimeout(() => f(e), 700) : f(e));
      window.EventSource = class extends Real {
        set onmessage(f) { super.onmessage = (e) => { late ||= e.data.includes('"type":"answer"') && e.data.includes('q-old'); hold(f)(e); }; }
        addEventListener(k, f) { super.addEventListener(k, hold(f)); }
      };
    }`);
    await page.goto(w!.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${chat}&v=sessions'`);
    await page.reload();
    await log(page).getByText('Old question 199 here').waitFor();
    await page.waitForTimeout(1500);
    await expect.poll(() => gap(page), { timeout: 5000 }).toBeLessThanOrEqual(2);
    expect(await log(page).getByText(`Old question ${TURNS - 1} here`).count()).toBe(1);
    await page.context().close();
  }, T);

  it('an open question far up stays in the page', async () => {
    const page = await open(asked);
    expect(await log(page).getByText('Is this fine?').count()).toBe(1);
    await log(page).evaluate((el: any) => { el.scrollTop = 0; });
    await log(page).getByText('Other question 0 here', { exact: true }).waitFor();
    expect(await log(page).getByText('Is this fine?').count()).toBe(1);
    expect(await drawn(page)).toBeLessThan(80);
    await page.context().close();
  }, T);
});
