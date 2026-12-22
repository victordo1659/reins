// W4 D3b, changed by W6-U: the chat rows reach the editor on the Playbooks rail, in the built app in headless Chromium, against a real server
// with scripted engine turns and the fake memory backend. One server and one browser boot.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome, toChat } from './browser-start.js';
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

  it('saves a run into the editor, answers a suggested playbook row with Accept, and a sent message has no preference button', async () => {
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
    const made = await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-sub' });
    expect(made.status).toBe(200);
    const id = made.json.id as string;
    const sent = await call('POST', `/api/sessions/${id}/message`, { text: SAID, tags: [{ tag: 'repeat', arg: ARG }] });
    expect(sent.status).toBe(200);
    await expect.poll(() => store!.readLog(id).some((r) => r.type === 'receipt'), { timeout: W }).toBe(true);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const load = async () => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    };
    await load();

    // 1. the receipt of the ended run: [Save as playbook] opens the editor over the Playbooks rail, on the draft; Escape closes it
    const save = page.getByRole('button', { name: 'Save as playbook' });
    await save.waitFor();
    await save.click();
    const over = page.getByRole('dialog', { name: 'Suggested playbook' });
    await over.getByRole('heading', { name: 'Draft playbook' }).waitFor();
    expect(await page.getByRole('heading', { name: 'Memory', exact: true, level: 1 }).count()).toBe(0);
    const drafts = (await call('GET', `/api/drafts?cwd=${encodeURIComponent(folder)}`)).json.drafts as Draft[];
    expect(drafts.length).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await over.waitFor({ state: 'detached' });
    await toChat(page);   // Save as playbook took the pane to the Blocks tab

    // 2. spec 8: a message you sent has no button under it (the receipt's button, found above, proves the selector works)
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.fill('and now the totals');
    // the message is never drawn twice, not even for one frame: the "Sending" bubble goes in the draw that brings its row
    await page.evaluate(`window.most = 0; new MutationObserver(() => { window.most = Math.max(window.most, [...document.querySelectorAll('.msg.user')].filter((e) => e.textContent.includes('and now the totals')).length); }).observe(document.body, { childList: true, subtree: true })`);
    await field.press('Enter');
    await page.locator('.msg.user:not(.sending)', { hasText: 'and now the totals' }).waitFor();
    await page.locator('.msg.user.sending').waitFor({ state: 'detached' });
    expect(await page.evaluate('window.most')).toBe(1);
    expect(await page.getByRole('button', { name: 'Make this a preference' }).count()).toBe(0);
    expect(await page.locator('[data-grow="prefer"]').count()).toBe(0);

    // 3. a suggested playbook row: one line with Accept and No; Accept saves it and the line turns into Saved with Open
    const runId = (store.readLog(id).find((r) => r.type === 'receipt') as { runId?: string }).runId!;
    const mk = async (name: string) => {
      const r = await call('POST', '/api/drafts', { cwd: folder, sessionId: id, runId });
      expect(r.status).toBe(200);
      expect((await call('PUT', `/api/drafts/${r.json.draft.id}`, { cwd: folder, name })).status).toBe(200);
      store!.appendLog(id, { type: 'draft', data: { id: r.json.draft.id, what: 'workflow', title: name, by: 'auto' } });
      return r.json.draft.id as string;
    };
    const first = await mk('alpha-flow');
    const second = await mk('beta-flow');
    const old = 'd_0000000b';
    store.putDraft({ id: old, store: 'fake-store', cwd: folder, by: 'agent', state: 'open', title: 'Rate limit', createdAt: 1, sessionId: id, body: { what: 'note', title: 'Rate limit', text: 'The API allows 50 calls a second.', agent: 'a1' } });
    store.appendLog(id, { type: 'draft', data: { id: old, what: 'note', title: 'Rate limit', by: 'agent', agent: 'a1' } });
    await load();
    const line = (words: string) => page.locator('.row', { hasText: words });
    const alpha = line('Suggested playbook: alpha-flow.');
    await alpha.waitFor();
    expect(await alpha.innerText()).toMatch(/^Suggested playbook: alpha-flow\.\s+Accept\s+No$/);
    expect(await page.locator('[data-grow="draft"]').count()).toBe(0);   // no Review button any more
    // the old note row is plain text with no button
    const note = line('a1 proposed a note: Rate limit.');
    await note.waitFor();
    expect(await note.getByRole('button').count()).toBe(0);
    await alpha.getByRole('button', { name: 'Accept', exact: true }).click();
    const saved = line('Saved as playbook alpha-flow.');
    await saved.waitFor();
    expect(await saved.getByRole('button', { name: 'Open', exact: true }).count()).toBe(1);
    expect(fs.existsSync(path.join(folder, '.reins', 'workflows', 'alpha-flow.reins.md'))).toBe(true);
    await saved.getByRole('button', { name: 'Open', exact: true }).click();
    await page.locator('.ebar b', { hasText: 'alpha-flow.reins.md' }).waitFor();
    // the second row is answered the same way
    await toChat(page);
    const beta = line('Suggested playbook: beta-flow.');
    await beta.waitFor();
    await beta.getByRole('button', { name: 'Accept', exact: true }).click();
    await line('Saved as playbook beta-flow.').waitFor();
    expect(fs.existsSync(path.join(folder, '.reins', 'workflows', 'beta-flow.reins.md'))).toBe(true);
    expect(store.getDraft(first)?.state).toBe('approved');
    expect(store.getDraft(second)?.state).toBe('approved');
    expect(store.getDraft(old)?.state).toBe('open');   // a stored note draft is never touched
    expect(errors).toEqual([]);
  }, T);
});
