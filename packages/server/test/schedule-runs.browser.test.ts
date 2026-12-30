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
    srv = await startServer({ store, dir, appDir: APP, mods, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, probe: async () => PROBE, makeEngine: testEngine([{ text: 'checked' }, { text: 'again' }]).makeEngine, machine: idleMachine });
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
    const main = page.getByRole('main', { name: 'Schedule' });
    const row = main.locator('.lrow', { hasText: 'Nightly check' });
    const open = main.getByRole('button', { name: 'Nightly check', exact: true });
    const button = (name: string) => main.getByRole('button', { name, exact: true });
    const title = (name: string) => main.getByRole('heading', { level: 1, name, exact: true });
    const focused = () => page.evaluate('document.activeElement?.textContent') as Promise<string>;
    await row.waitFor();

    // 1. Run now from the row: "Started." and a link that opens the chat as a tab
    await row.getByRole('button', { name: 'Run now', exact: true }).click();
    await row.getByText('Started.').waitFor();
    await row.getByRole('button', { name: 'Open the chat', exact: true }).click();
    await page.getByRole('tablist', { name: 'Open chats' }).getByText(/Nightly check/).waitFor();

    // 2. the chat is deleted: its run says so in the detail; Back returns the focus to the row
    const runs = (await (await fetch(new URL('/api/cron', srv.url), { headers: auth })).json() as { jobs: Array<{ runs: Array<{ sessionId?: string }> }> }).jobs[0]!.runs;
    const chat = runs[0]!.sessionId!;
    const gone = await fetch(new URL(`/api/sessions/${chat}`, srv.url), { method: 'DELETE', headers: auth });
    expect(gone.ok).toBe(true);
    await page.reload();
    await views('Schedule');
    await open.focus();
    await page.keyboard.press('Enter');
    await title('Nightly check').waitFor();
    await main.getByText('chat deleted').waitFor();
    await main.getByText('look around').waitFor();
    await button('Back').click();
    await row.waitFor();
    await expect.poll(focused).toBe('Nightly check');

    // 3. a reload stays on the detail; Run now from there
    await open.click();
    await title('Nightly check').waitFor();
    expect(page.url()).toMatch(/[#&]d=/);
    await page.reload();
    await title('Nightly check').waitFor();
    await button('Run now').click();
    await main.getByText('Started.').waitFor();
    await main.getByRole('region', { name: 'Run history' }).locator('.lrow').nth(1).waitFor();

    // 4. pause and resume by keyboard
    await button('Pause').focus();
    await page.keyboard.press('Enter');
    await button('Resume').focus();
    await page.keyboard.press('Enter');
    await button('Pause').waitFor();

    // 5. Approvals: Ask me, save, "Saved.", and a reload keeps it
    await button('Edit').click();
    await page.getByRole('combobox', { name: 'Approvals' }).click();
    await page.getByRole('option', { name: 'Ask me' }).click();
    await button('Save job').click();
    await main.getByText('Saved.', { exact: true }).waitFor();
    await page.reload();
    await main.getByRole('definition').filter({ hasText: 'Ask me' }).waitFor();
    await button('Back').click();
    await row.getByText('asks', { exact: true }).waitFor();

    // 6. a refused save shows the server's words
    await open.click();
    await button('Edit').click();
    await main.locator('.schp-form').getByLabel('Schedule').fill('soon');
    await button('Save job').click();
    await page.getByRole('alert').filter({ hasText: /Not saved/ }).waitFor();
    page.once('dialog', (d) => void d.accept());   // W66: it asks before it drops what was typed
    await button('Cancel').click();
    await title('Nightly check').waitFor();
    await button('Back').click();

    // 7. add a job by keyboard, then remove it from its detail (it asks first)
    await button('New job').focus();
    await page.keyboard.press('Enter');
    await title('New job').waitFor();
    await main.getByLabel('Name').fill('Second job');
    await main.getByLabel('Schedule').fill('every 2h');
    await main.getByLabel('Prompt').fill('sweep');
    await button('Add job').focus();
    await page.keyboard.press('Enter');
    await button('Second job').click();
    page.once('dialog', (d) => void d.accept());
    await button('Remove').focus();
    await page.keyboard.press('Enter');
    await row.waitFor();
    await button('Second job').waitFor({ state: 'detached' });

    // 8. a job that runs a script: made in the form, run with no chat, what it printed is on its page
    fs.writeFileSync(path.join(cwd, 'check.mjs'), `console.log('disk is fine')`);
    await button('New job').click();
    await main.getByLabel('Name').fill('Disk check');
    await main.getByLabel('Schedule').fill('every 2h');
    await page.getByRole('combobox', { name: 'What it runs' }).click();
    await page.getByRole('option', { name: 'A script, with no AI' }).click();
    await main.getByLabel('Prompt').waitFor({ state: 'detached' });
    await main.getByLabel('Script file').fill(path.join(cwd, 'nope.mjs'));
    await button('Add job').click();
    await page.getByRole('alert').filter({ hasText: 'the script file is not there' }).waitFor();
    await main.getByLabel('Script file').fill(path.join(cwd, 'check.mjs'));
    await main.getByLabel('Stop it after, in minutes').fill('5');
    if (process.env.REINS_SHOTS) await page.screenshot({ path: path.join(process.env.REINS_SHOTS, 'script-form.png') });
    await button('Add job').click();
    await button('Disk check').click();
    await main.getByRole('definition').filter({ hasText: '5 minutes' }).waitFor();
    await button('Run now').click();
    await main.getByRole('region', { name: 'Run history' }).getByText('disk is fine').waitFor({ timeout: 20_000 });
    if (process.env.REINS_SHOTS) await page.screenshot({ path: path.join(process.env.REINS_SHOTS, 'script-job.png') });

    // 9. the file changes: an edit of the name does not allow it; the Allow button does
    fs.writeFileSync(path.join(cwd, 'check.mjs'), `console.log('new words')`);
    await button('Edit').click();
    await main.getByText('Only this file is checked, not files it opens or starts.').waitFor();
    await main.getByLabel('Name').fill('Disk check 2');
    await button('Save job').click();
    await main.getByText('Saved.', { exact: true }).waitFor();
    await button('Allow').click();
    await button('Allow').waitFor({ state: 'detached' });
    await button('Run now').click();
    await main.getByRole('region', { name: 'Run history' }).getByText('new words').waitFor({ timeout: 20_000 });
    await button('Back').click();

    // W58: a broken jobs file says so on the page
    fs.writeFileSync(path.join(dir, 'cron', 'jobs.json'), '{ broken');
    await page.reload();
    await views('Schedule');
    await page.getByRole('alert').filter({ hasText: 'The jobs file could not be read' }).waitFor();
    await page.reload();
    await post('/api/cron', { name: 'Nightly check', schedule: 'every 24h', prompt: 'look around', cwd });
    await page.reload();
    await views('Schedule');

    // plain words
    await open.click();
    const text = await main.innerText();
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('—');
    expect(errors).toEqual([]);
  }, T);
});
