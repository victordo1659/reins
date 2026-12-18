// W42 T10: right-click menus and Delete on the playbook list, the Schedule jobs and the Agents board. Headless Chromium, a real server, no model call.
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
const WF = (name: string) => `---\nreins: 1\nname: ${name}\nbudget: { turns: 10, minutes: 10, usd: 1.00 }\nalways: []\n---\n\n## phase plan\n> Write a plan.\n\n## end\n`;

describe.skipIf(skip)('menus and Delete on the lists (W42 T10)', () => {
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

  it('playbook Delete, job Delete, a board row menu', async () => {
    const dir = tmpDir();
    const cwd = tmpDir();
    const wf = path.join(cwd, '.reins', 'workflows');
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(path.join(wf, 'keep-me.reins.md'), WF('keep-me'));
    fs.writeFileSync(path.join(wf, 'drop-me.reins.md'), WF('drop-me'));
    mods = await startMods({ dir, env: {} });
    store = openStore(':memory:');
    srv = await startServer({ store, dir, appDir: APP, mods, env: {}, probe: async () => PROBE, makeEngine: testEngine([]).makeEngine, machine: idleMachine });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const post = async (url: string, body: unknown) => { const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: auth, body: JSON.stringify(body) }); expect(r.ok, await r.clone().text()).toBe(true); return await r.json() as { id: string }; };
    const { id } = await post('/api/sessions', { cwd, engine: 'claude-sub' });
    await post(`/api/sessions/${id}/settings`, { title: 'Alpha chat' });
    await post('/api/cron', { name: 'Nightly check', schedule: 'every 2h', prompt: 'look around', cwd });
    await post('/api/cron', { name: 'Weekly sweep', schedule: 'every 24h', prompt: 'sweep', cwd });

    const base = tmpDir();
    fs.mkdirSync(path.join(base, 'repo'));
    const dirs = ['core', 'app'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
    await post('/api/parallel', { title: 'Migrate 4 packages', repo: path.join(base, 'repo'), tasks: dirs.map((dir, i) => ({ name: ['core', 'app'][i], dir })) });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    const views = (name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();
    const menu = page.getByRole('menu');

    // 1. a playbook: Open, Run, Delete…; Delete asks, names the file, and removes it
    await views('Playbooks');
    const item = (n: string) => page.locator('.wflist .item', { hasText: n });
    await item('drop-me').waitFor();
    await item('drop-me').click({ button: 'right' });
    for (const n of ['Open', 'Run', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByText('Delete the playbook "drop-me"? Its file drop-me.reins.md is removed from the folder. This cannot be undone.').waitFor();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await item('drop-me').waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(wf, 'drop-me.reins.md'))).toBe(false);
    expect(fs.existsSync(path.join(wf, 'keep-me.reins.md'))).toBe(true);
    expect(await item('keep-me').count()).toBe(1);

    // 2. a job: Run now, Pause, Edit, Delete…; Delete asks, then the job leaves Schedule
    await views('Schedule');
    const job = (n: string) => page.locator('.schp-job', { hasText: n });
    await job('Nightly check').waitFor();
    await job('Nightly check').click({ button: 'right' });
    for (const n of ['Run now', 'Pause', 'Edit', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await job('Nightly check').waitFor({ state: 'detached' });
    expect(await job('Weekly sweep').count()).toBe(1);
    expect(await job('Weekly sweep').getByRole('button', { name: 'Remove', exact: true }).count()).toBe(1);   // the button stays for a mouse

    // 3. the board: a row's menu has Open chat and Archive
    await views('Agents');
    const row = page.locator('.ag', { hasText: 'Alpha chat' });
    await row.waitFor();
    await row.click({ button: 'right' });
    for (const n of ['Open chat', 'Archive', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await page.keyboard.press('Escape');

    // 4. a parallel run in the side list: Forget run… asks, then the run leaves the list
    const run = page.getByRole('complementary', { name: 'Agents' }).getByRole('button', { name: /Migrate 4 packages/ });
    await run.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Forget run…', exact: true }).click();
    await menu.getByText('Forget the run "Migrate 4 packages"? Its chats stay.').waitFor();
    await menu.getByRole('menuitem', { name: 'Forget', exact: true }).click();
    await run.waitFor({ state: 'detached' });
    expect(errors).toEqual([]);
  }, T);
});
