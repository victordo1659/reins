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
import { choose as chooseOption, chosen, optionTexts, skipWelcome, toBoard, toChat, toPlaybook } from './browser-start.js';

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

    // 1b. the vendored fonts load, and reduced motion turns every animation off
    const fonts = await page.evaluate(`(async () => {
      await Promise.all([document.fonts.load('13px Geist'), document.fonts.load('12px "Geist Mono"')]);
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''));
    })()`);
    expect(fonts).toEqual(expect.arrayContaining(['Geist', 'Geist Mono']));
    const spinning = () => page.evaluate(`(() => {
      const el = document.createElement('div');
      el.style.animation = 'sx-spin 1s linear infinite'; // CSSOM, not a style attribute: the CSP allows it
      document.body.append(el);
      const n = document.getAnimations().filter((a) => a.animationName === 'sx-spin').length;
      el.remove();
      return n;
    })()`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await spinning()).toBe(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await spinning()).toBe(0);
    expect(await page.evaluate('document.getAnimations({ subtree: true }).length')).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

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
    // the first point on a 24 px grid where the pointer is over the bare surface: not a node, a wire, the toolbar or a menu
    const empty = async (last = false) => {
      // The first free spot (top-left), or with `last` the final one (bottom-right).
      const p = await page.evaluate(`(() => {
        const v = document.querySelector('[aria-label="Workspace"]');
        const r = v.getBoundingClientRect();
        let found = null;
        for (let y = r.top + 24; y < r.bottom - 24; y += 24) for (let x = r.left + 24; x < r.right - 24; x += 24) {
          const e = document.elementFromPoint(x, y);
          if (e === v || (e && e.classList.contains('sx-world'))) { found = { x, y }; if (!${last}) return found; }
        }
        return found;
      })()`) as { x: number; y: number } | null;
      expect(p, 'no empty surface in the workspace').not.toBeNull();
      return p!;
    };
    // The canvas may still be settling after a tab switch or a Fit: measure once a box holds still.
    const holds = (boxOf: () => Promise<unknown>) => expect.poll(async () => { const a = JSON.stringify(await boxOf()); await page.waitForTimeout(150); return a === JSON.stringify(await boxOf()); }, { timeout: W }).toBe(true);
    // Fit view puts every node in the viewport, so a click on one lands on it
    const fit = async () => { await page.getByRole('button', { name: 'Fit view' }).click(); await holds(() => start.boundingBox()); };
    // a selected node opens the side panel, which narrows the canvas: Fit again before the next click
    const pickNode = async (id: string) => { await fit(); await row(id).click(); };
    const showBlocks = async () => { await blocksTab.click(); await start.waitFor(); await fit(); };
    const openStart = async () => { await showBlocks(); await start.click(); };
    const zoomLabel = page.locator('.sx-zoom output');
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

    // 8c.2. `next` links written in Text to a new step ship show in the inspector's list, which has no add controls; Ctrl+S in Blocks saves
    await textTab.click();
    await editor.fill(`${clean.replace('## phase plan\n', '## phase plan\nnext: ship\n').replace('## phase build\n', '## phase build\nnext: ship\n').trimEnd()}\n\n## phase ship\n> Ship it.\n`);
    await showBlocks();
    await row('ship').waitFor();
    const panel = page.locator('aside[aria-label="Inspector"]');
    for (const id of ['plan', 'build']) {
      await pickNode(id);
      await panel.getByText('next → ship').waitFor();
      expect(await panel.getByLabel('Link kind').count()).toBe(0);
      expect(await panel.getByRole('button', { name: 'Add link' }).count()).toBe(0);
    }
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toContain('## phase plan\nnext: ship\n');
    expect(await editor.inputValue()).toContain('## phase build\nnext: ship\n');
    await blocksTab.click();
    // 8c.2a. both links are drawn as wires
    await page.locator('[data-link="plan/0"][data-lk="next"]').waitFor({ state: 'attached', timeout: W });
    await page.locator('[data-link="build/0"]').waitFor({ state: 'attached', timeout: W });
    await pickNode('plan');
    await page.keyboard.press('ControlOrMeta+S');
    await page.getByRole('status').getByText('Saved.').waitFor();

    // 8c.4. the zoom toolbar: Reset zoom is 100 %, Zoom in is 125 %; a reload restores the Blocks tab and the zoom
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(() => zoomLabel.innerText(), { timeout: W }).toBe('100%');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(() => zoomLabel.innerText(), { timeout: W }).toBe('125%');
    await page.reload();
    await rail.waitFor();
    await expect.poll(() => blocksTab.getAttribute('aria-selected'), { timeout: W }).toBe('true');
    await expect.poll(() => zoomLabel.innerText(), { timeout: W }).toBe('125%');
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(() => zoomLabel.innerText(), { timeout: W }).toBe('100%');
    // 8d.0. Blocks: the steps as nodes, with the finished run's state on them
    await showBlocks();
    expect(await blocksTab.getAttribute('aria-selected')).toBe('true');
    await page.locator('.ebar b', { hasText: 'smoke.reins.md' }).waitFor();
    await row('ship').waitFor();
    const order = () => page.locator('.blk[data-id]').evaluateAll((els) => els.map((e) => (e as unknown as { dataset: { id: string } }).dataset.id));
    expect(await order()).toEqual(['plan', 'build', 'ship']);
    await expect.poll(() => page.locator('.blk .sstate[aria-label^="done"]').count(), { timeout: W }).toBe(0);
    await page.getByRole('note').getByText('The file changed since this run started').waitFor();
    // Start is a node without a data-id, and its disc names the session model
    expect(await start.getAttribute('data-id')).toBeNull();
    await expect.poll(() => page.locator('.cv-disc').innerText(), { timeout: W }).toBe('Sonnet 5.5');
    await pickNode('plan');
    await panel.locator('h3', { hasText: 'plan' }).waitFor();
    // a click on Start selects it: the side column shows the Playbook panel with the Always box, and a click on the bare surface closes it
    await start.click();
    await page.getByRole('complementary', { name: 'Inspector' }).getByRole('textbox', { name: 'Rules' }).waitFor();
    const bare = await empty();
    await page.mouse.click(bare.x, bare.y);
    await page.getByRole('complementary', { name: 'Inspector' }).waitFor({ state: 'detached' });
    // Enter on a focused Start opens the same panel
    await start.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('complementary', { name: 'Inspector' }).getByRole('textbox', { name: 'Rules' }).waitFor();

    // 8d.3. an Always rule that YAML would misread is printed quoted, and reads back as typed
    const always = page.getByRole('textbox', { name: 'Rules' });
    // retried inside the poll: a preview reply landing between fill and blur resets the draft; setAlways gives the same result every time
    await expect.poll(async () => {
      await openStart();
      await always.fill('Never: touch prod');
      await always.blur();
      await textTab.click();
      return editor.inputValue();
    }, { timeout: W }).toContain('always:\n  - "Never: touch prod"\n');
    await openStart();
    await expect.poll(() => always.inputValue(), { timeout: W }).toBe('Never: touch prod');

    // 8d.3b. the budget form: USD lands in the front-matter, a wrong value is refused in words and commits nothing
    const budget = page.getByRole('region', { name: 'Budget', exact: true });
    const usd = budget.getByRole('textbox', { name: 'USD' });
    const u0 = await usd.inputValue();
    await expect.poll(async () => {
      await openStart();
      await usd.fill('2.5');
      await usd.blur();
      await textTab.click();
      return editor.inputValue();
    }, { timeout: W }).toContain('usd: 2.50 }');
    // the budget form is in the inspector (Start selected), so this part stays in Visual and reads the file in Code between steps
    await openStart();
    await expect.poll(() => budget.count(), { timeout: W }).toBe(1);
    await usd.fill('abc');
    await usd.blur();
    await expect.poll(() => budget.getByRole('alert').textContent(), { timeout: W }).toBe('USD must be an amount above 0, like 2.50. Leave it empty for no USD limit.');
    await textTab.click();
    expect(await editor.inputValue()).toContain('usd: 2.50 }');
    await openStart();
    const turns = budget.getByRole('spinbutton', { name: 'Turns' });
    await turns.fill('0');
    await turns.blur();
    await expect.poll(() => budget.getByRole('alert').textContent(), { timeout: W }).toBe('Turns must be a whole number, 1 or more.');
    await textTab.click();
    expect(await editor.inputValue()).toContain('usd: 2.50 }');
    // back to what later steps expect (retried: a preview landing between fill and blur resets the draft)
    await expect.poll(async () => {
      await openStart();
      await usd.fill(u0);
      await usd.blur();
      await textTab.click();
      return (await editor.inputValue()).includes('usd:');
    }, { timeout: W }).toBe(u0 !== '');
    await blocksTab.click();

    // 8d.3c. the model step (typed in Code: nothing adds a step from the canvas yet): the panel's Model select lists the session's catalog, a wrong Budget (USD) is refused in words
    // (the file is compared with itself from before the step: 8d.3 added an Always rule)
    await textTab.click();
    const beforeModel = await editor.inputValue();
    await editor.fill(`${beforeModel.trimEnd()}\n\n## model claude-opus-5-5\n`);
    await showBlocks();
    await row('model-1').waitFor();
    await pickNode('model-1');
    await panel.locator('h3', { hasText: 'model-1' }).waitFor();
    const pick = panel.getByRole('combobox', { name: 'Model', exact: true });
    // the blank Pick a model shows only for an empty model; this step already names one, so the list starts with the session's catalog
    expect((await optionTexts(pick))[0]).toBe('Opus 5.5 . $4.00 / M input');
    await expect.poll(() => chosen(pick), { timeout: W }).toBe('claude-opus-5-5');
    await chooseOption(pick, 'claude-haiku-5-5');
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toContain('## model claude-haiku-5-5');
    await showBlocks();
    await pickNode('model-1');
    const slice = panel.getByRole('textbox', { name: 'Budget (USD)' });
    await slice.fill('abc');
    await slice.blur();
    await expect.poll(() => panel.getByRole('alert').textContent(), { timeout: W }).toBe('USD must be an amount above 0, like 2.50. Leave it empty for no USD limit.');
    // the words are tied to the input that was refused
    expect(await slice.getAttribute('aria-invalid')).toBe('true');
    expect(await slice.getAttribute('aria-describedby')).toBe(await panel.getByRole('alert').getAttribute('id'));
    await textTab.click();
    expect(await editor.inputValue()).not.toContain('usd: abc');
    // retried inside the poll: a preview landing between fill and blur resets the draft
    await expect.poll(async () => {
      await showBlocks();
      await pickNode('model-1');
      await slice.fill('0.50');
      await slice.blur();
      await textTab.click();
      return editor.inputValue();
    }, { timeout: W }).toContain('usd: 0.50');
    await expect.poll(() => diags.textContent(), { timeout: W }).not.toContain("Set the playbook's USD budget first");
    // the words under Budget (USD) go away as soon as a good value is committed (no tab switch in between)
    await showBlocks();
    await pickNode('model-1');
    await expect.poll(async () => {
      await slice.fill('abc');
      await slice.blur();
      return panel.getByRole('alert').count();
    }, { timeout: W }).toBe(1);
    await expect.poll(async () => {
      await slice.fill('1.25');
      await slice.blur();
      return panel.getByRole('alert').count();
    }, { timeout: W }).toBe(0);
    // a model typed in Text that the catalog does not list stays the select's value
    await textTab.click();
    await editor.fill((await editor.inputValue()).replace('## model claude-haiku-5-5', '## model claude-unlisted-9'));
    await showBlocks();
    await pickNode('model-1');
    await expect.poll(() => chosen(pick), { timeout: W }).toBe('claude-unlisted-9');
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => row('model-1').count(), { timeout: W }).toBe(0);
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toBe(beforeModel);

    // 8d.3d. the subagent step (typed in Code): the Model select starts with the session's model, a model and a title land in the file (print keeps the `model:` line)
    const beforeSub = await editor.inputValue();
    await editor.fill(`${beforeSub.trimEnd()}\n\n## subagent\n> Look it up.\n`);
    await showBlocks();
    await row('subagent-1').waitFor();
    await pickNode('subagent-1');
    await panel.locator('h3', { hasText: 'subagent-1' }).waitFor();
    const subPick = panel.getByRole('combobox', { name: 'Model', exact: true });
    expect((await optionTexts(subPick))[0]).toBe('Sonnet 5.5 (this chat)');
    await chooseOption(subPick, 'claude-haiku-5-5');
    await expect.poll(() => chosen(subPick), { timeout: W }).toBe('claude-haiku-5-5'); // one edit at a time: a title typed before this one landed is refused
    const subTitle = panel.getByRole('textbox', { name: 'Title' });
    await subTitle.fill('research');
    await subTitle.blur();
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toContain('## subagent research');
    expect(await editor.inputValue()).toContain('model: claude-haiku-5-5');
    await showBlocks();
    await pickNode('subagent-1');
    // the node names its title
    await expect.poll(() => row('subagent-1').innerText(), { timeout: W }).toContain('research');
    // reasoning: the panel's Reasoning select starts on the session's level, and a level lands as a `reasoning:` line
    const levelPick = panel.getByRole('combobox', { name: 'Reasoning', exact: true });
    expect((await optionTexts(levelPick))[0]).toBe('Medium (this chat)');
    await chooseOption(levelPick, 'high');
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toContain('reasoning: high');
    await showBlocks();
    await pickNode('subagent-1');
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => row('subagent-1').count(), { timeout: W }).toBe(0);
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toBe(beforeSub);

    // 8d.6. a repeat step (typed in Code): the panel shows its condition (read only, with "Edit in Code"), a wrong Max changes nothing, a good one lands in the file
    await editor.fill(`${beforeSub.trimEnd()}\n\n## repeat\nuntil: attempts > 3\nmax: 3\n`);
    await showBlocks();
    await row('repeat-1').waitFor();
    await pickNode('repeat-1');
    await panel.locator('h3', { hasText: 'repeat-1' }).waitFor();
    await expect.poll(() => panel.locator('code').innerText(), { timeout: W }).toContain('attempts');
    await panel.getByRole('button', { name: 'Edit in Code' }).waitFor();
    const max = panel.getByRole('spinbutton', { name: 'Max' });
    await max.fill('0');
    await max.blur();
    // Max has no words of refusal in its view, so the proof is the file: 0 changes nothing
    await textTab.click();
    expect(await editor.inputValue()).toContain('until: attempts > 3\nmax: 3\n');
    await showBlocks();
    await pickNode('repeat-1');
    await expect.poll(async () => {
      await max.fill('5');
      await max.blur();
      await textTab.click();
      const v = await editor.inputValue();
      await showBlocks();
      await pickNode('repeat-1');
      return v;
    }, { timeout: W }).toContain('until: attempts > 3\nmax: 5\n');
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => row('repeat-1').count(), { timeout: W }).toBe(0);
    await textTab.click();
    await expect.poll(() => editor.inputValue(), { timeout: W }).toBe(beforeSub);

    // 8d.11. the dot grid is 22 px and follows the zoom
    await blocksTab.click();
    const gridSize = () => page.evaluate(`getComputedStyle(document.querySelector('.sx-view')).backgroundSize`);
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(gridSize, { timeout: W }).toBe('22px 22px');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(gridSize, { timeout: W }).not.toBe('22px 22px');
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(gridSize, { timeout: W }).toBe('22px 22px');

    // 8e.e. an `## end` typed in Text: the file still opens in Visual, it does not say "does not parse"
    await textTab.click();
    const beforeEnd = await editor.inputValue();
    await editor.fill(`${beforeEnd}\n## end\n`);
    await blocksTab.click();
    await page.getByRole('region', { name: 'Workspace' }).waitFor();
    await row('ship').waitFor({ timeout: W });
    expect(await page.getByText('This file does not parse').count()).toBe(0);
    await textTab.click();
    await editor.fill(beforeEnd);

    // 8e.0c. a plain drag on bare surface pans; the wheel zooms toward the cursor
    await showBlocks();   // Fit: Start is in view whatever the opening camera is
    const startBox = async () => (await start.boundingBox())!;
    await holds(startBox);
    const start0 = await startBox();
    const from = await empty(true);   // the last bare spot: the first one can sit under a node
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y - 30, { steps: 8 });
    await page.mouse.up();
    await holds(startBox);
    const start1 = await startBox();
    expect(Math.abs(start1.x - start0.x + 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(start1.y - start0.y + 30)).toBeLessThanOrEqual(2);
    // The pivot is the middle of the Start node: nothing in it takes a wheel
    const mid = { x: start1.x + start1.width / 2, y: start1.y + start1.height / 2 };
    await page.mouse.move(mid.x, mid.y);
    const zoom0 = parseInt(await zoomLabel.innerText(), 10);
    await page.mouse.wheel(0, -240);
    await expect.poll(async () => parseInt(await zoomLabel.innerText(), 10), { timeout: W }).toBeGreaterThan(zoom0);
    await holds(startBox);
    const start2 = await startBox();
    expect(Math.abs(start2.x + start2.width / 2 - mid.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(start2.y + start2.height / 2 - mid.y)).toBeLessThanOrEqual(3);
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(() => zoomLabel.innerText(), { timeout: W }).toBe('100%');

    // 8e.11. at 1000x700 after Fit the zoom toolbar covers no node, and the stacked inspector keeps a useful height
    await page.setViewportSize({ width: 1000, height: 700 });
    await blocksTab.click();
    await fit();
    await pickNode('build');
    await panel.waitFor();
    await fit();
    const geo = (await page.evaluate(`(() => {
      const r = (el) => el.getBoundingClientRect();
      const z = r(document.querySelector('.sx-zoom'));
      const hit = [...document.querySelectorAll('.blk')].filter((b) => { const q = r(b); return q.left < z.right && q.right > z.left && q.top < z.bottom && q.bottom > z.top; }).map((b) => b.dataset.id ?? 'start');
      return { hit, panel: r(document.querySelector('aside[aria-label="Inspector"]')).height };
    })()`)) as { hit: string[]; panel: number };
    expect(geo.hit).toEqual([]);
    expect(geo.panel).toBeGreaterThanOrEqual(180);
    await page.setViewportSize({ width: 1280, height: 720 });
    // 8d.z. save, so the buffer is clean before Chat (Playwright dismisses the leave confirm)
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
