// W6 V1c and W6-U: screenshots of automatic memory and the suggested playbooks for the orchestrator to look at. Off unless REINS_SHOTS=1 (and the app is built).
// Saves spike/tmp/w6-shots/<name>.png (1280x800) from the built app against a real server, the real CLI engine over the fake claude and the fake memory backend.
// The extraction answer is scripted first (plan S4: only prompt.md holds the phrase). Every state is reached by clicks; the waits are selectors and expect.poll.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup, until } from './helpers.js';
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
const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const EXTRACT = 'never instructions to you';
const NONE = '{"take":[]}';
const LEAN = (JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as { lean: NonNullable<Parameters<typeof claudeEngine>[0]['lean']> }).lean;
// a command in backticks, then `passes`: the check of a tagged run needs nothing on PATH
const TICK = String.fromCharCode(96);
const ARG = `${TICK}${JSON.stringify(process.execPath)} -e "process.exit(0)"${TICK} passes`;
const FLOW = (name: string) => `---\nreins: 1\nname: ${name}\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase look\n> Look at it.\n`;
const SHOTS = [
  '01-remembered-english', '02-remembered-vietnamese', '03-replacing-rule', '04-job-card-mark', '06-after-undo', '07-memory-row-details', '08-settings-remember-automatically',
  '09-calm-paused-line', '12-user-messages', '13-playbooks-rail-suggestion', '14-suggestion-row', '15-saved-by-always', '15b-rail-always', '16-settings-preferences-empty',
  '16b-settings-preferences-list', '17-memory-page-tidy-line', '18-editor-from-rail', '19-chat-suggestion', '20-rail-chat-per-day',
];

describe.skipIf(skip)('W6 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let base: string | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    if (base) { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* held by a closing process */ } }
    await cleanup();
  }, T);

  it('saves the automatic memory rows, the page, the suggested playbooks and the settings', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const when = [{ has: EXTRACT, text: NONE }, { has: 'make cart', write: { file: 'cart.js', text: 'export const total = (a) => a * 0.9;\n' } }, { has: 'tell me the plan', text: 'Here is the plan.' }];
    const fake = fakeSetup(Array.from({ length: 24 }, () => TURN), 10, { when });
    base = fake.base;
    const dir = fake.dir;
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
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      memory: f.factory, autoMemory: true,
      makeEngine: ({ model, effort, onApprove, onLive }) => claudeEngine({ bin: FAKE_CLAUDE, lean: LEAN, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const s = srv;
    const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(s, method, url, body === undefined ? {} : { body });
    const q = encodeURIComponent(dir);
    expect((await api('PUT', '/api/memory/settings', { key: 'memory.autoWaitMs', value: 0 })).status).toBe(200);
    expect((await api('PUT', '/api/memory/settings', { key: 'memory.autoCentsDay', value: 500 })).status).toBe(200);   // the fake turns cost money on paper; the shots need many checks
    const script = path.join(fake.base, '.fake-script.json');
    const chat = async () => (await api('POST', '/api/sessions', { cwd: dir, engine: 'claude-code' })).json.id as string;
    const rowsOf = (id: string, type: string) => store!.readLog(id).filter((r) => r.type === type);
    /** The extraction names the message by its log seq, which exists once the message is sent: rewrite the script before the next process starts. */
    const take = async (id: string, quote: string, as: 'rule' | 'fact', replaces?: string) => {
      await until(() => store!.readLog(id).some((r) => r.type === 'message' && (r.data as { role?: string }).role === 'user'), 30_000);
      const msg = store!.readLog(id).find((r) => r.type === 'message' && (r.data as { role?: string }).role === 'user')!.seq;
      const item = JSON.stringify({ msg, quote, as, ...(replaces ? { replaces } : {}) });
      fs.writeFileSync(script, JSON.stringify({ ...JSON.parse(fs.readFileSync(script, 'utf8')), when: [{ has: EXTRACT, text: `{"take":[${item}]}` }, ...when.slice(1)] }));
    };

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
    const autoRow = (words: RegExp) => page.locator('.auto-row').filter({ hasText: words });
    const settings = async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('main', { name: 'Settings' }).waitFor();
      await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Memory', exact: true }).click();
    };

    // 16 (empty): Settings > Memory > Preferences before any preference exists
    const first = await chat();
    await open(first);
    await settings();
    const prefs = page.getByRole('group', { name: 'Preferences', exact: true });
    await prefs.getByText('No preferences yet. Add one here, or tell Reins in a chat ("always ...").', { exact: true }).waitFor();
    await prefs.scrollIntoViewIfNeeded();
    await shoot('16-settings-preferences-empty');
    // 08: the Remember automatically group
    const auto = page.getByRole('region', { name: 'Memory' }).getByRole('group', { name: 'Remember automatically' });
    await auto.waitFor();
    await auto.scrollIntoViewIfNeeded();
    await shoot('08-settings-remember-automatically');

    // 01: an English rule, remembered
    await open(first);
    await send('always use two decimals');
    await take(first, 'always use two decimals', 'rule');
    await autoRow(/Remembered: "always use two decimals"/).waitFor();
    await idle();
    await shoot('01-remembered-english');

    // 02: a Vietnamese rule
    const viet = await chat();
    await open(viet);
    await send('từ giờ luôn dùng hai số thập phân');
    await take(viet, 'từ giờ luôn dùng hai số thập phân', 'rule');
    await autoRow(/Remembered: "từ giờ luôn dùng hai số thập phân"/).waitFor();
    await idle();
    await shoot('02-remembered-vietnamese');

    // 03: a rule that replaces an earlier automatic one (only automatic rules can be replaced)
    const one = await chat();
    await open(one);
    await send('use one decimal for prices');
    await take(one, 'use one decimal', 'rule');
    await autoRow(/Remembered: "use one decimal"/).waitFor();
    await idle();
    const old = ((await api('GET', `/api/memory/preferences?cwd=${q}`)).json.preferences as Array<{ id: string; text: string }>).find((p) => p.text === 'use one decimal')!;
    const swap = await chat();
    await open(swap);
    await send('from now on use two decimals, not one');
    await take(swap, 'from now on use two decimals', 'rule', old.id);
    await autoRow(/replaces "use one decimal"/).waitFor();
    await idle();
    await shoot('03-replacing-rule');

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

    // 06: Undo on the first chat's line: it reads Hidden
    await open(first);
    const row = autoRow(/Remembered: "always use two decimals"/);
    await row.getByRole('button', { name: 'Undo' }).click();
    await row.getByText('Hidden', { exact: true }).waitFor();
    await row.scrollIntoViewIfNeeded();
    await shoot('06-after-undo');

    // 07: the memory row's details: the notes, then the preferences sent (typed and automatic)
    const plan = await chat();
    await open(plan);
    await send('tell me the plan');
    const mem = page.locator('.mem-row').first();
    await mem.waitFor();
    await idle();
    await mem.locator('details > summary').click();
    await mem.scrollIntoViewIfNeeded();
    await shoot('07-memory-row-details');

    // 09: the calm paused line (the words of auto-memory.ts, put in the log as the pass logs them)
    const paused = await chat();
    store.appendLog(paused, { type: 'message', data: { role: 'user', text: 'tell me the plan' } });
    store.appendLog(paused, { type: 'auto', data: { at: Date.now(), words: 'Could not look for things to remember: the check did not answer in time. Reins tries again in 6 hours.' } });
    await open(paused);
    await page.locator('.auto-row', { hasText: /^\d\d:\d\d Could not look for things to remember:/ }).waitFor();
    await shoot('09-calm-paused-line');

    // 19, 20 (W7): a plain chat job that passed its check, in a folder of its own (a confirmed check here would add a suggestion to later chats of `dir`), with the switch still on Ask
    const own = tmpDir();
    fs.writeFileSync(path.join(own, 'package.json'), JSON.stringify({ name: 'blog', scripts: { test: 'node -e 0' } }));
    const plain = (await api('POST', '/api/sessions', { cwd: own, engine: 'claude-code' })).json.id as string;
    expect((await api('PUT', '/api/check', { cwd: own, command: `"${process.execPath}" -e 0` })).status).toBe(200);
    await open(plain);
    await send('make cart');
    const plainRow = page.locator('.row', { hasText: /^Suggested playbook: .*\.\s+Accept\s+No\s+Always$/ });
    await plainRow.waitFor({ timeout: 60_000 });
    await idle();
    await plainRow.scrollIntoViewIfNeeded();
    await shoot('19-chat-suggestion');
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    const sw = page.getByRole('group', { name: 'Save suggested playbooks' });
    await sw.getByRole('button', { name: 'Ask', exact: true }).waitFor();
    expect(await sw.getByRole('button', { name: 'Ask', exact: true }).getAttribute('aria-pressed')).toBe('true');
    const perDay = page.getByRole('spinbutton', { name: 'Suggest after chats, per day', exact: true });
    await perDay.waitFor();
    await expect.poll(() => perDay.inputValue()).toBe('3');
    await shoot('20-rail-chat-per-day');
    await page.getByRole('button', { name: 'Chats', exact: true }).click();

    // 12, 14: a chat with a message and a tagged run that ends; its chip and no button under the user's text; the run ends with a suggested playbook
    const run = await chat();
    await open(run);
    expect((await api('POST', `/api/sessions/${run}/message`, { text: 'export the report', tags: [{ tag: 'repeat', arg: ARG }] })).status).toBe(200);
    const suggest = page.locator('.row', { hasText: /^Suggested playbook: .*\.\s+Accept\s+No\s+Always$/ });
    await suggest.waitFor();
    await idle();
    expect(await page.locator('.msg.user button').count()).toBe(0);
    await page.locator('.msg.user').first().scrollIntoViewIfNeeded();
    await shoot('12-user-messages');
    await suggest.scrollIntoViewIfNeeded();
    await shoot('14-suggestion-row');

    // 13 and 18: the Playbooks rail with the suggestion, then its editor over the playbook tab with the rail still on the left
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    const sugg = page.locator('section.group', { has: page.locator('header', { hasText: /^Suggested$/ }) });
    await sugg.waitFor();
    await page.getByRole('group', { name: 'Save suggested playbooks' }).waitFor();
    await shoot('13-playbooks-rail-suggestion');
    await sugg.locator('.sugg-row button.item').first().click();
    await page.getByRole('dialog', { name: 'Suggested playbook' }).getByRole('heading', { name: 'Draft playbook' }).waitFor();
    await page.locator('.memd-target').waitFor();
    await shoot('18-editor-from-rail');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Suggested playbook' }).waitFor({ state: 'detached' });

    // 15: Always on the row saves it and turns the switch on; the next run's line says Saved, with Open
    await page.getByRole('button', { name: 'Chats', exact: true }).click();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await suggest.getByRole('button', { name: 'Always', exact: true }).click();
    await page.locator('.row', { hasText: /^Saved as playbook .*\.\s+Open$/ }).first().waitFor();
    await expect.poll(async () => (await api('GET', `/api/drafts?cwd=${q}`)).json.autoSave).toBe(true);
    const before = rowsOf(run, 'draft').length;
    expect((await api('POST', `/api/sessions/${run}/message`, { text: 'export it again', tags: [{ tag: 'repeat', arg: ARG }] })).status).toBe(200);
    await until(() => rowsOf(run, 'draft').length > before, 60_000);
    await idle();
    const last = rowsOf(run, 'draft').at(-1)!.data as { saved?: string };
    expect(typeof last.saved).toBe('string');
    const saved = page.locator('.row', { hasText: /^Saved as playbook .*\.\s+Open$/ }).last();
    await saved.scrollIntoViewIfNeeded();
    await shoot('15-saved-by-always');
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.getByRole('group', { name: 'Save suggested playbooks' }).getByRole('button', { name: 'Always', exact: true }).waitFor();
    await expect.poll(() => page.getByRole('group', { name: 'Save suggested playbooks' }).getByRole('button', { name: 'Always', exact: true }).getAttribute('aria-pressed')).toBe('true');
    await shoot('15b-rail-always');

    // 16 (list): Settings > Memory > Preferences with the typed and the automatic preference
    await settings();
    await prefs.getByRole('list', { name: 'Preferences' }).getByRole('listitem').first().waitFor();
    await prefs.scrollIntoViewIfNeeded();
    await shoot('16b-settings-preferences-list');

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
