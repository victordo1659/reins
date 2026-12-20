// W47 T5: Settings > Rules in the built app, and what a rule looks like in a chat. Headless Chromium against a real server and the real loop
// with the fake provider. Nothing real runs: the shell command in the chat is stopped by the rule before it starts.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { choose, skipWelcome } from './browser-start.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const WORDS = 'Run only the affected tests, never the whole suite';
const NARROW = '\\bvitest run\\s*$';

describe.skipIf(skip)('Settings > Rules and rules in a chat (W47 T5)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  const call = async (w: LoopWorld, method: string, url: string, body?: unknown) => {
    const r = await fetch(new URL(url, w.srv.url), { method, headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  /** The built app, served by the page itself: `bootLoop` has no `appDir`, so only `/api` goes to the server. */
  async function open(w: LoopWorld, hash: string): Promise<Page> {
    browser ??= await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const origin = new URL(w.srv.url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    await page.goto(w.srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(hash)}`);
    await page.reload();
    return page;
  }
  const rulesPage = async (page: Page) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('main', { name: 'Settings' }).waitFor();
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Rules', exact: true }).click();
    const rules = page.getByRole('region', { name: 'Rules' });
    await rules.waitFor();
    return rules;
  };

  it('adds, tries, turns off and on, and deletes a rule; shows the bad pattern, the failed save and a broken file', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const page = await open(w, `s=${id}`);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    const rules = await rulesPage(page);
    expect(await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button').allInnerTexts()).toEqual(['Providers', 'Roles', 'Safety', 'Rules', 'Memory', 'Mods']);
    await rules.getByText(/^Rules are saved in .*rules\.json\. The agent cannot change them\.$/).waitFor();
    const saved = rules.getByRole('status').filter({ hasText: 'Saved.' });

    // add the example rule: a folder, a shell pattern, Block
    await rules.getByRole('button', { name: 'Add rule' }).click();
    await rules.getByRole('textbox', { name: 'Words' }).fill(WORDS);
    await choose(rules.getByRole('combobox', { name: 'Folder', exact: true }), w.cwd);
    await rules.getByRole('textbox', { name: 'Shell command pattern' }).fill('(');
    await rules.getByRole('button', { name: 'Save rule' }).click();
    // a bad pattern shows its words by the field and saves nothing
    await rules.getByText('The command pattern is not valid.').waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules).toEqual([]);
    await rules.getByRole('textbox', { name: 'Shell command pattern' }).fill(NARROW);
    await rules.getByRole('button', { name: 'Save rule' }).click();
    await saved.waitFor();
    const item = rules.getByRole('listitem').filter({ hasText: WORDS });
    await item.waitFor();
    await item.getByText(w.cwd).waitFor();
    await item.getByText('Block', { exact: true }).waitFor();
    await item.getByText('Shell command: ' + NARROW).waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules).toHaveLength(1);

    // a failed save shows the error
    await page.route('**/api/rules', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'The rule could not be saved.' } }) : route.fallback()));
    await rules.getByRole('button', { name: 'Add rule' }).click();
    await rules.getByRole('textbox', { name: 'Words' }).fill('Another rule');
    await rules.getByRole('button', { name: 'Save rule' }).click();
    await page.getByRole('alert').filter({ hasText: 'The rule could not be saved.' }).waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules).toHaveLength(1);
    await page.unroute('**/api/rules');
    await rules.getByRole('button', { name: 'Cancel' }).click();

    // Try it
    await rules.getByRole('textbox', { name: 'Try a command or a path' }).fill('vitest run');
    await rules.getByRole('button', { name: 'Try it' }).click();
    await rules.getByText(`Blocked by rule: ${WORDS}`).waitFor();
    await rules.getByRole('textbox', { name: 'Try a command or a path' }).fill('vitest run test/a.test.ts');
    await rules.getByRole('button', { name: 'Try it' }).click();
    await rules.getByText('No rule stops this.').waitFor();
    await rules.getByRole('textbox', { name: 'Try a command or a path' }).fill('src/a.ts');
    await rules.getByRole('checkbox', { name: 'A path' }).check();
    await rules.getByRole('button', { name: 'Try it' }).click();
    await rules.getByText('A path rule does not read paths inside a shell command.').waitFor();
    await rules.getByRole('checkbox', { name: 'A path' }).uncheck();

    // off, then on: "Saved." each time
    const sw = item.getByRole('checkbox', { name: `On: ${WORDS}` });
    expect(await sw.isChecked()).toBe(true);
    await sw.uncheck();
    await saved.waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules[0].on).toBe(false);
    await page.waitForTimeout(3200);
    await sw.check();
    await saved.waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules[0].on).toBe(true);

    // delete asks first, naming the rule; Cancel keeps it
    const asked: string[] = [];
    page.on('dialog', (d) => { asked.push(d.message()); void (asked.length === 1 ? d.dismiss() : d.accept()); });
    await item.getByRole('button', { name: `Delete ${WORDS}` }).click();
    await item.waitFor();
    expect((await call(w, 'GET', '/api/rules')).json.rules).toHaveLength(1);
    await item.getByRole('button', { name: `Delete ${WORDS}` }).click();
    await item.waitFor({ state: 'detached' });
    expect(asked).toEqual([`Delete the rule "${WORDS}"?`, `Delete the rule "${WORDS}"?`]);
    expect((await call(w, 'GET', '/api/rules')).json.rules).toEqual([]);

    // a broken rules.json: the page shows why
    fs.writeFileSync(path.join(w.dir, 'rules.json'), '{ not json');
    await page.reload();
    const again = await rulesPage(page);
    await again.getByText('rules.json: the file is not valid JSON.').waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);

  it('says so when the Rules mod is off', async () => {
    // The mod is built in and cannot be switched off by a file, so the route answers what an off mod answers.
    const w = await bootLoop();
    const id = await w.session();
    const page = await open(w, `s=${id}`);
    await page.route('**/api/rules', (route) => route.fulfill({ status: 404, json: { error: 'Not found.' } }));
    const rules = await rulesPage(page);
    await rules.getByText('The Rules mod is off, so no rule is checked. Turn it on in Mods.').waitFor();
    await page.context().close();
  }, T);

  it('a blocked call reads "Blocked by rule" in the chat; an Ask rule shows its card with auto-approve on', async () => {
    const shell = { name: shellToolName(process.platform), input: { command: 'vitest run' } };
    const w = await bootLoop([{ tools: [shell], text: 'one' }]);
    w.store.putSetting('autoApprove', true);
    expect((await call(w, 'POST', '/api/rules', { words: WORDS, do: 'block', check: { command: NARROW } })).status).toBe(200);
    const id = await w.session();
    await w.say(id, 'run the tests');
    await w.settled(id, 1, 30_000);
    const page = await open(w, `s=${id}`);
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await page.getByText(`Blocked by rule: ${WORDS}`, { exact: true }).waitFor();
    expect(await page.getByText(/^refused: Blocked/).count()).toBe(0);
    await page.context().close();

    const a = await bootLoop([{ tools: [shell], text: 'two' }]);
    a.store.putSetting('autoApprove', true);
    expect((await call(a, 'POST', '/api/rules', { words: 'Ask before tests', do: 'ask', check: { command: NARROW } })).status).toBe(200);
    const aid = await a.session();
    await a.say(aid, 'run the tests');
    const apage = await open(a, `s=${aid}`);
    await apage.getByRole('tab', { name: 'Chat', exact: true }).click();
    await apage.getByRole('region', { name: /^tool question/ }).getByText('Rule: Ask before tests').waitFor();
    await apage.context().close();
  }, T);
});
