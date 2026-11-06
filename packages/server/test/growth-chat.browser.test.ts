// W4 D3b: the chat rows reach the Memory page and back, in the built app in headless Chromium, against a real server
// with scripted engine turns and the fake memory backend. One server and one browser boot.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Draft } from '../src/growth-types.js';
import { cleanup, idleMachine, PROBE, tmpDir } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;
// a command in backticks, then `passes`: the check needs nothing on PATH
const TICK = String.fromCharCode(96);
const ARG = `${TICK}${JSON.stringify(process.execPath)} -e "process.exit(0)"${TICK} passes`;
const SAID = 'export the report';

describe.skipIf(skip)('W4 D3b chat rows and navigation', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves a run, makes a preference, reviews a draft, and comes back to the button; memory off hides the button', async () => {
    const fake = fakeMemory({ packText: '' });
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE, makeEngine: testEngine().makeEngine, memory: fake.factory, machine: idleMachine,
    });
    const folder = tmpDir();
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: auth, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, json: await r.json() as any };
    };
    const made = await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-code' });
    expect(made.status).toBe(200);
    const id = made.json.id as string;
    const sent = await call('POST', `/api/sessions/${id}/message`, { text: SAID, tags: [{ tag: 'repeat', arg: ARG }] });
    expect(sent.status).toBe(200);
    await expect.poll(() => store!.readLog(id).some((r) => r.type === 'receipt'), { timeout: W }).toBe(true);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const focused = (l: Locator) => l.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'));
    const sessions = page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Sessions', exact: true });
    const prefer = page.getByRole('button', { name: 'Make this a preference' });
    const load = async () => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Sessions' }).waitFor();
    };
    await load();

    // 1. the receipt of the ended run: [Save as playbook] opens Memory, Drafts, on the draft
    const save = page.getByRole('button', { name: 'Save as playbook' });
    await save.waitFor();
    const mine = await save.getAttribute('data-seq');
    await save.click();
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    expect(await page.getByRole('tab', { name: /^Drafts/ }).getAttribute('aria-selected')).toBe('true');
    await page.getByRole('heading', { name: 'Draft playbook' }).waitFor();
    const drafts = (await call('GET', `/api/drafts?cwd=${encodeURIComponent(folder)}`)).json.drafts as Draft[];
    expect(drafts.length).toBeGreaterThan(0);
    // back: focus is on the button that opened it
    await sessions.click();
    await expect.poll(() => focused(page.locator(`button[data-grow="save"][data-seq="${mine}"]`))).toBe(true);

    // 2. [Make this a preference] opens Preferences with the box filled; Add; back to the row; the next reply says 1 preference
    await prefer.first().waitFor();
    const seq = await prefer.first().getAttribute('data-seq');
    await prefer.first().click();
    expect(await page.getByRole('tab', { name: /^Preferences/ }).getAttribute('aria-selected')).toBe('true');
    const box = page.getByRole('textbox', { name: 'Add a preference' });
    await expect.poll(() => box.inputValue()).toBe(SAID);
    const fromMessage = page.getByText('From your message. Change it if you like, then press Add.', { exact: true });
    await fromMessage.waitFor();
    expect(await page.getByRole('status').filter({ hasText: 'Added.' }).count()).toBe(0);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('list', { name: 'Preferences' }).getByText(SAID).waitFor();
    await page.getByRole('status').filter({ hasText: 'Added.' }).waitFor();
    expect(await fromMessage.count()).toBe(0);
    await sessions.click();
    await expect.poll(() => focused(page.locator(`button[data-grow="prefer"][data-seq="${seq}"]`))).toBe(true);
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.fill('and now the totals');
    await field.press('Enter');
    await page.locator('.mem-row').filter({ hasText: '1 preference' }).first().waitFor();

    // 3. a draft row: [Review] opens that draft; back: focus is on [Review]
    const note: Draft = { id: 'd_0000000b', store: 'fake-store', cwd: folder, by: 'agent', state: 'open', title: 'Rate limit', createdAt: 1, sessionId: id, body: { what: 'note', title: 'Rate limit', text: 'The API allows 50 calls a second.', agent: 'a1' } };
    store.putDraft(note);
    store.appendLog(id, { type: 'draft', data: { id: note.id, what: 'note', title: 'Rate limit', by: 'agent', agent: 'a1' } });
    await load();
    const review = page.locator('button[data-grow="draft"]');
    const mineRow = page.locator('.row', { hasText: 'a1 proposed a note: Rate limit.' }).getByRole('button', { name: 'Review' });
    await mineRow.waitFor();
    expect(await review.count()).toBeGreaterThan(1);
    const at = await mineRow.getAttribute('data-seq');
    await mineRow.click();
    await page.getByRole('heading', { name: 'Proposed note' }).waitFor();
    await expect.poll(() => page.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Rate limit');
    await sessions.click();
    await expect.poll(() => focused(page.locator(`button[data-grow="draft"][data-seq="${at}"]`))).toBe(true);

    // 4. memory off: the message button is gone (pair with step 2); on again: it is back
    expect((await call('PUT', '/api/memory/settings', { key: 'memory.on', value: false })).status).toBe(200);
    await page.getByRole('button', { name: 'Settings: Providers' }).click();
    await page.getByRole('main', { name: 'Providers' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await prefer.first().waitFor({ state: 'detached' });
    expect(await prefer.count()).toBe(0);
    expect((await call('PUT', '/api/memory/settings', { key: 'memory.on', value: true })).status).toBe(200);
    await page.getByRole('button', { name: 'Settings: Providers' }).click();
    await page.getByRole('main', { name: 'Providers' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await prefer.first().waitFor();
    expect(errors).toEqual([]);
  }, T);
});
