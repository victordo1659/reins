// Send while a file uploads, a voice message being written out, and a message on its way, each with a switch to another chat in between: nothing is lost, sent twice or sent to the other chat.
import { describe, it, expect, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { openChat, skipWelcome } from './browser-start.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const PNG = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpUjQAAAABJRU5ErkJggg==', 'base64') };

describe.skipIf(skip)('a chat switch while something is on its way', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { await browser?.close(); await close?.(); browser = close = undefined; }, T);
  afterAll(cleanup, T);

  async function open() {
    const w = await browserLoop([{ text: 'SEEN' }], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    const ids: string[] = [];
    for (const title of ['First chat', 'Second chat']) {
      const id = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string;
      await request(w.srv, 'POST', `/api/sessions/${id}/settings`, { body: { title } });
      ids.push(id);
    }
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.setDefaultTimeout(10_000);
    await skipWelcome(page);
    await page.addInitScript(`navigator.mediaDevices.getUserMedia = async () => { const a = new AudioContext(); const o = a.createOscillator(); const d = a.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };`);   // never the real microphone
    await page.goto(w.srv.url);
    await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const said = (n: number) => w.store.readLog(ids[n]!).filter((r) => r.type === 'message' && (r.data as { role?: string }).role === 'user').length;
    const to = async (name: string) => { await openChat(page, name); await page.locator('.rail .item[aria-current="true"]', { hasText: name }).waitFor(); await box.waitFor(); };
    return { page, box, said, to };
  }
  /** Holds every request to `url` until the returned function is called. */
  async function hold(page: Page, url: string, answer?: { status?: number; json: object }) {
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    await page.route(url, async (r) => { await gate; await (answer ? r.fulfill(answer) : r.continue()); });
    return release;
  }
  const uploading = (page: Page) => page.getByRole('img', { name: 'Uploading a.png' });
  const attached = (page: Page) => page.getByRole('button', { name: 'Remove a.png' });

  for (const late of [true, false]) {
    it(`Send while a file uploads, then a switch: the text and the file wait in their chat with a word (${late ? 'the upload ends after' : 'the upload ends before'} the person is back)`, async () => {
      const { page, box, said, to } = await open();
      const release = await hold(page, '**/api/media');
      await box.fill('look at this');
      await page.locator('.composer input[type="file"]').setInputFiles(PNG);
      await uploading(page).waitFor();
      await box.press('Enter');
      await to('Second chat');
      expect(await box.inputValue()).toBe('');
      if (!late) { const done = page.waitForResponse('**/api/media'); release(); await done; }
      await to('First chat');
      await page.getByRole('alert').filter({ hasText: 'Not sent yet' }).waitFor();
      expect(await box.inputValue()).toBe('look at this');
      if (late) { await uploading(page).waitFor(); release(); }
      await attached(page).waitFor();
      expect(await attached(page).count()).toBe(1);
      // a second look at the other chat does not lose it either
      await to('Second chat');
      expect(await attached(page).count()).toBe(0);
      await to('First chat');
      await attached(page).waitFor();
      expect([said(0), said(1)]).toEqual([0, 0]);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await page.locator('.msg.agent', { hasText: 'SEEN' }).waitFor();
      expect([said(0), said(1)]).toEqual([1, 0]);
      expect(await box.inputValue()).toBe('');
      await to('Second chat');
      await to('First chat');
      expect(await box.inputValue()).toBe('');
      expect(await attached(page).count()).toBe(0);
      expect(await page.getByRole('alert').filter({ hasText: 'Not sent yet' }).count()).toBe(0);
    }, T);
  }

  it('a failed upload takes the waiting Send back: the words do not go without their file', async () => {
    const { page, box, said } = await open();
    const release = await hold(page, '**/api/media', { status: 500, json: { error: 'disk full' } });
    await box.fill('look at this');
    await page.locator('.composer input[type="file"]').setInputFiles(PNG);
    await uploading(page).waitFor();
    await box.press('Enter');
    release();
    await page.getByRole('alert').filter({ hasText: 'disk full' }).waitFor();
    expect(await box.inputValue()).toBe('look at this');
    expect(said(0)).toBe(0);
  }, T);

  it('a voice message written out after a switch lands in its own chat', async () => {
    const { page, box, said, to } = await open();
    const release = await hold(page, '**/api/sessions/*/transcribe', { json: { text: 'said words' } });
    await box.fill('my own draft');
    await page.getByRole('button', { name: 'Record a voice message' }).click();
    await page.getByRole('button', { name: 'Stop recording' }).waitFor();
    await page.waitForTimeout(500);   // the recorder has something to hand over
    const asked = page.waitForRequest('**/api/sessions/*/transcribe');
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await asked;
    await to('Second chat');
    const done = page.waitForResponse('**/api/sessions/*/transcribe');
    release();
    await done;
    await page.waitForTimeout(200);
    expect(await box.inputValue()).toBe('');
    await to('First chat');
    expect(await box.inputValue()).toBe('my own draft said words');
    expect([said(0), said(1)]).toEqual([0, 0]);
  }, T);

  it('a message on its way during a switch does not come back in the box', async () => {
    const { page, box, said, to } = await open();
    const release = await hold(page, '**/api/sessions/*/message');
    await box.fill('only once');
    await box.press('Enter');
    await to('Second chat');
    const done = page.waitForResponse('**/api/sessions/*/message');
    release();
    await done;
    await page.waitForTimeout(200);
    await to('First chat');
    await page.locator('.msg.agent', { hasText: 'SEEN' }).waitFor();
    expect(await box.inputValue()).toBe('');
    expect(said(0)).toBe(1);
  }, T);
});
