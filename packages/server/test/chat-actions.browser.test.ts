// W42 T5: Copy, Retry, Resend, Edit and Esc to stop, in the built app against the fake provider. Each hold is a turn the fake delays (`hangMs`).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { browserLoop } from './browser-loop.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const HOLD = 60_000;

describe.skipIf(skip)('chat actions', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  async function open(turns: Parameters<typeof browserLoop>[0]) {
    await browser?.close();
    await close?.();
    let folder = '';
    const w = await browserLoop(turns, { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    folder = w.cwd;
    browser = await chromium.launch();
    const ctx = await browser.newContext();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await ctx.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    return { w, page, box };
  }
  const send = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter'); };
  const idle = (page: Page) => page.locator('.statusbar [data-status="idle"]').waitFor();

  it('Copy reply copies the reply and the button says Copied', async () => {
    const { page } = await open([{ text: 'THE REPLY' }]);
    await send(page, 'hello');
    const reply = page.locator('.msg.agent', { hasText: 'THE REPLY' });
    await reply.waitFor();
    await reply.hover();
    await reply.getByRole('button', { name: 'Copy reply' }).click();
    await reply.getByRole('button', { name: 'Copied' }).waitFor();
    expect(await page.evaluate(() => (navigator as unknown as { clipboard: { readText(): Promise<string> } }).clipboard.readText())).toBe('THE REPLY');
    await page.locator('.msg.user', { hasText: 'hello' }).getByRole('button', { name: 'Copy message' }).waitFor({ state: 'attached' });
    await idle(page);
  }, T);

  it('Retry after a failed turn, and Resend, post the message again and a reply follows', async () => {
    const { w, page } = await open([{ text: 'ONE' }, { text: 'TWO' }, { text: 'THREE' }]);
    await send(page, 'say it');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle(page);
    const id = w.store.listSessions()[0]!.id;
    w.store.appendLog(id, { type: 'turn_failed', data: { error: 'Not logged in to Claude.', login: 'claude-sub' } });   // only a login failure is drawn as its own row; the feed folds any other into the turn's line
    await page.reload();   // a seeded row reaches the page on a fresh read
    const failed = page.locator('.row.bad', { hasText: 'Not logged in to Claude.' });
    await failed.waitFor();
    await failed.getByRole('button', { name: 'Retry' }).click();
    await page.locator('.msg.agent', { hasText: 'TWO' }).waitFor();
    expect(await page.locator('.msg.user', { hasText: 'say it' }).count()).toBe(2);
    await idle(page);
    await page.locator('.msg.user', { hasText: 'say it' }).last().getByRole('button', { name: 'Resend' }).click();
    await page.locator('.msg.agent', { hasText: 'THREE' }).waitFor();
    expect(await page.locator('.msg.user', { hasText: 'say it' }).count()).toBe(3);
    await idle(page);
  }, T);

  it('Edit: Cancel changes nothing; a refusal keeps the text; Send folds the old messages away and brings the draft back', async () => {
    const { page, box } = await open([{ text: 'ONE' }, { text: 'TWO' }]);
    await send(page, 'first words');
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle(page);
    const edit = page.locator('.msg.user', { hasText: 'first words' }).getByRole('button', { name: 'Edit' });
    const bar = page.getByRole('group', { name: 'Editing an earlier message' });
    // Edit moves the caret to the end a frame later: a fill in that frame would add to the old words instead of replacing them
    const startEdit = async () => { await edit.click(); await page.evaluate('new Promise(requestAnimationFrame)'); };
    await box.fill('my own draft');
    await edit.click();
    await bar.waitFor();
    expect(await box.inputValue()).toBe('first words');
    // the edit goes on while the box is away on the Playbook tab
    await box.fill('half changed');
    const tab = (name: string) => page.locator('header.titlebar').getByRole('button', { name, exact: true }).click();
    await tab('Playbook');
    await box.waitFor({ state: 'detached' });
    await tab('Back to chat');
    await bar.waitFor();
    expect(await box.inputValue()).toBe('half changed');
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await bar.waitFor({ state: 'detached' });
    expect(await box.inputValue()).toBe('my own draft');
    expect(await page.locator('.msg.user').count()).toBe(1);

    await startEdit();
    await box.fill('/help');
    // the popup comes when the folder's commands are read: an Escape before that closes nothing, and Enter would pick from it
    const popup = page.getByRole('listbox', { name: 'Commands and skills' });
    await popup.waitFor();
    await box.press('Escape');   // closes the command popup
    await popup.waitFor({ state: 'detached' });
    await box.press('Enter');
    await page.getByRole('alert').filter({ hasText: 'A command cannot replace a message.' }).waitFor();
    expect(await box.inputValue()).toBe('/help');
    expect(await bar.count()).toBe(1);

    // a reload gives the person's own draft back, never the half edit
    await page.reload();
    await box.waitFor();
    expect(await box.inputValue()).toBe('my own draft');

    await startEdit();
    await box.fill('second words');
    await box.press('Enter');
    await page.locator('.msg.agent', { hasText: 'TWO' }).waitFor();
    await bar.waitFor({ state: 'detached' });
    expect(await box.inputValue()).toBe('my own draft');
    expect(await page.locator('.msg.user').allTextContents()).toEqual([expect.stringContaining('second words')]);
    const fold = page.getByRole('button', { name: 'Earlier version · 2 messages · Show' });
    await fold.click();
    const old = page.locator('.msg.user', { hasText: 'first words' });
    await old.waitFor();
    await page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    expect(await old.getByRole('button', { name: 'Edit' }).count()).toBe(0);
    expect(await old.getByRole('button', { name: 'Resend' }).count()).toBe(0);
    await idle(page);
    // a search hit in the earlier version opens its fold
    await page.getByRole('button', { name: 'Earlier version · 2 messages · Hide' }).click();
    await old.waitFor({ state: 'detached' });
    await page.keyboard.press('ControlOrMeta+K');
    const find = page.getByRole('dialog', { name: 'Command bar' });
    await find.getByRole('combobox', { name: 'Search' }).fill('first words');
    await find.getByRole('option').filter({ hasText: ' · you' }).click();
    await old.waitFor();
  }, T);

  it('Edit after a file changed: Put files back, then Send', async () => {
    const { w, page, box } = await open([{ tools: [{ name: 'Write', input: { file_path: 'made.txt', content: 'by the AI\n' } }], text: 'WROTE' }, { text: 'AGAIN' }]);
    await send(page, 'make a file');
    await page.locator('.msg.agent', { hasText: 'WROTE' }).waitFor();
    await page.getByRole('region', { name: 'Job card' }).waitFor();
    await idle(page);
    const made = path.join(w.cwd, 'made.txt');
    expect(fs.existsSync(made)).toBe(true);
    await page.locator('.msg.user', { hasText: 'make a file' }).getByRole('button', { name: 'Edit' }).click();
    const bar = page.getByRole('group', { name: 'Editing an earlier message' });
    await bar.getByText('1 file changed since then. It stays as it is.').waitFor();
    await bar.getByRole('button', { name: 'Put files back...' }).click();
    await page.getByRole('region', { name: 'Restore preview' }).getByRole('button', { name: 'Put files back' }).click();
    await bar.getByText('changed since then').waitFor({ state: 'detached' });
    expect(fs.existsSync(made)).toBe(false);
    await box.fill('do not make it');
    await box.press('Enter');
    await page.locator('.msg.agent', { hasText: 'AGAIN' }).waitFor();
    await idle(page);
  }, T);

  const PNG = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpUjQAAAABJRU5ErkJggg==', 'base64') };
  const attach = async (page: Page) => page.locator('.composer input[type="file"]').setInputFiles(PNG);
  /** Holds every request to `url` until the returned function is called. */
  async function hold(page: Page, url: string, answer?: object) {
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    await page.route(url, async (r) => { await gate; await (answer ? r.fulfill({ json: answer }) : r.continue()); });
    return release;
  }
  const REFUSED = 'Wait until the file, the recording or the message is done, then edit.';
  /** One finished turn, a draft in the box, and what an Edit of the first message needs. */
  async function editable(turns: Parameters<typeof browserLoop>[0]) {
    const o = await open(turns);
    await send(o.page, 'first words');
    await o.page.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await idle(o.page);
    const edit = o.page.locator('.msg.user', { hasText: 'first words' }).getByRole('button', { name: 'Edit' });
    const bar = o.page.getByRole('group', { name: 'Editing an earlier message' });
    const refused = async () => {
      await edit.click();
      await o.page.getByRole('alert').filter({ hasText: REFUSED }).waitFor();
      expect(await bar.count()).toBe(0);
    };
    return { ...o, edit, bar, refused };
  }

  it('Edit is refused while a file uploads, and the file stays with the draft', async () => {
    const { page, box, refused } = await editable([{ text: 'ONE' }]);
    await box.fill('my own draft');
    const release = await hold(page, '**/api/media');
    await attach(page);
    await page.getByRole('img', { name: 'Uploading a.png' }).waitFor();
    await refused();
    release();
    await page.getByRole('button', { name: 'Remove a.png' }).waitFor();
    expect(await box.inputValue()).toBe('my own draft');
  }, T);

  it('Edit is refused while a message is being sent', async () => {
    const { page, box, refused, bar } = await editable([{ text: 'ONE' }, { text: 'TWO' }]);
    const release = await hold(page, '**/api/sessions/*/message');
    await send(page, 'more words');
    await refused();
    release();
    await page.locator('.msg.agent', { hasText: 'TWO' }).waitFor();
    expect(await box.inputValue()).toBe('');
    expect(await bar.count()).toBe(0);
  }, T);

  it('Edit is refused while a recording runs or is written out', async () => {
    const { page, box, refused } = await editable([{ text: 'ONE' }]);
    await page.addInitScript(`navigator.mediaDevices.getUserMedia = async () => { const a = new AudioContext(); const o = a.createOscillator(); const d = a.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };`);
    await page.reload();
    const release = await hold(page, '**/api/sessions/*/transcribe', { text: 'said words' });
    await box.fill('my own draft ');
    await page.getByRole('button', { name: 'Record a voice message' }).click();
    await page.getByRole('button', { name: 'Stop recording' }).waitFor();
    await refused();
    await page.waitForTimeout(500);   // the recorder has something to hand over
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await page.locator('.cchip.mic:disabled').waitFor();
    await refused();
    release();
    await expect.poll(() => box.inputValue()).toBe('my own draft said words');
  }, T);

  it('Edit of an old message while editing gives the draft files back first', async () => {
    const { w, page, box, edit, bar } = await editable([{ text: 'ONE' }]);
    // a message from before W57: no mark, so Edit only puts its text in the box
    w.store.appendLog(w.store.listSessions()[0]!.id, { type: 'message', data: { role: 'user', text: 'old words' } });
    await page.reload();
    await box.fill('my own draft');
    await attach(page);
    await page.getByRole('button', { name: 'Remove a.png' }).waitFor();
    await edit.click();
    await bar.waitFor();
    await page.getByRole('button', { name: 'Remove a.png' }).waitFor({ state: 'detached' });
    await page.locator('.msg.user', { hasText: 'old words' }).getByRole('button', { name: 'Edit' }).click();
    await bar.waitFor({ state: 'detached' });
    expect(await box.inputValue()).toBe('old words');
    await page.getByRole('button', { name: 'Remove a.png' }).waitFor();
  }, T);

  it('leaving the chat while an edit is sent does not bring edit mode back', async () => {
    const { page, box, bar } = await editable([{ text: 'ONE' }, { text: 'TWO' }, { text: 'THREE' }]);
    const tab = (name: string) => page.locator('header.titlebar').getByRole('button', { name, exact: true }).click();
    await box.fill('my own draft');
    await attach(page);
    await page.getByRole('button', { name: 'Remove a.png' }).waitFor();
    // away when the send ends, and back again before it ends
    for (const [old, next, reply, early] of [['first words', 'second words', 'TWO', false], ['second words', 'third words', 'THREE', true]] as const) {
      await page.locator('.msg.user', { hasText: old }).getByRole('button', { name: 'Edit' }).click();
      await bar.waitFor();
      await box.fill(next);
      const release = await hold(page, '**/api/sessions/*/message');
      await box.press('Enter');
      await tab('Playbook');
      await box.waitFor({ state: 'detached' });
      if (early) await tab('Back to chat');
      const done = page.waitForResponse((r) => r.url().endsWith('/message'));
      release();
      await done;
      if (!early) await tab('Back to chat');
      await page.locator('.msg.agent', { hasText: reply }).waitFor();
      await bar.waitFor({ state: 'detached' });
      expect(await box.inputValue()).toBe('my own draft');
      await page.getByRole('button', { name: 'Remove a.png' }).waitFor();
      await idle(page);
      await page.unroute('**/api/sessions/*/message');
    }
  }, T);

  it('no Edit while the chat works', async () => {
    const { page } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    const mine = page.locator('.msg.user', { hasText: 'go' });
    await mine.getByRole('button', { name: 'Copy message' }).waitFor({ state: 'attached' });
    expect(await mine.getByRole('button', { name: 'Edit' }).count()).toBe(0);
  }, T);

  it('Esc in the box stops a busy turn', async () => {
    const { page, box } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    for (const b of await page.getByRole('button', { name: 'Stop', exact: true }).all()) expect(await b.getAttribute('title')).toBe('Stop (Esc)');
    expect(await page.getByRole('button', { name: 'Stop', exact: true }).count()).toBeGreaterThan(0);
    await box.focus();
    await page.keyboard.press('Escape');
    await idle(page);
  }, T);

  it('Esc closes the command bar and the turn goes on', async () => {
    const { page, box } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    await box.focus();
    await page.keyboard.press('ControlOrMeta+K');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await bar.waitFor();
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);

  it('Esc in the rename box closes it and the turn goes on', async () => {
    const { page } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    await page.getByRole('navigation', { name: 'Chats' }).locator('button.item').first().dblclick();
    const rename = page.getByRole('textbox', { name: 'Chat title' });
    await rename.waitFor();
    await page.keyboard.press('Escape');
    await rename.waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);

  it('Esc while typing in a box inside the log (an answer, a test command) leaves the turn going', async () => {
    const { page } = await open([{ text: 'LATE', hangMs: HOLD }]);
    await send(page, 'go');
    await page.locator('.statusbar [data-status="running"]').waitFor();
    // stands in for a question card's reason box: any text box drawn inside the log
    await page.evaluate(`{ const i = document.createElement('input'); i.setAttribute('aria-label', 'Answer'); document.querySelector('.sx-feed').append(i); }`);
    await page.getByRole('textbox', { name: 'Answer' }).focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    expect(await page.locator('.statusbar [data-status="running"]').count()).toBe(1);
  }, T);
});
