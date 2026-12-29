// W66: typed text in a form is not thrown away without a question, a rename is saved by a click away, the keyboard is not lost,
// and Settings names the real place of more providers. Needs the built app.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { openSetting, skipWelcome, toChat } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { cleanup, request, tmpDir } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 20_000;
const ASK = 'Discard unsaved changes?';

describe.skipIf(skip)('typed text and the keyboard', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } await cleanup(); }, T);

  it('asks before a form is thrown away, saves a rename on a click away, and keeps the focus', async () => {
    const f = fakeMemory();
    f.items.push({ id: 'n_1', kind: 'alpha', title: 'Alpha note', text: 'Alpha text', own: true });
    const browser = await chromium.launch();
    opened.push(() => browser.close());
    const { srv, cwd, close, engine } = await browserLoop([], { server: { appDir: APP, userHome: tmpDir(), memory: f.factory } });
    opened.push(close);
    const id = ((await request(srv, 'POST', '/api/sessions', { body: { cwd, engine } })).json as { id: string }).id;

    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const asked: string[] = [];
    let yes = false;
    page.on('dialog', (d) => { asked.push(d.message()); void (yes ? d.accept() : d.dismiss()); });
    await skipWelcome(page);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await toChat(page);

    const views = page.getByRole('navigation', { name: 'Views' });
    const view = (name: string) => views.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    const main = (name: string) => page.getByRole('main', { name });
    const focused = () => page.evaluate('document.activeElement?.textContent ?? document.activeElement?.tagName');

    // Schedule > New job: nothing typed, no question
    await view('Schedule');
    const schedule = main('Schedule');
    await schedule.getByRole('button', { name: 'New job' }).click();
    await schedule.getByRole('button', { name: 'Back', exact: true }).click();
    await schedule.getByRole('button', { name: 'New job' }).click();
    expect(asked).toEqual([]);
    const name = schedule.getByLabel('Name', { exact: true });
    await name.fill('nightly');
    // Quick chat asks before it makes the chat: a refusal leaves nothing behind
    const chats = async () => ((await request(srv, 'GET', '/api/state')).json as { sessions: unknown[] }).sessions.length;
    const quick = page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'Quick chat', exact: true });
    const before = await chats();
    await quick.click();
    await page.waitForTimeout(500);
    expect(asked).toEqual([ASK]);
    expect(await chats()).toBe(before);
    expect(await name.inputValue()).toBe('nightly');
    asked.length = 0;
    await view('Inbox');
    await schedule.getByRole('button', { name: 'Back', exact: true }).click();
    await schedule.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(asked).toEqual([ASK, ASK, ASK]);
    expect(await name.inputValue()).toBe('nightly');
    yes = true;
    await view('Schedule');   // the page's own side button: the list again
    await schedule.getByRole('button', { name: 'New job' }).waitFor();
    expect(asked).toHaveLength(4);

    // Mods > Add MCP server, and Import on top of it
    await view('Mods');
    const mods = main('Mods');
    await mods.getByRole('button', { name: 'Add MCP server' }).click();
    const first = mods.locator('input:not([type="radio"])').first();
    await first.fill('mine');
    yes = false;
    asked.length = 0;
    await view('Inbox');
    await mods.getByRole('button', { name: 'Import', exact: true }).click();
    await mods.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(asked).toEqual([ASK, ASK, ASK]);
    expect(await first.inputValue()).toBe('mine');
    yes = true;
    await mods.getByRole('button', { name: 'Import', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Import a mod file' });
    await panel.waitFor();
    expect(await mods.getByRole('button', { name: 'Add server' }).count()).toBe(0);
    asked.length = 0;
    await mods.getByRole('button', { name: 'Add MCP server' }).click();   // nothing was pasted: no question
    await mods.getByRole('button', { name: 'Add server' }).waitFor();
    expect(await panel.count()).toBe(0);
    expect(asked).toEqual([]);

    // Import: pasted text is asked about on leaving the page and on Cancel
    await mods.getByRole('button', { name: 'Import', exact: true }).click();   // nothing typed in the form: no question
    const pasteBox = panel.getByRole('textbox', { name: 'Mod file text' });
    await pasteBox.fill('{"pasted": true}');
    yes = false;
    asked.length = 0;
    await view('Inbox');
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(asked).toEqual([ASK, ASK]);
    expect(await pasteBox.inputValue()).toBe('{"pasted": true}');
    yes = true;
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => panel.count()).toBe(0);
    asked.length = 0;
    await view('Inbox');
    expect(asked).toEqual([]);

    // Memory > a note > Edit
    await view('Memory');
    const memory = main('Memory');
    await memory.getByRole('list', { name: 'Notes' }).getByRole('button', { name: /Alpha note/ }).first().click();
    await memory.getByRole('button', { name: 'Edit', exact: true }).click();
    const body = memory.locator('.memp-field textarea');   // by label, the exact text would hold the note's own words too
    await body.fill('changed');
    yes = false;
    asked.length = 0;
    await memory.getByRole('button', { name: 'Back', exact: true }).click();
    await memory.getByRole('button', { name: 'Cancel', exact: true }).click();
    await view('Inbox');
    expect(asked).toEqual([ASK, ASK, ASK]);
    expect(await body.inputValue()).toBe('changed');
    yes = true;
    await memory.getByRole('button', { name: 'Cancel', exact: true }).click();
    await memory.getByText('Alpha text', { exact: true }).waitFor();

    // Rename: Enter keeps the focus on the row, a click away saves, Escape drops
    await view('Schedule');
    const row = page.getByRole('navigation', { name: 'Chats' }).locator('button.item').first();
    await row.click();
    await toChat(page);
    const title = page.getByRole('textbox', { name: 'Chat title' });
    await row.dblclick();
    await title.fill('By enter');
    await title.press('Enter');
    await expect.poll(focused).toContain('By enter');
    await row.dblclick();
    await title.fill('By a click');
    await page.getByRole('textbox', { name: 'Message' }).click();
    await expect.poll(() => row.textContent()).toContain('By a click');
    await row.dblclick();
    await title.fill('Dropped');
    await title.press('Escape');
    await expect.poll(focused).toContain('By a click');

    // Settings: Usage has the focus on Back, and Providers leads to Mods
    await openSetting(page, 'Usage');
    await expect.poll(focused).toBe('Back');
    await openSetting(page, 'Providers');
    await main('Settings').getByRole('button', { name: 'Mods', exact: true }).click();
    await main('Mods').waitFor();

    // Quick chat over typed text, answered yes: one question, one new chat
    await view('Schedule');
    await schedule.getByRole('button', { name: 'New job' }).click();
    await name.fill('weekly');
    const had = await chats();
    asked.length = 0;
    yes = true;
    await quick.click();
    await expect.poll(chats).toBe(had + 1);
    await toChat(page);
    expect(asked).toEqual([ASK]);

    // Playbook text, then a click on the same chat in the list: asked, and a no keeps the text
    fs.mkdirSync(path.join(cwd, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.reins', 'workflows', 'notes.reins.md'), '---\nreins: 1\nname: notes\n---\n\n## phase plan\n> Write a plan.\n');
    const same = page.getByRole('navigation', { name: 'Chats' }).locator('button.item', { hasText: 'By a click' });
    await same.click();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^notes$/ }) }).click();
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.press('End');
    await editor.pressSequentially('Z');
    const text = await editor.inputValue();
    yes = false;
    asked.length = 0;
    await same.click();
    await page.waitForTimeout(300);
    expect(asked).toEqual([ASK]);
    expect(await editor.inputValue()).toBe(text);
    yes = true;
    await same.click();
    await editor.waitFor({ state: 'detached' });
    expect(errors).toEqual([]);
  }, T);
});
