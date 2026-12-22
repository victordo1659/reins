// W3 G1: the memory line of a chat reply in the built app in headless Chromium, against a real server with the fake memory backend.
// One server and one browser boot: the line, the list behind it, and Useful reaching the backend and the session log.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { cleanup, idleMachine, PROBE, tmpDir } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const TITLE = 'Retry with backoff';

describe.skipIf(skip)('W3 G1 the memory line of a chat reply', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('shows one line, lists the note behind it, and sends Useful to the backend and the log', async () => {
    // No standing note: the line counts the one recalled note only.
    const fake = fakeMemory({ packText: '', items: [{ id: 'n_1', kind: 'alpha', title: TITLE, text: 'Retry a failed upload with backoff.', own: true }] });
    store = openStore(':memory:');
    store.putSetting('memory.turnTokens', 1000);   // off by default: the agent looks notes up itself
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE, makeEngine: testEngine().makeEngine, memory: fake.factory, machine: idleMachine, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' },   // logged in: no login alert (the engine is the test's)
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();

    // 1. one reply, exactly one memory line
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('how do we retry an upload?');
    await box.press('Enter');
    const line = page.locator('.mem-row');
    await line.first().waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    expect(await line.count()).toBe(1);
    expect(await line.textContent()).toMatch(/^Memory: 1 noteRecalled 1 note, \d+ tokens, \d+ ms/);

    // 2. open the line: the note is listed; Useful reaches the backend, the log and the chat
    await line.locator('summary').click();
    await line.getByRole('listitem').filter({ hasText: TITLE }).waitFor();
    await line.getByRole('button', { name: 'Useful', exact: true }).click();
    await page.getByText(`Marked useful: ${TITLE}`).waitFor();
    expect(fake.calls.filter((c) => c.fn === 'feedback').map((c) => [c.args[1], c.args[2]])).toEqual([['n_1', { useful: true }]]);
    const rows = store.readLog(id).filter((r) => r.type === 'memory' && (r.data as { op: string }).op === 'feedback');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toMatchObject({ op: 'feedback', useful: true, items: [{ id: 'n_1', title: TITLE }] });
    expect(errors).toEqual([]);

    // 3. a feedback the server refuses is said quietly beside the buttons, not dropped
    fake.throws.set('feedback', 'The memory said no.');
    await line.getByRole('button', { name: 'Not useful', exact: true }).click();
    await line.getByText('Could not save', { exact: true }).waitFor();
    expect(await page.getByRole('alert').count()).toBe(0);
    expect(store.readLog(id).filter((r) => r.type === 'memory' && (r.data as { op: string }).op === 'feedback')).toHaveLength(1);  }, T);
});
