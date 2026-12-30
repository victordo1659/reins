// The Phase 3c smoke test (plan 15e 3c.12): the built app in headless Chromium against a real server,
// with the real loop on the fake Messages server and a fake folder picker.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import type { Server } from '../src/server.js';
import { browserLoop } from './browser-loop.js';
import type { LoopTurn } from './helpers.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard, toChat, toPlaybook } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;

const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('Phase 3c smoke test (spec 3c.12)', () => {
  it('the build has no inline script body (the CSP depends on it)', () => {
    const html = fs.readFileSync(INDEX, 'utf8');
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s[1]).toBe('');
  });

  let browser: Browser | undefined;
  let srv: Server | undefined;
  let close: (() => Promise<void>) | undefined;
  const extra: Array<() => Promise<unknown>> = [];
  afterAll(async () => {
    await browser?.close();
    await close?.();
    for (const f of extra) await f();
    await cleanup();
  }, T);

  it('drives the whole app in a browser', async () => {
    // The loop asks before an edit only outside the project folder: the chat reads a file of its own folder, then edits one elsewhere (the question to deny).
    const elsewhere = path.join(tmpDir(), 'upload.mjs');
    fs.writeFileSync(elsewhere, 'one\n');
    const folderB = tmpDir();
    const folders = [folderB];   // the chooser answers folder A (the chat's own folder, once it is known) and then this one
    let choose: () => void = () => {};   // the first chooser stays open until the test chooses, like the computer's own window
    const chooser = [{ promise: new Promise<void>((resolve) => { choose = resolve; }) }];
    const read = { name: 'Read', input: { file_path: 'upload.mjs' } };
    const w = await browserLoop([
      { on: 'what does upload.mjs do?', text: 'ONE' },
      { on: 'change upload', tools: [read, { name: 'Edit', input: { file_path: elsewhere, old_string: 'one', new_string: 'two' } }], text: 'ONE' },
      { on: 'ship it', text: 'ONE' },
      { tools: [read, read, read], delayMs: 150, text: 'ONE' },   // the steer 'End your answer with PINEAPPLE.' lands in the middle of it, so no `on`
      { on: 'hello from b', text: 'ONE' },
      ...Array.from({ length: 6 }, (): LoopTurn => ({ text: 'ONE' })),   // last, untagged: the new playbook's phases
    ], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => { await chooser.shift()?.promise; return folders.shift() ?? null; } } }); // no catalog: a fresh home would show the first-run chooser instead of the app
    close = w.close;
    srv = w.srv;
    const folderA = w.cwd;
    fs.writeFileSync(path.join(folderA, 'upload.mjs'), 'one\n');
    folders.unshift(folderA);
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    const box = page.getByRole('textbox', { name: 'Message' });
    const nameA = path.basename(folderA);
    const nameB = path.basename(folderB);
    const rail = page.getByRole('navigation', { name: 'Chats' });
    const sendText = async (text: string) => { await box.fill(text); await box.press('Enter'); };
    const idle = () => page.locator('.statusbar [data-status="idle"]').waitFor();

    // 1. the token is gone from the address bar
    await page.goto(srv.url);
    await toBoard(page);   // no chat in the address: the front door, then the board once a chat exists
    await rail.waitFor();
    expect(page.url()).not.toContain('token');
    expect(page.url()).not.toContain(srv.token);

    // 1b. the vendored fonts load
    const fonts = await page.evaluate(`(async () => {
      await Promise.all([document.fonts.load('13px Geist'), document.fonts.load('12px "Geist Mono"')]);
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''));
    })()`);
    expect(fonts).toEqual(expect.arrayContaining(['Geist', 'Geist Mono']));
    // 2. Ctrl+O creates a session
    // while the computer's folder window is open the page says so, and the line goes when it settles
    const waiting = page.getByRole('status').filter({ hasText: 'A folder window opened on your computer. Choose your project folder there.' });
    expect(await waiting.count()).toBe(0);
    await page.keyboard.press('ControlOrMeta+O');
    await waiting.waitFor();
    choose();
    await rail.getByText(nameA).waitFor();
    await waiting.waitFor({ state: 'detached' });
    await rail.getByRole('button', { name: 'New chat', exact: true }).waitFor();
    await box.waitFor();
    const firstUrl = page.url();
    expect(firstUrl).toMatch(/#s=/);

    // 3. a plain message shows the agent's text
    await sendText('what does upload.mjs do?');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle();
    await page.getByRole('heading', { name: /^Reply 1 done/ }).waitFor();

    // 4. a tool question: Deny with a reason
    await sendText('change upload');
    const tool = page.getByRole('region', { name: 'tool question' });
    await tool.waitFor();
    await tool.getByRole('textbox').fill('no way');
    await tool.getByRole('button', { name: 'Deny' }).click();
    await idle();
    await page.getByRole('button', { name: /^Worked for / }).last().click();   // W53: the finished turn's work is behind one button
    await page.getByText('you said no: no way').waitFor();
    const edit = page.locator('details.tool', { has: page.locator('summary[title="Edit"]') });
    await edit.locator('summary').click();
    await edit.locator('pre.result').getByText('The user said no: no way', { exact: false }).waitFor();

    // 5. #gate from the tag picker, then Approve; the receipt appears
    await box.fill('#ga');
    await page.getByRole('listbox', { name: 'Commands and skills' }).getByRole('option', { name: /#gate/ }).waitFor();
    await box.press('Enter');
    await page.locator('.chip.tag', { hasText: '#gate' }).waitFor();
    await sendText('ship it');
    const gate = page.getByRole('region', { name: 'gate question' });
    await gate.waitFor();
    await gate.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('region', { name: /^Receipt for/ }).first().waitFor();
    await idle();

    // 6. a steer card typed while busy is delivered mid-turn
    const reads = page.locator('details.tool summary[title="Read"]');
    const readsBefore = await reads.count();
    await sendText('read three files');
    await expect.poll(() => reads.count(), { timeout: W }).toBeGreaterThan(readsBefore);
    await sendText('End your answer with PINEAPPLE.');
    await page.getByText('delivered during the reply').waitFor();
    await idle();

    // 7. a second session in another folder, with its own log
    await page.keyboard.press('ControlOrMeta+O');
    await rail.getByText(nameB).waitFor();
    await expect.poll(() => page.url(), { timeout: W }).not.toBe(firstUrl);
    const log = page.locator('.log');
    expect(await log.getByText('what does upload.mjs do?').count()).toBe(0);
    await sendText('hello from b');
    await log.getByText('hello from b').waitFor();
    await log.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await rail.locator(`section.group:has-text("${nameA}") button.item`).first().click();
    await log.getByText('what does upload.mjs do?').waitFor();
    expect(await log.getByText('hello from b').count()).toBe(0);

    // The Playbook is one tab with Visual and Code inside it; its list of playbooks is the sidebar's Playbooks view.
    const playbooks = () => page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    const pbView = (name: 'Visual' | 'Code') => ({
      click: async () => { await toPlaybook(page); await page.getByRole('tab', { name, exact: true }).click(); },
      getAttribute: (a: string) => page.getByRole('tab', { name, exact: true }).getAttribute(a),
    });
    const blocksTab = pbView('Visual');
    const textTab = pbView('Code');
    // 8. the Code view: new workflow, an error shows on its line, fixed, saved, Run, Trust, the run finishes
    const receipts = await page.getByRole('region', { name: /^Receipt for/ }).count();
    await playbooks();
    await textTab.click();
    await page.getByRole('button', { name: 'New playbook' }).click();   // the row turns into an input
    const pbName = page.getByRole('textbox', { name: 'Playbook name' });
    await pbName.fill('smoke');
    await pbName.press('Enter');
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.waitFor();
    const good = await editor.inputValue();
    expect(good).toContain('## phase build');
    const bad = good.replace('## phase build', '## bogus build');
    const badLine = bad.split('\n').findIndex((l) => l.startsWith('## bogus')) + 1;
    await editor.fill(bad);
    const diags = page.getByRole('list', { name: 'Diagnostics' });
    await diags.getByText(`line ${badLine}: Unknown step kind "bogus"`).first().waitFor();
    await editor.fill(good);
    await diags.getByText('No problems.').waitFor();
    await editor.fill(`${good}\n`);
    await editor.press('ControlOrMeta+S');
    await page.getByRole('status').getByText('Saved.').waitFor();
    await page.getByRole('button', { name: /^Run\b/ }).click(); // the title bar's "Run smoke"
    const trust = page.getByRole('region', { name: 'trust question' });
    await trust.waitFor();
    expect(await trust.locator('.qdetail').innerText()).toBe('npm test');
    await trust.getByRole('button', { name: 'Trust', exact: true }).click();
    await expect.poll(() => page.getByRole('region', { name: /^Receipt for/ }).count(), { timeout: W }).toBeGreaterThan(receipts);
    await idle();

    // 8b. Run switched to Chat; the Code view comes back with the file open and every step's line marked done, and a reload restores tab and file
    const states = page.locator('.gutter .ln[data-state]');
    await textTab.click();
    await page.locator('.ebar b', { hasText: 'smoke.reins.md' }).waitFor();
    await expect.poll(() => states.count(), { timeout: W }).toBe(2);
    for (let i = 0; i < await states.count(); i++) expect(await states.nth(i).getAttribute('data-state')).toBe('done');
    await page.reload();
    await rail.waitFor();
    await page.locator('.ebar b', { hasText: 'smoke.reins.md' }).waitFor();
    expect(await textTab.getAttribute('aria-selected')).toBe('true');

    // 8c.0. the Playbook view has one tab list, Visual and Code; unsaved text survives Code <-> Visual
    expect(await page.locator('[role="tab"]:not([aria-label="Open chats"] *)').allInnerTexts()).toEqual(['Visual', 'Code']);
    const row = (id: string) => page.locator(`.blk[data-id="${id}"]`);
    const start = page.locator('.cv-start');
    // the canvas may still be settling after a tab switch or a Fit: measure once the box holds still
    const fit = async () => {
      await page.getByRole('button', { name: 'Fit view' }).click();
      await expect.poll(async () => { const a = JSON.stringify(await start.boundingBox()); await page.waitForTimeout(150); return a === JSON.stringify(await start.boundingBox()); }, { timeout: W }).toBe(true);
    };
    const showBlocks = async () => { await blocksTab.click(); await start.waitFor(); await fit(); };
    const openStart = async () => { await showBlocks(); await start.click(); };
    await blocksTab.click();
    expect(await blocksTab.getAttribute('aria-selected')).toBe('true');
    await page.locator('.ebar b', { hasText: 'smoke.reins.md' }).waitFor();
    await textTab.click();
    const clean = await editor.inputValue();
    await editor.fill(`${clean}x`);
    await blocksTab.click();
    await textTab.click();
    expect(await editor.inputValue()).toMatch(/x$/);
    await editor.fill(clean);

    // 8d.0. Blocks: the steps as nodes, with the finished run's state on them
    await showBlocks();
    expect(await blocksTab.getAttribute('aria-selected')).toBe('true');
    await page.locator('.ebar b', { hasText: 'smoke.reins.md' }).waitFor();
    await row('build').waitFor();
    expect(await page.locator('.blk[data-id]').evaluateAll((els) => els.map((e) => (e as unknown as { dataset: { id: string } }).dataset.id))).toEqual(['plan', 'build']);
    // 8d.3. an Always rule that YAML would misread is printed quoted, and reads back as typed
    const always = page.getByRole('textbox', { name: 'Rules' });
    // Retried inside the poll: a blur while the preview is older than the text is refused ("Still applying the last change"), and the typed text is lost.
    // The fix (Inspector.tsx `Rules` drops the refusal) is in another pull request: the retry can go once that fix is in this branch.
    await expect.poll(async () => {
      await openStart();
      await always.fill('Never: touch prod');
      await always.blur();
      await textTab.click();
      return editor.inputValue();
    }, { timeout: W }).toContain('always:\n  - "Never: touch prod"\n');
    await openStart();
    await expect.poll(() => always.inputValue(), { timeout: W }).toBe('Never: touch prod');

    // save, so the buffer is clean before the reload below (Playwright dismisses the leave confirm)
    await textTab.click();
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+S');
    await page.getByRole('button', { name: 'Save', exact: true }).and(page.locator(':disabled')).waitFor();
    await toChat(page);

    // 9. a reload brings the same session and its history back
    const before = page.url();
    await page.reload();
    await rail.waitFor();
    expect(page.url()).toBe(before);
    await log.getByText('what does upload.mjs do?').waitFor();
    for (const fold of await log.getByRole('button', { name: /^Worked for / }).all()) await fold.click();
    await log.getByText('you said no: no way').waitFor();
    await log.getByText('delivered during the reply').waitFor();
    expect(page.url()).not.toContain('token');

    expect(errors).toEqual([]);
  }, T);

  it('no Claude login: the status bar shows the words and a Log in button, and a sent message gets the chat line with the button', async () => {
    const NO_LOGIN = 'Not logged in to Claude. Log in: Settings > Providers, or reins login.';   // `noKeyWords` for the shipped Claude provider (no-login.test.ts)
    const w = await browserLoop([{ text: 'must not be asked' }], { claudeSub: 'none', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    extra.push(w.close);
    const id = (await (await fetch(new URL('/api/sessions', w.srv.url), { method: 'POST', headers: { Authorization: `Bearer ${w.srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: w.cwd }) })).json() as { id: string }).id;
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
    // the status bar: the words and the button
    const bar = page.locator('.statusbar').getByRole('alert').filter({ hasText: NO_LOGIN });
    await bar.waitFor();
    await bar.getByRole('button', { name: 'Log in', exact: true }).waitFor();
    // a message: one line in the chat with the button, and nothing sent to the provider
    await box.fill('hello');
    await box.press('Enter');
    const line = page.locator('.row.bad', { hasText: NO_LOGIN });
    await line.waitFor();
    await line.getByRole('button', { name: 'Log in', exact: true }).waitFor();
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});
