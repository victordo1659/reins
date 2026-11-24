// W6 V1c and W6-U: screenshots of the job card, the memory row and the suggested playbooks for the orchestrator to look at. Off unless REINS_SHOTS=1 (and the app is built).
// Saves spike/tmp/w6-shots/<name>.png (1280x800) from the built app against a real server, the real loop over the fake Messages server and the fake memory backend.
// Every state is reached by clicks; the waits are selectors and expect.poll. (The shots of the deleted idle memory lane and of Settings > Preferences are gone: W14 T7.)
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { fakeLoop, type FakeLoop } from './fake-loop.js';
import { FAKE_PROVIDER, type LoopTurn } from './helpers.js';
import { idleMachine, PROBE, request, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w6-shots');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 600_000;
const W = 20_000;
const VIEW = { width: 1280, height: 800 };
const DAY = 86_400_000;
// 'make cart' (twice: the job and the plain chat) writes a file, 'tell me the plan' answers once; every other message is a plain reply
const MAKE_CART: LoopTurn = { on: 'make cart', tools: [{ name: 'Write', input: { file_path: 'cart.js', content: 'export const total = (a) => a * 0.9;\n' } }], text: 'done' };
const TURNS: LoopTurn[] = [MAKE_CART, MAKE_CART, { on: 'tell me the plan', text: 'Here is the plan.' }, ...Array.from({ length: 24 }, () => ({}))];
// a command in backticks, then `passes`: the check of a tagged run needs nothing on PATH
const TICK = String.fromCharCode(96);
const ARG = `${TICK}${JSON.stringify(process.execPath)} -e "process.exit(0)"${TICK} passes`;
const FLOW = (name: string) => `---\nreins: 1\nname: ${name}\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase look\n> Look at it.\n`;
const SHOTS = [
  '04-job-card-mark', '07-memory-row-details', '12-user-messages', '13-playbooks-rail-suggestion', '14-suggestion-row', '15-saved-by-always', '15b-rail-always',
  '17-memory-page-tidy-line', '18-editor-from-rail', '19-chat-suggestion', '20-rail-chat-per-day',
];

describe.skipIf(skip)('W6 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let loop: FakeLoop | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    await loop?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the automatic memory rows, the page, the suggested playbooks and the settings', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'node -e 0' } }));
    const flows = path.join(dir, '.reins', 'workflows');
    fs.mkdirSync(flows, { recursive: true });
    for (const n of ['fix-tests', 'release-notes']) fs.writeFileSync(path.join(flows, `${n}.reins.md`), FLOW(n));
    const f = fakeMemory();
    f.items.push(
      { id: 'n_1', kind: 'alpha', title: 'Uploads go through the signed-URL route', text: 'Large files go straight to storage; the API only issues the URL.', own: true, byReins: true, live: true },
      { id: 'n_2', kind: 'beta', title: 'The retry test needs the fake clock', text: 'upload-retry.test.ts reads the wall clock and fails one run in ten.', own: true, live: true },
      { id: 'n_3', kind: 'alpha', title: 'Error words are written for the user', text: 'Say what happened and what to do next, in one line.', own: true, live: true },
      { id: 'n_4', kind: 'beta', title: 'Totals are rounded at the end', text: 'Round once, after the discount.', own: true, live: true },
      { id: 'n_5', kind: 'alpha', title: 'Old export format', text: 'CSV with a semicolon.', own: true, live: true },
      { id: 'n_6', kind: 'alpha', title: 'Old upload limit', text: 'Five megabytes.', own: true, live: true },
    );
    store = openStore(':memory:');
    const home = tmpDir();
    loop = await fakeLoop({ dir: home, store, env: process.env, turns: TURNS });
    srv = await startServer({
      store, dir: home, appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      memory: f.factory, autoMemory: true, mods: loop.mods, makeEngine: loop.makeEngine,
    });
    const s = srv;
    const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(s, method, url, body === undefined ? {} : { body });
    const chat = async () => (await api('POST', '/api/sessions', { cwd: dir, engine: FAKE_PROVIDER, autoApprove: true })).json.id as string;
    const rowsOf = (id: string, type: string) => store!.readLog(id).filter((r) => r.type === type);
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const shoot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const box = page.getByRole('textbox', { name: 'Message' });
    const open = async (id: string) => {
      if (page.url() === 'about:blank') await page.goto(s.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}&v=sessions`)}`);
      await page.reload();
      await box.waitFor();
    };
    const send = async (text: string) => { await box.fill(text); await box.press('Enter'); };
    const idle = () => page.locator('.statusbar [data-status="idle"]').waitFor();
    // 04: a job that changes files: the card with its one muted mark
    const job = await chat();
    await open(job);
    await send('make cart');
    const card = page.getByRole('region', { name: 'Job card' });
    await card.waitFor();
    await card.locator('xpath=following-sibling::*[1]').getByText('Noted in memory', { exact: true }).waitFor();
    await idle();
    await card.scrollIntoViewIfNeeded();
    await shoot('04-job-card-mark');

    // 07: the memory row's details: the notes it recalled
    const plan = await chat();
    await open(plan);
    await send('tell me the plan');
    const mem = page.locator('.mem-row').first();
    await mem.waitFor();
    await idle();
    await mem.locator('details > summary').click();
    await mem.scrollIntoViewIfNeeded();
    await shoot('07-memory-row-details');

    // 19, 20 (W7, W19): a plain chat job that passed its check, in a folder of its own: Reins offers no playbook by itself (only the agent may), so no suggestion row and no draft
    const own = tmpDir();
    fs.writeFileSync(path.join(own, 'package.json'), JSON.stringify({ name: 'blog', scripts: { test: 'node -e 0' } }));
    const plain = (await api('POST', '/api/sessions', { cwd: own, engine: FAKE_PROVIDER, autoApprove: true })).json.id as string;
    expect((await api('PUT', '/api/check', { cwd: own, command: `"${process.execPath}" -e 0` })).status).toBe(200);
    await open(plain);
    await send('make cart');
    await idle();
    await new Promise((r) => setTimeout(r, 1000));
    expect(await page.locator('.row', { hasText: /^Suggested playbook: / }).count()).toBe(0);
    expect(rowsOf(plain, 'draft')).toEqual([]);

    // 12: a chat with a message and a tagged run that ends; its chip and no button under the user's text; the run ends with no suggestion either
    const run = await chat();
    await open(run);
    expect((await api('POST', `/api/sessions/${run}/message`, { text: 'export the report', tags: [{ tag: 'repeat', arg: ARG }] })).status).toBe(200);
    await idle();
    expect(rowsOf(run, 'draft')).toEqual([]);
    expect(await page.locator('.msg.user button').count()).toBe(0);
    await page.locator('.msg.user').first().scrollIntoViewIfNeeded();
    await shoot('12-user-messages');

    // 17: the Memory page as the notes view: no tabs, the page line, the notes, and the tidy line after a pass that hid two old notes
    store.touchUsage('fake-store', f.items.slice(0, 6).map((i) => ({ id: i.id, title: i.title })), Date.now() - 40 * DAY, 'seen');
    store.touchUsage('fake-store', f.items.slice(0, 4).map((i) => ({ id: i.id, title: i.title })), Date.now() - 1 * DAY, 'used');
    expect((await api('POST', '/api/memory/tidy', { cwd: dir })).status).toBe(200);
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    const line = page.locator('.memp-tidy');
    await line.getByText(/^Last tidy \d\d:\d\d: looked at 6 notes; hid 2 notes not used for 14 days\.$/).waitFor();
    await line.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    await page.getByRole('listbox', { name: 'Notes' }).getByRole('option').first().waitFor();
    expect(await page.getByRole('tablist').count()).toBe(0);
    await shoot('17-memory-page-tidy-line');

    expect(errors).toEqual([]);
    for (const name of SHOTS) expect(fs.existsSync(path.join(OUT, `${name}.png`))).toBe(true);
  }, T);
});
