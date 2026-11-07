// W5 V1c (spec 13.3, 8.4, 8.5, 10): the model options carry price words, a new chat from the Chats list keeps the folder's last model and effort (the API alone
// does not), and money is shown with 4 decimals on the board. Headless Chromium, the built app, a real server and the fake engine.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup } from './helpers.js';
import { PROBE, tmpDir, request, cleanup, idleMachine } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1c/', import.meta.url)));
const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const T = 180_000;
const W = 15_000;
const HAIKU = 'claude-code:claude-haiku-5-5';

describe.skipIf(skip)('model words, the last model of a folder, money (W5 8.4, 8.5, 10)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let base = '';
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
    if (base) fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, T);

  it('options show price words; a new chat in the same folder keeps Haiku and Low; money shows 4 decimals on the board', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const fake = fakeSetup([TURNS, TURNS]);
    base = fake.base;
    const dir = fake.dir;
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const id = (await request(srv, 'POST', '/api/sessions', { body: { cwd: dir } })).json.id as string;
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const shot = (n: string) => page.screenshot({ path: path.join(SHOTS, `models-words-${n}.png`) });
    await page.goto(srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    const model = page.getByRole('combobox', { name: 'Model', exact: true });
    const effort = page.getByRole('combobox', { name: 'Reasoning', exact: true });
    const picked = page.locator('.chat-picked');

    // 1. price words on every option, rank words on the cheapest and the dearest; the line under the pickers says the chosen model's price and the effort's hint
    await model.waitFor();
    expect(await model.inputValue()).toBe('claude-code:claude-sonnet-5-5');
    expect(await model.locator('option').allInnerTexts()).toEqual(['Opus 5.5 . $4.00 / M input', 'Sonnet 5.5 . $2.00 / M input', 'Haiku 5.5 . $0.10 / M input . lowest price', 'Fable 5.1 . $10.00 / M input . highest price', 'Other model...']);
    expect(await picked.innerText()).toBe('$2.00 / M input . Reasoning: The usual balance');
    await shot('01-options');

    // 2. choose Haiku and Low (each answered by the server), the line follows
    const settled = (what: string) => page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/settings') && (r.request().postData() ?? '').includes(what));
    let done = settled('claude-haiku-5-5');
    await model.selectOption(HAIKU);
    expect((await done).status()).toBe(200);
    done = settled('low');
    await effort.selectOption('low');
    expect((await done).status()).toBe(200);
    await expect.poll(() => picked.innerText()).toBe('$0.10 / M input . Reasoning: Thinks less: faster and cheaper');
    expect(store.getSession(id)).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low' });
    await shot('02-haiku-low');

    // 3. one job so there is money to show; the board shows four decimals
    await box.fill('hello');
    await box.press('Enter');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();   // the status is idle before the send too: wait for the reply first
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
    const board = page.getByRole('main', { name: 'Agents' });
    await board.waitFor();
    await expect.poll(async () => (await board.locator('.agsum').innerText()).replace(/\s+/g, ' ')).toMatch(/\$0\.0641 Spent today$/);
    await shot('03-board-money');

    // 4. a new chat in the same folder, from the Chats list, keeps Haiku and Low; the page and the server agree
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Chats', exact: true }).click();
    const before = store.listSessions().length;
    await page.getByRole('button', { name: `New chat in ${path.basename(dir)}`, exact: true }).click();
    await expect.poll(() => store!.listSessions().length).toBe(before + 1);
    await model.waitFor();
    await expect.poll(() => model.inputValue()).toBe(HAIKU);
    expect(await effort.inputValue()).toBe('low');
    const fresh = store.listSessions().find((s) => s.id !== id)!;
    expect(fresh).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low', cwd: dir });
    await expect.poll(() => picked.innerText()).toBe('$0.10 / M input . Reasoning: Thinks less: faster and cheaper');
    await shot('04-new-chat-keeps-haiku');

    // 5. the same call without the flag (the API alone, a parallel task, a test) starts on the provider's defaults
    const plain = await request(srv, 'POST', '/api/sessions', { body: { cwd: dir } });
    expect(plain.status).toBe(200);
    expect(store.getSession(plain.json.id as string)).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium' });

    expect(errors).toEqual([]);
    expect(bad).toEqual([]);
  }, T);
});
