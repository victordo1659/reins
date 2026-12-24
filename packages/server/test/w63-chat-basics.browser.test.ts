// What the owner met in daily use: a model that came out today is in every picker by its name, the folders of the chat list are closed at first,
// a chat needs no project folder, and a person's words look different from the agent's. `SHOTS=<folder>` keeps pictures.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { openSetting, optionTexts, pick, skipWelcome, toChat } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { cleanup, request, tmpDir } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 20_000;

describe.skipIf(skip)('daily use of the chat', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } await cleanup(); }, T);
  const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };

  it('new models by name, closed folders, a chat with no project, prompts that stand out', async () => {
    const browser = await chromium.launch();
    opened.push(() => browser.close());
    const userHome = tmpDir();
    const { srv, cwd, fake, close } = await browserLoop([{ text: 'Hello from the agent.' }], { claudeSub: 'key', server: { appDir: APP, userHome } });
    opened.push(close);
    // more than the picker's limit of 8, the new one last by name: it was cut off
    fake.list.data = [
      ...['claude-3-a', 'claude-3-b', 'claude-3-c', 'claude-3-d', 'claude-3-e', 'claude-3-f', 'claude-fable-5-2', 'claude-haiku-4-5-20251001'].map((id) => ({ id, created_at: '2025-10-01T00:00:00Z' })),
      { id: 'claude-opus-5-6', created_at: '2026-12-01T00:00:00Z' },
    ];
    const other = tmpDir();
    for (const dir of [cwd, cwd, other]) expect((await request(srv, 'POST', '/api/sessions', { body: { cwd: dir } })).status).toBe(200);

    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/mods', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json() as object), firstRun: false } });
    });
    await page.goto(srv.url);

    // the folders are closed: both names show, no chat but the open one's folder at most
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const heads = chats.locator('.group header button[aria-expanded]');
    await expect.poll(() => heads.count(), { timeout: W }).toBe(2);
    const closed = chats.locator('.group header button[aria-expanded="false"]');
    expect(await closed.count()).toBeGreaterThan(0);
    await shot(page, '1-sidebar-closed');
    const rows = await chats.locator('button.item').count();
    await closed.first().click();
    await expect.poll(() => chats.locator('button.item').count(), { timeout: W }).toBeGreaterThan(rows);
    await shot(page, '2-sidebar-open');

    // Roles: the provider's own list came after the page did, and the new model is there by its name
    await openSetting(page, 'Roles');
    await pick(page, 'Plan provider', 'claude-sub');
    const model = page.getByRole('combobox', { name: 'Plan model', exact: true });
    await expect.poll(() => optionTexts(model), { timeout: W }).toContain('Opus 5.6');
    const names = await optionTexts(model);
    expect(names).toEqual(expect.arrayContaining(['Fable 5.2', 'Haiku 4.5']));
    expect(names.filter((n) => n.startsWith('claude-'))).toEqual([]);
    await model.click();
    await shot(page, '3-roles');
    await page.keyboard.press('Escape');

    // a chat with no project works in the folder Reins makes
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.keyboard.press('Control+k');
    await page.keyboard.type('without a project');
    await page.getByText('New chat without a project').first().click();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    expect(fs.existsSync(path.join(userHome, 'Reins', 'Chats'))).toBe(true);
    await box.fill('hi there');
    await box.press('Enter');
    await page.getByText('Hello from the agent.').waitFor();
    const colour = (sel: string) => page.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor`);
    expect(await colour('.msg.user')).not.toBe(await colour('.msg:not(.user)'));
    await shot(page, '4-chat');
    expect(errors).toEqual([]);
  }, T);

  it('a running turn folds its finished steps, and a background job has a name one can read', async () => {
    const browser = await chromium.launch();
    opened.push(() => browser.close());
    const { srv, cwd, store, close } = await browserLoop([{ text: 'ok' }], { claudeSub: 'key', server: { appDir: APP } });
    opened.push(close);
    const id = ((await request(srv, 'POST', '/api/sessions', { body: { cwd } })).json as { id: string }).id;
    const eng = (data: unknown) => store.appendLog(id, { type: 'engine', data });
    const start = (cid: string, tool: string, input: object, plain: string) => eng({ type: 'tool_call', id: cid, tool, input, plain });
    store.appendLog(id, { type: 'message', data: { role: 'user', text: 'fix the tests' } });
    store.appendLog(id, { type: 'status', data: { status: 'running' } });
    for (let i = 0; i < 6; i++) {
      start(`c${i}`, i % 2 ? 'Edit' : 'PowerShell', i % 2 ? { file_path: 'a.ts' } : { command: `npm test ${i}` }, `step ${i}`);
      eng({ type: 'tool_result', id: `c${i}`, tool: i % 2 ? 'Edit' : 'PowerShell', output: 'ok' });
    }
    start('live', 'PowerShell', { command: 'npm run lint' }, 'Run the command npm run lint');
    for (const [bg, name] of [['b1', 'cmd /c "npx vitest run packages/server --reporter=dot"'], ['b2', "$env:A='1'; cd app; npm run typecheck"]]) store.appendLog(id, { type: 'bg_started', data: { bg, kind: 'shell', name, command: name, cwd } });

    const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
    page.setDefaultTimeout(W);
    await skipWelcome(page);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await toChat(page);
    const log = page.getByRole('region', { name: 'Run log' });
    const pack = log.locator('.sx-pack');
    await pack.waitFor();
    expect(await pack.locator(':scope > summary').innerText()).toMatch(/^Worked: 3 commands, 3 edits/);
    expect(await log.locator('.row.tool:visible').count(), 'only the call at work').toBe(1);
    const names = page.getByRole('region', { name: 'Running in this chat' }).locator('.strip-name');
    await expect.poll(() => names.count(), { timeout: W }).toBe(2);
    expect(await names.allInnerTexts()).toEqual([expect.stringMatching(/^npx vitest run/), 'npm run typecheck']);
    for (const n of await names.all()) expect((await n.boundingBox())!.width, 'room for the name').toBeGreaterThan(100);
    await shot(page, '5-running');
    await pack.locator(':scope > summary').click();
    await expect.poll(() => log.locator('.row.tool:visible').count(), { timeout: W }).toBe(7);
  }, T);
});
