// W3 D3: Settings > Memory in the built app against a real server with the fake memory backend: one boot, one session.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { choose, chosen, openSetting, skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('Settings > Memory (W3 D3)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('shows, saves, checks and recovers, all from the served view', async () => {
    const fake = fakeMemory({
      actions: [
        { id: 'check', label: 'Check' },
        { id: 'bundled', label: 'Use the bundled program' },
        { id: 'wipe', label: 'Wipe it', confirm: 'Really wipe it?' },
      ],
    });
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE, makeEngine: testEngine().makeEngine, memory: fake.factory, machine: idleMachine,
    });
    const folder = tmpDir();
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;
    const view = async () => (await fetch(new URL('/api/memory', srv!.url), { headers: auth })).json() as Promise<any>;
    const putSetting = (key: string, value: unknown) => fetch(new URL('/api/memory/settings', srv!.url), { method: 'PUT', headers: auth, body: JSON.stringify({ key, value }) });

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
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    const openSettings = () => openSetting(page, 'Memory');

    // 1. the section, every control from the served view
    await openSettings();
    const mem = page.getByRole('region', { name: 'Memory' });
    await mem.waitFor();
    // the token and hour numbers are in a closed More group
    const adv = mem.locator('details.smore');
    expect(await adv.getAttribute('open')).toBeNull();
    const openAdv = async () => { if ((await adv.getAttribute('open')) === null) await adv.locator('summary').click(); };
    await openAdv();
    const sw = mem.getByRole('checkbox', { name: 'Remember and recall for me' });
    await sw.waitFor();
    expect(await sw.isChecked()).toBe(true);
    await mem.getByText('Fake memory . ready').waitFor();
    await mem.locator('summary.mset-bhead').click();   // W9: the program block is folded while it is ready
    expect(await mem.getByRole('spinbutton', { name: 'Tokens per reply', exact: true }).inputValue()).toBe('0');
    expect(await mem.getByRole('spinbutton', { name: 'Notes per reply' }).inputValue()).toBe('5');
    expect(await mem.getByRole('spinbutton', { name: 'Standing tokens' }).inputValue()).toBe('1000');
    expect(await mem.getByRole('checkbox', { name: 'Write a note when a playbook finishes well' }).isChecked()).toBe(true);
    expect(await chosen(mem.getByRole('combobox', { name: 'Mode' }))).toBe('a');
    expect(await mem.getByRole('checkbox', { name: 'Extra' }).isChecked()).toBe(false);
    await mem.getByText('Costs nothing.').waitFor();
    expect(await mem.getByRole('textbox', { name: 'Program' }).inputValue()).toBe('');
    await mem.getByText('Fake memory 1.0').waitFor();
    await mem.getByRole('button', { name: 'Check', exact: true }).waitFor();
    // grouped: a plain sentence under the switch; the backend block holds its header, fields and actions, not the core fields
    expect((await mem.locator('.mset-what').first().innerText()).length).toBeGreaterThan(20);
    const backend = mem.locator('.mset-backend');
    await backend.getByText('Fake memory . ready').waitFor();
    expect(await backend.getByRole('combobox', { name: 'Mode' }).count()).toBe(1);
    expect(await backend.getByRole('textbox', { name: 'Program' }).count()).toBe(1);
    expect(await backend.getByRole('button', { name: 'Check', exact: true }).count()).toBe(1);
    expect(await backend.getByRole('spinbutton').count()).toBe(0);
    expect(await backend.getByRole('checkbox', { name: 'Remember and recall for me' }).count()).toBe(0);
    // W14: the Memory files group follows the Tidy group; one open folder, so no Folder choice; both files with their sizes
    const files = mem.getByRole('group', { name: 'Memory files', exact: true });
    await files.getByText('About you (every project)', { exact: true }).waitFor();
    await files.getByText('This project', { exact: true }).waitFor();
    await files.getByText('0 of 2,000 tokens', { exact: true }).waitFor();
    await files.getByText('0 of 3,000 tokens', { exact: true }).waitFor();
    await files.getByRole('checkbox', { name: 'Hold the files to their budget' }).waitFor();
    expect(await files.getByRole('combobox', { name: 'Folder' }).count()).toBe(0);
    expect(await mem.locator('fieldset > legend').allInnerTexts()).toContain('Memory files');
    expect(await mem.locator('fieldset > legend').allInnerTexts()).not.toContain('Preferences');

    // 3. a refused number shows the server's words and keeps the old value
    const turn = mem.getByRole('spinbutton', { name: 'Tokens per reply', exact: true });
    await turn.fill('5000');
    await turn.blur();
    await mem.getByText('memory.turnTokens takes a whole number from 0 to 4000.').waitFor();
    await vi.waitFor(async () => expect(await turn.inputValue()).toBe('0'));
    expect((await view()).core.turnTokens).toBe(0);
    await turn.fill('900');
    await turn.blur();
    await vi.waitFor(async () => expect((await view()).core.turnTokens).toBe(900));
    // an emptied box goes back to the old value and saves nothing; a typed 0 is saved
    const perReply = mem.getByRole('spinbutton', { name: 'Notes per reply' });
    await perReply.fill('');
    await perReply.blur();
    await vi.waitFor(async () => expect(await perReply.inputValue()).toBe('5'));
    await turn.fill('0');
    await turn.blur();
    await vi.waitFor(async () => expect((await view()).core.turnTokens).toBe(0));
    expect((await view()).core.recallItems).toBe(5);

    // 4. a served choice saves
    await choose(mem.getByRole('combobox', { name: 'Mode' }), 'b');
    await vi.waitFor(async () => expect((await view()).settings.find((s: any) => s.key === 'mode').value).toBe('b'));

    // 4b. the shared dropdown by keyboard and mouse: Down opens, Up and Enter choose, Escape and a click elsewhere close without choosing, typing finds an entry
    const mode = mem.getByRole('combobox', { name: 'Mode' });
    const menu = page.locator('.dd-menu');
    const modeNow = async () => (await view()).settings.find((s: any) => s.key === 'mode').value;
    await mode.focus();
    await mode.press('ArrowDown');
    await menu.waitFor();
    expect(await mode.getAttribute('aria-expanded')).toBe('true');
    expect(await menu.getByRole('option', { name: 'B' }).getAttribute('aria-selected')).toBe('true');
    await mode.press('ArrowUp');
    await mode.press('Enter');
    await menu.waitFor({ state: 'detached' });
    await vi.waitFor(async () => expect(await modeNow()).toBe('a'));
    await mode.press('Enter');
    await menu.waitFor();
    await mode.press('ArrowDown');
    await mode.press('Escape');
    await menu.waitFor({ state: 'detached' });
    expect(await chosen(mode)).toBe('a');
    await mode.click();
    await menu.waitFor();
    await mem.locator('.lead').first().click();
    await menu.waitFor({ state: 'detached' });
    expect(await chosen(mode)).toBe('a');
    await mode.press('b');   // typing a letter on the closed button picks the entry that starts with it
    await vi.waitFor(async () => expect(await modeNow()).toBe('b'));

    // 5. Check: the words, and the lines in a box
    await mem.getByRole('button', { name: 'Check', exact: true }).click();
    const result = mem.getByRole('status');
    await result.getByText('All good.').waitFor();
    await result.getByText('line one').waitFor();

    // 6. unsupported with a program set: the words and the way back; a confirm text is asked first
    expect((await putSetting('fake-memory.program', path.join(tmpDir(), 'knowl'))).status).toBe(200);
    fake.health = { state: 'unsupported', words: 'That program is too old.', can: [], kinds: [], statuses: [] };
    await page.reload();
    await openSettings();
    await mem.getByText('That program is too old.').waitFor();
    const asked: string[] = [];
    page.on('dialog', (d) => { asked.push(d.message()); void (asked.length === 1 ? d.dismiss() : d.accept()); });
    await mem.getByRole('button', { name: 'Wipe it' }).click();
    await mem.getByRole('button', { name: 'Wipe it' }).click();
    await mem.getByText('Wipe it done.').waitFor();
    expect(asked).toEqual(['Really wipe it?', 'Really wipe it?']);
    expect(fake.calls.filter((c) => c.fn === 'act' && c.args[0] === 'wipe')).toHaveLength(1);
    await mem.getByRole('button', { name: 'Use the bundled program' }).click();
    await mem.getByText('Use the bundled program done.').waitFor();
    expect((await view()).settings.find((s: any) => s.key === 'program').value).toBe('');

    // 7. a backend in error: its words in the problem colour (the app's bad class), the fields that cannot work are disabled, the path can still be fixed
    fake.health = { state: 'error', words: 'It stopped.', can: [], kinds: [], statuses: [] };
    await page.reload();
    await openSettings();
    const stopped = backend.getByText('It stopped.');
    await stopped.waitFor();
    expect(((await stopped.getAttribute('class')) ?? '').split(' ')).toContain('bad');
    expect(await backend.getByRole('combobox', { name: 'Mode' }).isDisabled()).toBe(true);
    expect(await backend.getByRole('textbox', { name: 'Program' }).isDisabled()).toBe(false);

    // 8. W4: the preference budget, the draft switch, the Tidy group and the cost line
    const costSeen = () => page.waitForResponse((r) => r.url().includes('/api/memory/cost'));
    let seen = costSeen();
    await page.reload();
    await openSettings();
    await seen;
    await openAdv();
    const budget = mem.getByRole('spinbutton', { name: 'This project budget (tokens)' });
    await budget.waitFor();
    await page.evaluate('new Promise((r) => requestAnimationFrame(() => r(0)))');
    expect(await mem.getByText(/^Notes sent in open chats/).count()).toBe(0);   // no tokens sent yet: no line
    expect(await budget.inputValue()).toBe('3000');
    await budget.fill('10');
    await budget.blur();
    await vi.waitFor(async () => expect((await view()).core.projectTokens).toBe(10));
    await vi.waitFor(async () => expect(await budget.inputValue()).toBe('10'));
    await budget.fill('1000');
    await budget.blur();
    await vi.waitFor(async () => expect((await view()).core.projectTokens).toBe(1000));
    const tidy = mem.getByRole('group', { name: 'Tidy' });
    const auto = tidy.getByRole('checkbox', { name: 'Tidy on its own' });
    expect(await auto.isChecked()).toBe(true);
    await auto.uncheck();
    await vi.waitFor(async () => expect((await view()).core.curator).toBe(false));
    await page.getByRole('region', { name: 'Memory' }).getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    await auto.check();
    await vi.waitFor(async () => expect((await view()).core.curator).toBe(true));
    const TIDY: [string, string, number, number, number][] = [
      ['Not used after (days)', 'staleDays', 14, 1, 365],
      ['Propose hiding after (days)', 'hideDays', 30, 2, 730],
      ['Not useful clicks', 'notUseful', 2, 0, 10],
      ['At most every (hours)', 'tidyHours', 24, 1, 720],
    ];
    for (const [label, key, dflt, lo, hi] of TIDY) {
      const box = adv.getByRole('spinbutton', { name: label });
      expect(await box.inputValue()).toBe(String(dflt));
      await box.fill(String(hi + 1));
      await box.blur();
      await mem.getByText(`memory.${key} takes a whole number from ${lo} to ${hi}.`).waitFor();
      await vi.waitFor(async () => expect(await box.inputValue()).toBe(String(dflt)));
      expect((await view()).core[key]).toBe(dflt);
      await box.fill(String(hi));
      await box.blur();
      await vi.waitFor(async () => expect((await view()).core[key]).toBe(hi));
      await vi.waitFor(async () => expect(await box.inputValue()).toBe(String(hi)));
    }
    // the cost line: two open sessions with memory rows, one whose model has no price
    const other = await (await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: folder, engine: 'claude-sub', model: 'claude-no-price-9' }) })).json() as { id: string };
    const sent = (sid: string, tokens: number) => store!.appendLog(sid, { type: 'memory', data: { op: 'recall', by: 'reins', backend: 'fake-memory', tokens, items: [] } });
    sent(id, 1000);
    sent(id, 2000);
    sent(other.id, 500);
    seen = costSeen();
    await page.reload();
    await openSettings();
    await seen;
    await mem.getByText('Notes sent in open chats: about 3,500 tokens, about $0.006 (2 chats; 1 has no known price).', { exact: true }).waitFor(); await mem.locator('.mset-costrow').getByText('Cost', { exact: true }).waitFor();
    // 2. the switch off PUTs memory.on false
    fake.health = { state: 'ready', can: [], kinds: [], statuses: [] };
    await page.reload();
    await openSettings();
    await mem.getByRole('checkbox', { name: 'Remember and recall for me' }).uncheck();
    await vi.waitFor(async () => expect((await view()).on).toBe(false));
    await expect.poll(() => mem.getByRole('checkbox', { name: 'Remember and recall for me' }).isChecked()).toBe(false);
    expect(await mem.getByRole('group', { name: 'Memory files', exact: true }).count()).toBe(0);   // the group is drawn only while memory is on
    expect(errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
  }, T);
});
