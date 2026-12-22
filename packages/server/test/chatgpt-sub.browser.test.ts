// W21 T4: the shipped ChatGPT provider (its real manifest and models, only its addresses changed to the fake) in the built app: a chat streams text, runs a
// tool and shows the cost, and Stop ends a held reply at once. The real loop on the real Responses wire against the fake.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { until } from './helpers.js';
import { tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;

const T = 60_000;
const W = 15_000;
const SUB = 'chatgpt-sub';
const MODEL = 'gpt-6.1-sol'; // the default model has no list price yet, so its cost shows as not known; this one has one ($2 / $10 per million)

describe.skipIf(skip)('chatgpt-sub in the browser', () => {
  let browser: Browser | undefined;
  const closers: Array<() => Promise<void>> = [];
  afterAll(async () => {
    await browser?.close();
    for (const c of closers) await c();
    await cleanup();
  }, T);

  async function open(turns: Parameters<typeof browserLoop>[0]) {
    const w = await browserLoop(turns, { claudeSub: 'key', sub: SUB, server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    closers.push(w.close);
    const made = await fetch(new URL('/api/sessions', w.srv.url), { method: 'POST', headers: { Authorization: `Bearer ${w.srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: w.cwd, engine: SUB, model: MODEL }) });
    const id = ((await made.json()) as { id: string }).id;
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    return { w, page, box, errors };
  }
  const sent = (w: Awaited<ReturnType<typeof open>>['w']) => w.fake.requests.filter((r) => r.path.endsWith('/responses'));

  it('streams text, runs a tool, and shows the cost of the replies', async () => {
    const { w, page, box, errors } = await open([]);
    fs.writeFileSync(path.join(w.cwd, 'note.txt'), 'the answer is 42\n');
    w.fake.push(
      { toolCalls: [{ id: 'call_1', name: 'Read', args: JSON.stringify({ file_path: path.join(w.cwd, 'note.txt') }) }], usage: { input_tokens: 10_000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1_000, output_tokens_details: { reasoning_tokens: 0 } } },
      { text: 'It says 42.', usage: { input_tokens: 10_000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1_000, output_tokens_details: { reasoning_tokens: 0 } } },
    );
    await box.fill('What does note.txt say?');
    await box.press('Enter');
    await page.locator('.msg.agent', { hasText: 'It says 42.' }).waitFor();
    await page.getByRole('button', { name: /^Worked for / }).first().click();   // W53: a finished turn folds its work
    await page.locator('details.tool').first().waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    // two replies at $2 in and $10 out per million: 2 x (10,000 x 2 + 1,000 x 10) / 1e6 = $0.06
    await expect.poll(async () => Number((await page.getByLabel('Chat cost').innerText()).replace('$', '')), { timeout: W }).toBeCloseTo(0.06, 3);
    const calls = sent(w);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.model).toBe(MODEL);
    expect(JSON.stringify(calls[1]!.body.input)).toContain('the answer is 42');   // the tool result went back as the answer to its call
    expect(errors).toEqual([]);
  }, T);

  it('Stop ends a held reply at once and the next message is answered', async () => {
    const { w, page, box, errors } = await open([]);
    w.fake.push({ text: 'never shown', hangMs: 60_000 }, { text: 'Back again.' });
    await box.fill('first');
    await box.press('Enter');
    await until(() => sent(w).length === 1);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.locator('.statusbar [data-status="idle"]').waitFor({ timeout: 5_000 });
    await until(() => w.fake.aborted() === 1, 5_000);   // the wire closed the held request
    expect(await page.getByText('never shown').count()).toBe(0);
    await box.fill('second');
    await box.press('Enter');
    await page.locator('.msg.agent', { hasText: 'Back again.' }).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
