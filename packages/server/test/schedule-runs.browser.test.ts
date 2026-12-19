// W44 T4: the Schedule page: Approvals, Runs, Run now, Watch. Headless Chromium, a real server, a fake model.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { startMods } from '../src/engines.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('the Schedule page (W44 T4)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let mods: Awaited<ReturnType<typeof startMods>> | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    mods?.dispose();
    await cleanup();
  }, T);

  it('Run now, a deleted chat, Approvals saved, a refused save', async () => {
    const dir = tmpDir();
    const cwd = tmpDir();
    mods = await startMods({ dir, env: {} });
    store = openStore(':memory:');
    srv = await startServer({ store, dir, appDir: APP, mods, env: {}, probe: async () => PROBE, makeEngine: testEngine([{ text: 'checked' }, { text: 'again' }]).makeEngine, machine: idleMachine });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const post = async (url: string, body: unknown) => { const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: auth, body: JSON.stringify(body) }); expect(r.ok, await r.clone().text()).toBe(true); return await r.json() as { id: string }; };
    await post('/api/sessions', { cwd, engine: 'claude-sub' });
    await post('/api/cron', { name: 'Nightly check', schedule: 'every 24h', prompt: 'look around', cwd });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const views = (name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();
    await views('Schedule');
    const job = page.locator('.schp-job', { hasText: 'Nightly check' });
    await job.waitFor();

    // 1. Run now: "Started." and a link that opens the chat as a tab
    await job.getByRole('button', { name: 'Run now', exact: true }).click();
    await job.getByText('Started.').waitFor();
    await job.getByRole('button', { name: 'Open the chat', exact: true }).first().click();
    await page.getByRole('tablist', { name: 'Open chats' }).getByText(/Nightly check/).waitFor();

    // 2. the chat is deleted: its run says so
    const runs = (await (await fetch(new URL('/api/cron', srv.url), { headers: auth })).json() as { jobs: Array<{ runs: Array<{ sessionId?: string }> }> }).jobs[0]!.runs;
    const chat = runs[0]!.sessionId!;
    const gone = await fetch(new URL(`/api/sessions/${chat}`, srv.url), { method: 'DELETE', headers: auth });
    expect(gone.ok).toBe(true);
    await page.reload();
    await views('Schedule');
    await job.waitFor();
    await job.locator('summary', { hasText: 'Runs (1)' }).click();
    await job.getByText('chat deleted').waitFor();

    // 3. Approvals: Ask me, save, "Saved.", and a reload keeps it
    await job.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('combobox', { name: 'Approvals' }).click();
    await page.getByRole('option', { name: 'Ask me' }).click();
    await page.getByRole('button', { name: 'Save job', exact: true }).click();
    await page.getByText('Saved.', { exact: true }).waitFor();
    await page.reload();
    await views('Schedule');
    await job.getByText('asks', { exact: true }).waitFor();

    // 4. a refused save shows the server's words
    await job.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.schp-form').getByLabel('Schedule').fill('soon');
    await page.getByRole('button', { name: 'Save job', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /Not saved/ }).waitFor();

    // plain words
    const text = await page.locator('main.schp').innerText();
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('—');
    expect(errors).toEqual([]);
  }, T);
});
