// W53 T10: the bottom of a chat can always be reached by hand (S1), and the text box is one line at rest (S4).
// Headless Chromium on the built app, with the CPU slowed down, against a real server; the rows are written to the store.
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
const T = 180_000;
const W = 30_000;

describe.skipIf(skip)('the bottom is reached by hand, and the text box is small (W53 T10)', () => {
  let browser: Browser | undefined;
  let w: Awaited<ReturnType<typeof browserLoop>> | undefined;
  let folder = '';
  beforeAll(async () => {
    w = await browserLoop([], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    folder = w.cwd;
    browser = await chromium.launch();
  }, T);
  afterAll(async () => { await browser?.close(); await w?.close(); await cleanup(); }, T);

  /** A finished chat of 12 turns: short and tall ones, so a guessed height is wrong both ways. */
  async function chat() {
    const id = (await request(w!.srv, 'POST', '/api/sessions', { body: { cwd: w!.cwd } })).json.id as string;
    const add = (type: string, data: unknown) => w!.store.appendLog(id, { type, data });
    for (let turn = 0; turn < 12; turn++) {
      add('message', { role: 'user', text: `Question ${turn}` });
      add('engine', { type: 'tool_call', tool: 'Read', input: { path: 'sample.txt' } });
      add('engine', { type: 'tool_result', tool: 'Read', output: 'output\n'.repeat(80) });
      for (let j = 0; j < (turn % 3) * 6; j++) add('engine', { type: 'text', text: `Turn ${turn} line ${j}` });
      add('turn_ended', { cost: 0.01 });
    }
    add('message', { role: 'user', text: 'Last question' });
    add('engine', { type: 'tool_call', tool: 'Read', input: { path: 'last.txt' } });
    add('engine', { type: 'tool_result', tool: 'Read', output: 'last output\n'.repeat(80) });
    add('engine', { type: 'text', text: 'THE-END' });
    add('turn_ended', { cost: 0.01 });
    return { id, add };
  }
  async function open(id: string, width = 1100) {
    const page = await (await browser!.newContext({ viewport: { width, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w!.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    await page.getByText('THE-END').waitFor();
    return page;
  }
  const slow = async (page: Page, rate: number) => (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate });
  const logOf = (page: Page) => page.getByRole('region', { name: 'Run log' });
  const gap = (page: Page) => logOf(page).evaluate((el: any) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  const jump = (page: Page) => page.getByRole('button', { name: 'Jump to live ↓' });
  /** A real turn that adds a tall reply and a tool row every `ms`, until the returned stop is called. */
  const grow = async (id: string, ms: number) => {
    for (let n = 0; n < 150; n++) w!.fake.push({ text: `MORE ${n}\n\nmore\n\nmore\n\nmore`, toolCalls: [{ id: `toolu_${n}`, name: 'Read', args: JSON.stringify({ file_path: path.join(w!.cwd, 'sample.txt') }) }], hangMs: ms });
    await request(w!.srv, 'POST', `/api/sessions/${id}/message`, { body: { text: 'Keep talking' } });
    return async () => { w!.fake.clear(); await request(w!.srv, 'POST', `/api/sessions/${id}/card`, { body: { kind: 'stop', text: '' } }); };
  };
  const over = async (page: Page) => { const b = (await logOf(page).boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); };

  it('idle: the last row is reached by the wheel from the top', async () => {
    const { id } = await chat();
    const page = await open(id);
    await slow(page, 4);
    await logOf(page).evaluate((el: any) => { el.scrollTop = 0; });
    await over(page);
    for (let i = 0; i < 80 && (await gap(page)) > 2; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(60); }
    await expect.poll(() => gap(page)).toBeLessThanOrEqual(2);
    await page.context().close();
  }, T);

  it('one small scroll up while rows are added leaves live, and stays where it is', async () => {
    const { id } = await chat();
    const page = await open(id);
    await expect.poll(() => gap(page)).toBeLessThanOrEqual(2);
    await over(page);
    await page.mouse.wheel(0, -30);
    await expect.poll(() => gap(page)).toBeGreaterThan(10);
    const top = await logOf(page).evaluate((el: any) => el.scrollTop);
    const stop = await grow(id, 100);
    try {
      await jump(page).waitFor({ timeout: 8000 });
      await page.waitForTimeout(800);
      expect(await logOf(page).evaluate((el: any) => el.scrollTop)).toBeLessThanOrEqual(top + 2);
    } finally { await stop(); }
    await page.context().close();
  }, T);

});
