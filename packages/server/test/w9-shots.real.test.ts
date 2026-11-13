// W9 V2: screenshots of the Settings page for the orchestrator to look at. Off unless REINS_SHOTS=1 (and the app is built).
// Saves <name>.png (900x700) to REINS_SHOTS_DIR, or spike/tmp/w9-shots, from the built app against a real server on a fresh home, with the bundled memory
// program (not the fake) over a real git folder. Every state is reached by clicks; the waits are selectors. One assertion: Memory with memory on fits 1.5 screens.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE } from './helpers.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { knowlWorld } from './knowl-env.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = process.env.REINS_SHOTS_DIR ?? path.join(ROOT, 'spike', 'tmp', 'w9-shots');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 300_000;
const W = 20_000;
const VIEW = { width: 900, height: 700 };
const SHOTS = ['01-providers', '02-providers-details', '03-safety', '04-safety-more', '05-memory', '06-memory-more', '07-addons', '08-addons-group', '09-900px'];

describe.skipIf(skip)('W9 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let world: ReturnType<typeof knowlWorld> | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    world?.cleanup();
    await cleanup();
  }, T);

  it('saves each section of Settings on a fresh home, and Memory with memory on fits 1.5 screens', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    world = knowlWorld();
    const repo = world.repo('shop');
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine, memory: 'mods', env: world.env,
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const made = await request(srv, 'POST', '/api/sessions', { body: { cwd: repo } });
    expect(made.status).toBe(200);
    const id = (made.json as { id: string }).id;

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shoot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}&v=sessions`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    const list = main.getByRole('navigation', { name: 'Settings sections' });
    const go = (name: string) => list.getByRole('button', { name, exact: true }).click();
    const openFold = (summary: string) => main.locator(summary).first().click();

    // 01, 02: Providers, then its Details
    await main.getByRole('list', { name: 'Providers' }).waitFor();
    await shoot('01-providers');
    await openFold('details.sdetails > summary');
    await main.locator('details.sdetails').getByText(/^Keys you type here are saved in /).waitFor();
    await shoot('02-providers-details');

    // 03, 04: Safety, then its More
    await go('Safety');
    await main.getByRole('region', { name: 'Safety' }).waitFor();
    await shoot('03-safety');
    await openFold('details.smore > summary');
    await main.getByRole('spinbutton').first().waitFor();
    await shoot('04-safety-more');

    // 05, 06: Memory with memory on and the bundled program; the size check is on the closed page
    await go('Memory');
    const mem = main.getByRole('region', { name: 'Memory' });
    await mem.waitFor();
    const on = mem.getByRole('checkbox', { name: 'Remember and recall for me' });
    await on.waitFor();
    if (!(await on.isChecked())) await on.check();
    await expect.poll(() => on.isChecked()).toBe(true);
    await mem.locator('.mset-backend').waitFor();
    const [scroll, client] = (await main.evaluate((e) => { const el = e as unknown as { scrollHeight: number; clientHeight: number; scrollTop: number }; return [el.scrollHeight, el.clientHeight]; })) as [number, number];
    console.log(`Memory with memory on: scrollHeight ${scroll}, clientHeight ${client}, ratio ${(scroll / client).toFixed(2)}; program: ${(await mem.locator('.mset-backend').innerText()).split('\n')[0]}`);
    expect(scroll).toBeLessThanOrEqual(1.5 * client);
    await shoot('05-memory');
    await openFold('details.smore > summary');
    await mem.getByRole('spinbutton').first().waitFor();
    await shoot('06-memory-more');
    // 09: the bottom of the Memory section at 900 px, the program block and the section list in one frame
    await main.evaluate((e) => { const el = e as unknown as { scrollHeight: number; clientHeight: number; scrollTop: number }; el.scrollTop = el.scrollHeight; });
    await shoot('09-900px');

    // 07, 08: Add-ons, every group closed, then Blocks with one card open
    await go('Add-ons');
    await main.locator('details.sgroup').first().waitFor();
    expect(await main.locator('details.sgroup[open]').count()).toBe(0);
    await shoot('07-addons');
    const blocks = main.locator('details.sgroup', { has: page.locator('summary', { hasText: /^Blocks \(/ }) });
    await blocks.locator('> summary').click();
    await blocks.locator('li.prow > details > summary').first().click();
    await blocks.scrollIntoViewIfNeeded();
    await shoot('08-addons-group');

    expect(errors).toEqual([]);
    for (const s of SHOTS) expect(fs.existsSync(path.join(OUT, `${s}.png`))).toBe(true);

    // sheet.png: the nine shots at half size on one page
    const tiles = SHOTS.map((s) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, `${s}.png`)).toString('base64')}" width="450" height="350">`).join('');
    const sheet = await (await browser.newContext({ viewport: { width: 1380, height: 1080 } })).newPage();
    await sheet.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(3,450px);gap:15px">${tiles}</body>`);
    await sheet.screenshot({ path: path.join(OUT, 'sheet.png') });
  }, T);
});
