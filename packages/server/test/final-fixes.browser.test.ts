// W53 F1: faults the final review found, each seen failing first. Build first. Headless, a temp home, the fake memory backend, a stubbed folder picker.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { openChat, openSetting, skipWelcome, toChat } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('what the W53 final review found', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let folder = '';
  let id = '';
  beforeAll(async () => {
    const fake = fakeMemory();
    fake.items.push({ id: 'n_1', kind: 'alpha', title: 'Alpha note', text: 'Alpha text', own: true });
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE, makeEngine: testEngine().makeEngine, memory: fake.factory, machine: idleMachine, pickFolder: async () => '',
    });
    folder = tmpDir();
    browser = await chromium.launch();
  }, T);
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  async function open(width = 1440, scheme: 'dark' | 'light' = 'dark', hash = '') {
    const context = await browser!.newContext({ viewport: { width, height: 800 } });
    await context.addInitScript(`localStorage.setItem('reins-theme', '${scheme}')`);
    const page: Page = await context.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const load = async () => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(hash)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Views' }).waitFor();
    };
    await load();
    return page;
  }
  const css = (page: Page, sel: string, prop: string) => page.locator(sel).first().evaluate((el: any, p: string) => el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue(p), prop);
  const run = () => ({ id: 'p1', title: 'Big run', createdAt: Date.now(), tasks: [], phase: 'running', ended: false, job: { owner: id, words: '', tasks: [], merged: [], notMerged: [] } });

  it('"No chats yet" is dark enough to read in the light theme', async () => {
    const page = await open(1440, 'light');
    await page.locator('.rail .hint').waitFor();
    const t2 = await page.evaluate(`(() => { const e = document.createElement('i'); e.style.color = 'var(--t2)'; document.body.append(e); return getComputedStyle(e).color; })()`);
    expect(await css(page, '.rail .hint', 'color')).toBe(t2);
    await page.context().close();
  }, T);

  it('a Settings section takes the focus on Back, and Memory is one card', async () => {
    const made = await request(srv!, 'POST', '/api/sessions', { body: { cwd: folder, engine: 'claude-sub' } });
    id = (made.json as { id: string }).id;
    const page = await open();
    await openSetting(page, 'Memory');
    const main = page.getByRole('main', { name: 'Settings' });
    await main.getByRole('checkbox', { name: 'Learn from my corrections' }).waitFor();
    await expect.poll(() => page.evaluate('document.activeElement?.closest(".pback") !== null')).toBe(true);
    expect(await main.locator('.card').count()).toBe(1);
    await page.context().close();
  }, T);

  it('an open Memory note is in the address: a reload keeps it and Back closes it', async () => {
    const page = await open();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('list', { name: 'Notes' }).getByRole('button', { name: 'Alpha note' }).click();
    const note = page.getByRole('region', { name: 'Alpha note' });
    await note.waitFor();
    expect(await page.evaluate('location.hash')).toContain('d=n_1');
    await page.reload();
    await note.waitFor();
    await page.goBack();
    await note.waitFor({ state: 'detached' });
    await page.getByRole('list', { name: 'Notes' }).waitFor();
    await page.context().close();
  }, T);

  it('a parallel chip shows its run; "Stop all?" does not stay armed', async () => {
    const page = await open(1440, 'dark', `s=${id}`);
    await page.route('**/api/parallel', (route) => route.fulfill({ json: { runs: [run()] } }));
    await page.reload();
    await toChat(page);
    const strip = page.getByRole('region', { name: 'Running in this chat' });
    await strip.getByRole('button', { name: 'Stop Big run' }).click();
    await strip.getByText('Stop all?', { exact: true }).waitFor();
    await strip.getByText('Stop all?', { exact: true }).waitFor({ state: 'detached', timeout: 8000 });
    await strip.locator('.strip-open').click();
    await page.getByRole('main', { name: 'Agents' }).locator('section.group.parallel', { hasText: 'Big run' }).waitFor();
    await page.context().close();
  }, T);

  it('in a narrow sidebar the folder box opens the panel every time it is asked for', async () => {
    const page = await open(700);
    await page.route('**/api/pick-folder', (route) => route.fulfill({ status: 501, json: { error: 'no picker' } }));
    const panel = page.getByRole('dialog', { name: 'Side panel' });
    const newChat = page.locator('.side.strip > button[aria-label="New chat"]');
    await newChat.click();
    await panel.getByRole('textbox', { name: /Absolute folder path/ }).fill(folder);
    await panel.getByRole('button', { name: 'Start', exact: true }).click();
    await panel.waitFor({ state: 'detached' });
    await newChat.click();
    await panel.getByRole('textbox', { name: /Absolute folder path/ }).waitFor();
    await page.context().close();
  }, T);

  it('a pane under 440 px has Run in More only', async () => {
    const books = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(books, { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('./fixtures/retired.reins.md', import.meta.url)), path.join(books, 'retired.reins.md'));
    const page = await open(1440, 'dark', `s=${id}`);
    await openChat(page, /./);
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname') }).first().click();
    await toChat(page);
    const button = page.locator('.titlebar > button.rlbtn', { has: page.locator('.rltx') });
    await button.waitFor();
    await page.setViewportSize({ width: 480, height: 800 });
    await expect.poll(() => button.isVisible()).toBe(false);
    expect(await page.locator('.titlebar > button.rlbtn', { hasText: 'Playbook' }).isVisible()).toBe(true);
    await page.context().close();
  }, T);
});
