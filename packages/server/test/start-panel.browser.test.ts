// W5 V1b (spec 13.3): the panel of an empty chat (templates, the check line, the memory folder question) in headless Chromium against a real server,
// the fake engine and, for the folder question, a fake memory backend that serves `creates`.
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
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1b/', import.meta.url)));
const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const T = 180_000;
const W = 15_000;
const CREATES = '.fake-notes';

describe.skipIf(skip)('start panel (W5 6.2)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
    await cleanup();
  }, T);
  let browser: Browser | undefined;

  /** A server (fake memory only when asked), a page that records console errors and 4xx answers, and `chat(cwd)` that opens a new chat in a folder. */
  async function world(o: { memory?: ReturnType<typeof fakeMemory> } = {}) {
    browser ??= await chromium.launch();
    if (opened.length === 0) opened.push(() => browser?.close());
    fs.mkdirSync(SHOTS, { recursive: true });
    const fake = fakeSetup([TURNS, TURNS, TURNS, TURNS, TURNS, TURNS]);
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      ...(o.memory ? { memory: o.memory.factory } : {}),
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    opened.push(async () => { await srv.close(); store.close(); fs.rmSync(fake.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const page: Page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const chat = async (cwd: string) => {
      const r = await request(srv, 'POST', '/api/sessions', { body: { cwd } });
      expect(r.status).toBe(200);
      if (page.url() === 'about:blank') await page.goto(srv.url);   // the token rides in the first address only; later visits change the hash and reload
      await page.getByRole('navigation', { name: 'Views' }).waitFor();
      await page.evaluate(`location.hash = 's=${r.json.id}&v=sessions'`);
      await page.reload();
      await page.getByRole('textbox', { name: 'Message' }).waitFor();
      return r.json.id as string;
    };
    return { fake, store, srv, page, errors, bad, chat };
  }
  /** A project folder that has a test script. */
  const project = (script = 'node -e 0') => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p', scripts: { test: script } }));
    return dir;
  };

  it('memory off: the front door and a fresh chat make no console error and no 4xx answer; templates show, Fix failing tests waits for a check', async () => {
    const w = await world();
    const { page } = w;
    await page.goto(w.srv.url);
    await page.getByRole('main', { name: 'Front door' }).waitFor();
    await w.chat(w.fake.dir);   // a folder with no test command
    const panel = page.locator('.startp');
    await panel.waitFor();
    await panel.getByText('What should the AI do?', { exact: false }).waitFor();
    for (const label of ['Fix failing tests', 'Add a feature', 'Explain this project']) await panel.getByRole('button', { name: label, exact: true }).waitFor();
    expect(await panel.getByRole('button', { name: 'Blank playbook' }).count()).toBe(0);   // Blank is for New playbook
    const fix = panel.getByRole('button', { name: 'Fix failing tests', exact: true });
    expect(await fix.isDisabled()).toBe(true);
    expect(await fix.getAttribute('title')).toBe('Set a check first: this template runs the tests.');
    expect(await panel.getByRole('button', { name: 'Add a feature', exact: true }).isDisabled()).toBe(false);
    await panel.getByText('No test command found.', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Set one' }).waitFor();
    expect(await panel.getByRole('button', { name: 'Keep notes here' }).count()).toBe(0);   // memory is off: no question
    await page.screenshot({ path: path.join(SHOTS, 'start-panel-01-no-check.png') });
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('picking a template and sending starts a run with that template; Set one saves a command and Fix failing tests then works', async () => {
    const w = await world();
    const { page } = w;
    const id = await w.chat(w.fake.dir);
    const panel = page.locator('.startp');
    await panel.waitFor();
    // Set one: type a command, Enter; the line and the template follow
    await panel.getByRole('button', { name: 'Set one' }).click();
    await panel.getByRole('textbox', { name: 'Test command' }).fill('node -e 0');
    await panel.getByRole('textbox', { name: 'Test command' }).press('Enter');
    await panel.getByText('Check after each job: node -e 0', { exact: true }).waitFor();
    const fix = panel.getByRole('button', { name: 'Fix failing tests', exact: true });
    await expect.poll(() => panel.getByRole('button', { name: 'Fix failing tests', exact: true }).isDisabled()).toBe(false);
    expect(await fix.isDisabled()).toBe(false);
    // pick Explain this project: a chip shows, the box is focused; Send goes to the template
    await panel.getByRole('button', { name: 'Explain this project', exact: true }).click();
    await page.locator('.chip.tag', { hasText: 'Template: Explain this project' }).waitFor();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('how is this built?');
    await page.screenshot({ path: path.join(SHOTS, 'start-panel-02-template-chosen.png') });
    await box.press('Enter');
    await page.locator('.msg.user', { hasText: 'how is this built?' }).waitFor();
    await page.locator('.startp').waitFor({ state: 'detached' });   // a message exists: the panel is gone
    // the user row names the template, and the run ended its turns (idle again)
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    const rows = w.store.readLog(id);
    const sent = rows.find((r) => r.type === 'message' && (r.data as { template?: string }).template);
    expect((sent?.data as { template?: string; text?: string }).template).toBe('Explain this project');
    expect((sent?.data as { text?: string }).text).toBe('how is this built?');
    expect(rows.some((r) => r.type === 'turn_ended')).toBe(true);
    await page.screenshot({ path: path.join(SHOTS, 'start-panel-03-after-send.png') });
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('a found check: Use it saves it, Change edits it, No check says so; the saved command is what the server holds', async () => {
    const w = await world();
    const { page } = w;
    const a = project();
    await w.chat(a);
    const panel = page.locator('.startp');
    await panel.getByText('Check after each job: npm test (package.json has a test script)', { exact: true }).waitFor();
    expect(await panel.getByRole('button', { name: 'Fix failing tests', exact: true }).isDisabled()).toBe(true);   // found is not saved
    await page.screenshot({ path: path.join(SHOTS, 'start-panel-04-found.png') });
    await panel.getByRole('button', { name: 'Use it' }).click();
    await panel.getByText('Check after each job: npm test', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Change' }).waitFor();
    expect(await panel.getByRole('button', { name: 'Use it' }).count()).toBe(0);
    const saved = await request(w.srv, 'GET', `/api/check?cwd=${encodeURIComponent(a)}`);
    expect(saved.json.saved.command).toBe('npm test');
    await expect.poll(() => panel.getByRole('button', { name: 'Fix failing tests', exact: true }).isDisabled()).toBe(false);
    // Change
    await panel.getByRole('button', { name: 'Change' }).click();
    const input = panel.getByRole('textbox', { name: 'Test command' });
    expect(await input.inputValue()).toBe('npm test');
    await input.fill('node -e 1');
    await input.press('Enter');
    await panel.getByText('Check after each job: node -e 1', { exact: true }).waitFor();
    expect((await request(w.srv, 'GET', `/api/check?cwd=${encodeURIComponent(a)}`)).json.saved.command).toBe('node -e 1');
    // No check, in another folder
    const b = project();
    await w.chat(b);
    await panel.getByRole('button', { name: 'No check' }).click();
    await panel.getByText('No check after each job.', { exact: true }).waitFor();
    expect(await panel.getByRole('button', { name: 'Fix failing tests', exact: true }).isDisabled()).toBe(true);
    const none = await request(w.srv, 'GET', `/api/check?cwd=${encodeURIComponent(b)}`);
    expect(none.json.saved?.command).toBeUndefined();
    expect(none.json.saved).toBeDefined();
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('the memory folder question shows when the backend would create a folder; Keep notes here answers it once and it goes', async () => {
    const mem = fakeMemory({ creates: CREATES, store: (cwd) => `store-of-${cwd}` });   // the answer is kept per store, so each folder has its own
    const w = await world({ memory: mem });
    await request(w.srv, 'PUT', '/api/memory/settings', { body: { key: 'memory.askFolder', value: true } });   // these two are the asking path
    const { page } = w;
    const dir = project();
    await w.chat(dir);
    const panel = page.locator('.startp');
    const line = `Memory keeps notes in a new folder ${CREATES}. Git ignores it.`;
    await panel.getByText(line, { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'No memory for this project' }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'start-panel-05-memory-question.png') });
    expect((await request(w.srv, 'GET', `/api/memory/folder?cwd=${encodeURIComponent(dir)}`)).json).toEqual({ creates: CREATES });
    await panel.getByRole('button', { name: 'Keep notes here' }).click();
    await panel.getByText(line, { exact: true }).waitFor({ state: 'detached' });
    expect((await request(w.srv, 'GET', `/api/memory/folder?cwd=${encodeURIComponent(dir)}`)).json).toEqual({ creates: CREATES, answer: 'yes' });
    // the other answer, in another folder
    const other = project();
    await w.chat(other);
    await panel.getByText(line, { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'No memory for this project' }).click();
    await panel.getByText(line, { exact: true }).waitFor({ state: 'detached' });
    expect((await request(w.srv, 'GET', `/api/memory/folder?cwd=${encodeURIComponent(other)}`)).json).toEqual({ creates: CREATES, answer: 'no' });
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('the Memory page with the folder question open asks for nothing the server refuses: no 4xx answer, no console error', async () => {
    const w = await world({ memory: fakeMemory({ creates: CREATES, store: (cwd) => `store-of-${cwd}` }) });
    await request(w.srv, 'PUT', '/api/memory/settings', { body: { key: 'memory.askFolder', value: true } });   // these two are the asking path
    const { page } = w;
    await w.chat(project());
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('button', { name: 'Keep notes here' }).waitFor();
    await page.waitForTimeout(800);   // the list and the preferences would be asked for by now
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
    // present: once answered, the page lists notes (an items request goes out and is answered)
    const items = page.waitForResponse((r) => r.url().includes('/api/memory/items?') && r.status() === 200);
    await page.getByRole('button', { name: 'Keep notes here' }).click();
    await items;
    expect(w.bad).toEqual([]);
  }, T);
});
