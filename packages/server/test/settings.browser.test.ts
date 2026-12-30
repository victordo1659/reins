// W9 V1: the Settings page in the built app against a real server, the real loader, the fake memory backend and a fake provider in a temp catalog.
// The viewport is 900 x 760 (the text grew 1 px in Dec 2026; 700 left Safety 13 px short). The first case runs before any provider is added (the size checks need a fresh home). No network, no real key.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { openChat, openSetting, skipWelcome, unfold as unfoldMods } from './browser-start.js';
import { keyEnvNames, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { idleMachine, PROBE } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 240_000;
const W = 15_000;
const SECTION_LABELS = ['Appearance', 'Providers', 'Roles', 'Safety', 'Limits', 'Rules', 'Memory', 'Voice', 'Chat apps'];
const SECTION_IDS = ['look', 'providers','roles', 'safety', 'limits', 'rules', 'memory', 'voice', 'apps'];

describe.skipIf(skip)('Settings page (W9)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  /** A real server on a fresh home. */
  async function boot() {
    const fake = await startFakeProvider();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-settings-b-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(catalogDir, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(catalogDir, 'alpha', 'mod.json'), fs.readFileSync(path.join(FIXTURES, 'alpha', 'mod.json'), 'utf8').replaceAll('__PORT__', new URL(fake.url).port));
    vi.stubEnv('USERPROFILE', root); vi.stubEnv('HOME', root);   // the other apps' skill folders are looked for under the home: an empty one, never this machine's
    const mods: Mods = await startMods({ dir, env: {} });
    const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
    const store: Store = openStore(':memory:');
    const memory = fakeMemory({ actions: [{ id: 'check', label: 'Check' }] });
    const srv: Server = await startServer({
      store, dir, appDir: APP, mods, env: {}, redactor, catalogDir, probe: async () => PROBE,
      makeEngine: testEngine().makeEngine, memory: memory.factory, machine: idleMachine,
    });
    const browser: Browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await srv.close();
      store.close();
      mods.dispose();
      await fake.close();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 760 } })).newPage();
    await skipWelcome(page); await unfoldMods(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const api = async (p: string) => (await fetch(new URL(p, srv.url), { headers: auth })).json() as Promise<any>;
    const put = (p: string, key: string, value: unknown) => fetch(new URL(p, srv.url), { method: 'PUT', headers: auth, body: JSON.stringify({ key, value }) });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'reins-settings-w-')), engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    return { srv, page, errors, api, put, dir, root, memory, store };
  }

  const hash = (page: Page) => page.evaluate('location.hash') as Promise<string>;
  const views = (page: Page) => page.getByRole('navigation', { name: 'Views' });
  const gear = (page: Page) => views(page).getByRole('button', { name: 'Settings', exact: true });
  const settingsMain = (page: Page) => page.getByRole('main', { name: 'Settings' });
  const sectionList = (page: Page) => settingsMain(page).locator('.lrow .ropen');
  const openSettings = async (page: Page) => { await gear(page).click(); await settingsMain(page).waitFor(); };
  const openSection = async (page: Page, label: string) => {
    await openSetting(page, label);
    const sec = settingsMain(page).locator(`section.mset[aria-label="${label}"]`);
    await sec.waitFor();
    return sec;
  };
  /** Press the summary of a closed details in `sec`; leave an open one. */
  const unfold = async (sec: Locator, cls: string) => {
    const d = sec.locator(`details.${cls}`);
    if ((await d.getAttribute('open')) === null) await d.locator('summary').first().click();
    return d;
  };
  const size = (page: Page) => page.evaluate(`(() => { const m = document.querySelector('main[aria-label="Settings"]'); return { h: m.scrollHeight, ch: m.clientHeight, w: m.scrollWidth, cw: m.clientWidth }; })()`) as Promise<{ h: number; ch: number; w: number; cw: number }>;

  it('frame, history, Providers, Safety and Memory', async () => {
    const w = await boot();
    const { page } = w;
    const main = settingsMain(page);

    // 1. the frame: the gear opens the list; one section at a time, with Back; the address; the sizes (before any provider is added)
    await openSettings(page);
    await page.getByRole('heading', { name: 'Settings' }).waitFor();
    const rows = [...SECTION_LABELS, 'Usage'];
    expect(await sectionList(page).allInnerTexts()).toEqual(rows);
    // the search box: by other words, no hit, Enter opens the first hit, Back returns the focus to the row
    const search = main.getByRole('searchbox', { name: 'Search settings' });
    await search.fill('tokens cost spent money');
    expect(await sectionList(page).allInnerTexts()).toEqual(['Usage']);
    await search.fill('zzz');
    await main.getByText('No setting matches.', { exact: true }).waitFor();
    expect(await sectionList(page).count()).toBe(0);
    await search.press('Enter');
    expect(await hash(page)).toContain('set=all');
    await search.fill('speech');
    await search.press('Enter');
    await main.locator('section.mset[aria-label="Voice"]').waitFor();
    expect(await main.locator('.ropen').count()).toBe(0);
    await main.getByRole('button', { name: 'Back', exact: true }).press('Enter');
    await expect.poll(() => page.evaluate('document.activeElement?.textContent')).toBe('Voice');
    expect(await sectionList(page).allInnerTexts()).toEqual(rows);
    // Usage is a row too: its page has Back, and the focus returns to it
    await main.getByRole('button', { name: 'Usage', exact: true }).press('Enter');
    await page.getByRole('main', { name: 'Usage' }).getByRole('button', { name: 'Back', exact: true }).press('Enter');
    await expect.poll(() => page.evaluate('document.activeElement?.textContent')).toBe('Usage');
    for (const [i, label] of SECTION_LABELS.entries()) {
      const sec = await openSection(page, label);
      await main.getByRole('heading', { name: label, level: 1 }).waitFor();
      expect(await main.locator('section.mset').count()).toBe(1);
      expect(await hash(page)).toContain(`set=${SECTION_IDS[i]}`);
      expect(await main.locator('.pcrumb').innerText()).toBe(`Settings > ${label}`);
      if (label === 'Memory') {
        await sec.getByRole('checkbox', { name: 'Remember and recall for me' }).waitFor();
        await sec.getByText('Fake memory . ready').waitFor();
      }
      if (label === 'Safety') await sec.getByRole('checkbox', { name: 'Take a restore point before each job' }).waitFor();
      if (label === 'Providers') await sec.getByRole('list', { name: 'Providers' }).waitFor();
      if (label === 'Roles') await sec.getByRole('combobox', { name: /provider$/ }).first().waitFor();
      const s = await size(page);
      expect(s.w, `${label}: sideways scroll`).toBeLessThanOrEqual(s.cw);
      expect(s.h, `${label}: scrolls (${s.h} > ${s.ch})`).toBeLessThanOrEqual((label === 'Memory' ? 3 : label === 'Safety' || label === 'Roles' || label === 'Limits' ? 2 : 1) * s.ch);   // Memory grows with the memory files group and Learning; Safety and Roles scroll since the W53 type and page header; Limits has four boxes before More
    }
    await openSection(page, 'Memory');
    await page.reload();
    await main.waitFor();
    await main.locator('section.mset[aria-label="Memory"]').waitFor();
    // Back goes to the list; an unknown id draws the list too
    await main.getByRole('button', { name: 'Back', exact: true }).click();
    await sectionList(page).first().waitFor();
    await page.evaluate(`location.hash = ${JSON.stringify(`${(await hash(page)).replace(/^#/, '').replace(/set=[^&]*/, 'set=nope')}`)}`);
    await page.reload();
    await sectionList(page).first().waitFor();
    // leaving Settings drops set
    await views(page).getByRole('button', { name: 'Agents', exact: true }).click();
    await main.waitFor({ state: 'detached' });
    expect(await hash(page)).not.toContain('set=');
    // the Memory page's own Settings button opens Memory; the gear opens the list
    expect((await w.put('/api/memory/settings', 'memory.on', false)).status).toBe(200);
    await views(page).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('main', { name: 'Memory' }).getByRole('button', { name: 'Settings', exact: true }).click();
    await main.locator('section.mset[aria-label="Memory"]').waitFor();
    expect(await hash(page)).toContain('set=memory');
    await gear(page).click();
    await sectionList(page).first().waitFor();
    expect((await w.put('/api/memory/settings', 'memory.on', true)).status).toBe(200);

    // 2. history: Settings is an entry of its own, so Back walks the pages as they were seen
    await openChat(page, /./);
    await views(page).getByRole('button', { name: 'Agents', exact: true }).click();
    await openSettings(page);
    await views(page).getByRole('button', { name: 'Schedule', exact: true }).click();
    await main.waitFor({ state: 'detached' });
    await page.goBack();
    await main.waitFor();
    expect(await hash(page)).toContain('set=all');
    await page.goBack();
    await main.waitFor({ state: 'detached' });
    expect(await hash(page)).toContain('v=agents');
    expect(await hash(page)).not.toContain('set=');
    await openSettings(page);
    await page.goBack();
    await main.waitFor({ state: 'detached' });
    expect(await hash(page)).toContain('v=agents');
    expect(await hash(page)).not.toContain('set=');

    // 3. Providers: the short line shows; the long lines wait in Details; no chooser here: the Mods page has the catalog, and Add puts the fake provider in the list
    await openSettings(page);
    const prov = await openSection(page, 'Providers');
    await prov.getByText('Keys you type are saved on this computer, not encrypted. More providers: Mods.', { exact: true }).waitFor();
    const secrets = (await w.api('/api/mods')).secretsPath as string;
    expect(secrets).not.toBe('');
    const keysP = prov.locator('details.sdetails p.hint');
    expect(await keysP.count()).toBe(2);
    expect(await keysP.first().isVisible()).toBe(false);
    expect(await keysP.nth(1).isVisible()).toBe(false);
    await unfold(prov, 'sdetails');
    expect(await keysP.first().innerText()).toContain(secrets);
    expect(await keysP.nth(1).isVisible()).toBe(true);
    await prov.getByRole('button', { name: 'Add custom endpoint' }).waitFor();
    expect(await prov.getByText('Add a provider', { exact: false }).count()).toBe(0);
    expect(await prov.locator('li.prow[data-id="alpha"]').count()).toBe(0);
    await views(page).getByRole('button', { name: 'Mods', exact: true }).click();
    const market = page.getByRole('main', { name: 'Mods' });
    await market.getByRole('tab', { name: /^Browse/ }).click();
    await market.locator('li.lrow[data-id="alpha"]').getByRole('button', { name: 'Add', exact: true }).click();
    await market.getByRole('tab', { name: /^Installed/ }).click();
    await market.locator('li.lrow[data-id="alpha"]').waitFor();
    const prov2 = await openSection(page, 'Providers');
    await prov2.getByRole('list', { name: 'Providers' }).locator('li.prow[data-id="alpha"]').waitFor();
    // T12: Fallback and goal says "Saved." too, after a number is saved
    await unfold(prov2, 'smore');
    const stall = prov2.getByRole('spinbutton', { name: 'Checks with no change before a pause' });
    await stall.fill('4');
    await stall.blur();
    await prov2.getByText('Saved.', { exact: true }).waitFor();
    // T12: so does Learning, under Settings > Memory
    await openSection(page, 'Memory');
    const learn = main.getByRole('checkbox', { name: 'Learn from my corrections' });
    await learn.click();
    await main.getByRole('group', { name: 'Learning' }).getByText('Saved.', { exact: true }).waitFor();
    // W59: the limits, one of them in the folded part
    const limits = await openSection(page, 'Limits');
    await unfold(limits, 'smore');
    const lessons = limits.getByRole('spinbutton', { name: 'Lessons a day' });
    expect(await lessons.getAttribute('placeholder')).toBe('None');
    await lessons.fill('9');
    await lessons.blur();
    await limits.getByText('Saved.', { exact: true }).waitFor();
    await vi.waitFor(async () => expect((await w.api('/api/restore/settings'))['learn.dayMax']).toBe(9));
    await openSettings(page);
    // 4. Safety: the two switches, then the numbers under More
    const safety = await openSection(page, 'Safety');
    const restore = async () => (await w.api('/api/restore/settings')) as Record<string, unknown>;
    for (const [label, key] of [['Take a restore point before each job', 'restore.on'], ['Run the check after a job that changed files', 'check.afterJob']] as const) {
      const box = safety.getByRole('checkbox', { name: label });
      const was = (await restore())[key] === true;
      await box.setChecked(!was);
      await vi.waitFor(async () => expect((await restore())[key]).toBe(!was));
    }
    // W33: the wake, the shown browser and the cursor switches, and the attach address
    for (const [label, key] of [['Wake the chat when a background job ends', 'bg.wake'], ['Show the browser Reins drives', 'browser.show'], ['Show a cursor where Reins clicks on the computer', 'computer.cursor']] as const) {
      const box = safety.getByRole('checkbox', { name: label });
      const was = (await restore())[key] === true;
      await box.setChecked(!was);
      await vi.waitFor(async () => expect((await restore())[key]).toBe(!was));
    }
    const cdp = safety.getByRole('textbox', { name: 'Attach to a browser you started (address)' });
    await cdp.fill('http://127.0.0.1:9222');
    await cdp.blur();
    await vi.waitFor(async () => expect((await restore())['browser.cdpUrl']).toBe('http://127.0.0.1:9222'));
    await expect.poll(async () => cdp.inputValue()).toBe('http://127.0.0.1:9222');   // the reload after the save shows the server's value
    expect(await safety.getByRole('spinbutton').first().isVisible()).toBe(false);
    await unfold(safety, 'smore');
    const NUM: Array<[string, string, string, unknown]> = [
      ['Keep points for (days)', 'restore.keepDays', '30', 30],
      ['Most files in a folder', 'restore.maxFiles', '5000', 5000],
      ['Largest file to copy (MB)', 'restore.maxFileMB', '50', 50],
      ['Most time for a copy (seconds)', 'restore.waitMs', '45', 45_000],
      ['Most time for the check (seconds)', 'check.timeoutMs', '700', 700_000],
      ['Stop a tool that prints nothing for (seconds, 0 is never)', 'silence.stopSecs', '90', 90],
    ];
    for (const [label, key, typed, stored] of NUM) {
      const box = safety.getByRole('spinbutton', { name: label });
      await box.fill(typed);
      await box.blur();
      await vi.waitFor(async () => expect((await restore())[key]).toBe(stored));
    }
    const skipBox = safety.getByRole('textbox', { name: 'Leave these out (one per line)' });
    await skipBox.fill('one\ntwo');
    await skipBox.blur();
    await vi.waitFor(async () => expect((await restore())['restore.skip']).toEqual(['one', 'two']));
    // W27: the pins box saves one id per line (read from the store: the GET route does not list it yet)
    const pinBox = safety.getByRole('textbox', { name: /^Always loaded in a new chat/ });
    await pinBox.fill('mcp:mcp__ledger__balance\nskill:invoice-tidy');
    await pinBox.blur();
    await vi.waitFor(() => expect(w.store.getSetting('loader.pinned')).toEqual(['mcp:mcp__ledger__balance', 'skill:invoice-tidy']));
    // a saved box lights "Saved." for 3 s; a refused value shows the alert and no "Saved."
    const sign = safety.locator('.ssaved');
    await expect.poll(async () => sign.innerText(), { timeout: 5000 }).toBe('');   // the saves above have faded
    const days = safety.getByRole('spinbutton', { name: 'Keep points for (days)' });
    await days.fill('1.5');
    await days.blur();
    await settingsMain(page).getByRole('alert').getByText('restore.keepDays does not take that value.').waitFor();
    expect(await sign.innerText()).toBe('');   // read once: a poll would pass after 3 s with the bug in place
    await safety.getByRole('checkbox', { name: 'Run the check after a job that changed files' }).click();
    await expect.poll(async () => sign.innerText()).toBe('Saved.');

    // 5. Memory: More holds 7 numbers (the auto-memory and preference numbers left with W14; the file budgets sit in the Memory files group), no Details, and three switches save
    const mem = await openSection(page, 'Memory');
    await mem.getByText('Fake memory . ready').waitFor();
    const more = mem.locator('details.smore');
    expect(await more.getAttribute('open')).toBeNull();
    expect(await more.locator('input[type="number"]').count()).toBe(7);
    expect(await more.locator('input[type="number"]').first().isVisible()).toBe(false);
    await unfold(mem, 'smore');
    expect(await more.locator('input[type="number"]').first().isVisible()).toBe(true);
    expect(await mem.locator('details.sdetails').count()).toBe(0);   // its two paragraphs described the background lane W14 deleted
    const memory = async () => (await w.api('/api/memory')) as any;
    for (const [label, read] of [
      ['Write a note when a playbook finishes well', (v: any) => v.core.storeRuns],
      ['Remember and recall for me', (v: any) => v.on],
    ] as const) {
      const box = mem.getByRole('checkbox', { name: label });
      const was = read(await memory()) === true;
      await box.setChecked(!was);
      await vi.waitFor(async () => expect(read(await memory())).toBe(!was));
      await box.setChecked(was);
      await vi.waitFor(async () => expect(read(await memory())).toBe(was));
    }

    // the Mods cases are in mods-page.browser.test.ts; the refused value of step 4 is the one 400
    expect(w.errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
  }, T);
});
