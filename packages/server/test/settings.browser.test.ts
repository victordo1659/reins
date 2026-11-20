// W9 V1: the Settings page in the built app against a real server, the real loader, the fake memory backend and a fake provider in a temp catalog.
// The viewport is 900 x 700. The first case runs before any provider is added (the size checks need a fresh home). No network, no real key.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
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
const SECTION_LABELS = ['Providers', 'Safety', 'Memory', 'Add-ons'];
const SECTION_IDS = ['providers', 'safety', 'memory', 'addons'];

describe.skipIf(skip)('Settings page (W9)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  /** A real server on a fresh home. `prep` runs on the home folder before the loader starts. */
  async function boot(prep?: (dir: string) => void) {
    const fake = await startFakeProvider();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-settings-b-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(catalogDir, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(catalogDir, 'alpha', 'mod.json'), fs.readFileSync(path.join(FIXTURES, 'alpha', 'mod.json'), 'utf8').replaceAll('__PORT__', new URL(fake.url).port));
    prep?.(dir);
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
    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const api = async (p: string) => (await fetch(new URL(p, srv.url), { headers: auth })).json() as Promise<any>;
    const put = (p: string, key: string, value: unknown) => fetch(new URL(p, srv.url), { method: 'PUT', headers: auth, body: JSON.stringify({ key, value }) });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'reins-settings-w-')), engine: 'claude-code' }) });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    return { srv, page, errors, api, put, dir, root, memory };
  }

  const hash = (page: Page) => page.evaluate('location.hash') as Promise<string>;
  const views = (page: Page) => page.getByRole('navigation', { name: 'Views' });
  const gear = (page: Page) => views(page).getByRole('button', { name: 'Settings', exact: true });
  const settingsMain = (page: Page) => page.getByRole('main', { name: 'Settings' });
  const sectionList = (page: Page) => settingsMain(page).getByRole('navigation', { name: 'Settings sections' });
  const openSettings = async (page: Page) => { await gear(page).click(); await settingsMain(page).waitFor(); };
  const openSection = async (page: Page, label: string) => {
    await sectionList(page).getByRole('button', { name: label, exact: true }).click();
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
  const size = (page: Page) => page.evaluate(`(() => { const m = document.querySelector('main.providers'); return { h: m.scrollHeight, ch: m.clientHeight, w: m.scrollWidth, cw: m.clientWidth }; })()`) as Promise<{ h: number; ch: number; w: number; cw: number }>;

  it('frame, history, Providers, Safety, Memory and Add-ons', async () => {
    const w = await boot();
    const { page } = w;
    const main = settingsMain(page);

    // 1. the frame: the gear opens it; the list; one section at a time; the address; the sizes (before any provider is added)
    await openSettings(page);
    await main.getByRole('heading', { name: 'Settings', level: 2 }).waitFor();
    expect(await sectionList(page).getByRole('button').allInnerTexts()).toEqual(SECTION_LABELS);
    for (const [i, label] of SECTION_LABELS.entries()) {
      const sec = await openSection(page, label);
      await sec.getByRole('heading', { name: label, level: 3 }).waitFor();
      expect(await main.locator('section.mset').count()).toBe(1);
      expect(await hash(page)).toContain(`set=${SECTION_IDS[i]}`);
      for (const [j, other] of SECTION_LABELS.entries()) {
        expect(await sectionList(page).getByRole('button', { name: other, exact: true }).getAttribute('aria-current')).toBe(i === j ? 'page' : null);
      }
      if (label === 'Memory') {
        await sec.getByRole('checkbox', { name: 'Remember and recall for me' }).waitFor();
        await sec.getByText('Fake memory . ready').waitFor();
      }
      if (label === 'Safety') await sec.getByRole('checkbox', { name: 'Take a restore point before each job' }).waitFor();
      if (label === 'Providers') await sec.getByRole('list', { name: 'Providers' }).waitFor();
      if (label === 'Add-ons') await sec.locator('details.sgroup').first().waitFor();
      const s = await size(page);
      expect(s.w, `${label}: sideways scroll`).toBeLessThanOrEqual(s.cw);
      expect(s.h, `${label}: scrolls (${s.h} > ${s.ch})`).toBeLessThanOrEqual(label === 'Memory' || label === 'Add-ons' ? 2 * s.ch : s.ch);   // both grow: Add-ons with every bundled kind, Memory with the memory files group
    }
    await openSection(page, 'Memory');
    await page.reload();
    await main.waitFor();
    await main.locator('section.mset[aria-label="Memory"]').waitFor();
    // an unknown id draws the first section
    await page.evaluate(`location.hash = ${JSON.stringify(`${(await hash(page)).replace(/^#/, '').replace(/set=[^&]*/, 'set=nope')}`)}`);
    await page.reload();
    await main.locator('section.mset[aria-label="Providers"]').waitFor();
    // Close drops set
    await main.getByRole('button', { name: 'Close', exact: true }).click();
    await main.waitFor({ state: 'detached' });
    expect(await hash(page)).not.toContain('set=');
    // the Memory page's own Settings button opens Memory; the gear, pressed in Settings, keeps the section
    expect((await w.put('/api/memory/settings', 'memory.on', false)).status).toBe(200);
    await views(page).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('main', { name: 'Memory' }).getByRole('button', { name: 'Settings', exact: true }).click();
    await main.locator('section.mset[aria-label="Memory"]').waitFor();
    expect(await hash(page)).toContain('set=memory');
    await gear(page).click();
    await main.locator('section.mset[aria-label="Memory"]').waitFor();
    expect((await w.put('/api/memory/settings', 'memory.on', true)).status).toBe(200);
    await main.getByRole('button', { name: 'Close', exact: true }).click();

    // 2. history: Settings never leaves an entry that reopens it
    await views(page).getByRole('button', { name: 'Chats', exact: true }).click();
    await views(page).getByRole('button', { name: 'Agents', exact: true }).click();
    await openSettings(page);
    await views(page).getByRole('button', { name: 'Chats', exact: true }).click();
    await main.waitFor({ state: 'detached' });
    await page.goBack();
    await vi.waitFor(async () => expect(await hash(page)).toContain('v=agents'));
    expect(await hash(page)).not.toContain('set=');
    expect(await main.count()).toBe(0);
    await page.reload();
    await views(page).waitFor();
    expect(await main.count()).toBe(0);
    expect(await hash(page)).not.toContain('set=');
    await openSettings(page);
    await page.goBack();
    await main.waitFor({ state: 'detached' });
    expect(await hash(page)).toContain('v=sessions');
    expect(await hash(page)).not.toContain('set=');

    // 3. Providers: the short line shows; the long lines wait in Details; add, chooser, list; install the fake provider
    await openSettings(page);
    const prov = await openSection(page, 'Providers');
    await prov.getByText('Keys you type are saved on this computer, not encrypted.', { exact: true }).waitFor();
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
    const add = prov.locator('details', { has: page.locator('summary', { hasText: 'Add a provider' }) });
    expect(await add.getAttribute('open')).toBeNull();
    await add.locator('summary').click();
    const card = add.locator('li[data-id="alpha"]');
    await card.getByRole('checkbox').setChecked(true);
    await add.getByRole('button', { name: 'Install', exact: true }).click();
    await prov.getByRole('list', { name: 'Providers' }).locator('li.prow[data-id="alpha"]').waitFor();

    // 4. Safety: the two switches, then the numbers under More
    const safety = await openSection(page, 'Safety');
    const restore = async () => (await w.api('/api/restore/settings')) as Record<string, unknown>;
    for (const [label, key] of [['Take a restore point before each job', 'restore.on'], ['Run the check after a job that changed files', 'check.afterJob']] as const) {
      const box = safety.getByRole('checkbox', { name: label });
      const was = (await restore())[key] === true;
      await box.setChecked(!was);
      await vi.waitFor(async () => expect((await restore())[key]).toBe(!was));
    }
    expect(await safety.getByRole('spinbutton').first().isVisible()).toBe(false);
    await unfold(safety, 'smore');
    const NUM: Array<[string, string, string, unknown]> = [
      ['Keep points for (days)', 'restore.keepDays', '30', 30],
      ['Most files in a folder', 'restore.maxFiles', '5000', 5000],
      ['Most time for a copy (seconds)', 'restore.waitMs', '45', 45_000],
      ['Most time for the check (seconds)', 'check.timeoutMs', '700', 700_000],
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

    // 5. Memory: More holds 12 numbers, Details the two long paragraphs, and three switches save
    const mem = await openSection(page, 'Memory');
    await mem.getByText('Fake memory . ready').waitFor();
    const more = mem.locator('details.smore');
    expect(await more.getAttribute('open')).toBeNull();
    expect(await more.locator('input[type="number"]').count()).toBe(12);
    expect(await more.locator('input[type="number"]').first().isVisible()).toBe(false);
    await unfold(mem, 'smore');
    expect(await more.locator('input[type="number"]').first().isVisible()).toBe(true);
    const words = mem.locator('details.sdetails p.mset-what');
    expect(await words.count()).toBe(2);
    expect(await words.first().isVisible()).toBe(false);
    await unfold(mem, 'sdetails');
    expect(await words.first().isVisible()).toBe(true);
    expect(await words.nth(1).isVisible()).toBe(true);
    const memory = async () => (await w.api('/api/memory')) as any;
    for (const [label, read] of [
      ['Write a note when a playbook finishes well', (v: any) => v.core.storeRuns],
      ['Suggest a playbook after a chat or run that passed a check', (v: any) => v.core.draftRuns],
      ['Remember and recall for me', (v: any) => v.on],
    ] as const) {
      const box = mem.getByRole('checkbox', { name: label });
      const was = read(await memory()) === true;
      await box.setChecked(!was);
      await vi.waitFor(async () => expect(read(await memory())).toBe(!was));
      await box.setChecked(was);
      await vi.waitFor(async () => expect(read(await memory())).toBe(was));
    }

    // 6. Add-ons: the group summaries are what /api/mods predicts; all closed; a card opens on a click; an untrusted code mod opens itself
    const addons = await openSection(page, 'Add-ons');
    const reply = await w.api('/api/mods');
    const kinds = reply.kinds as Array<{ id: string; label: string }>;
    const rows = reply.mods as Array<{ kind: string; bundled: boolean; enabled: boolean; trust?: string; problems: string[]; notices?: string[]; adds?: string[]; id: string }>;
    const needs = (r: (typeof rows)[number]) => r.enabled && (r.trust === 'needs-trust' || r.trust === 'restart' || r.problems.length > 0 || (r.notices?.length ?? 0) > 0);
    const want = kinds.filter((k) => k.id !== 'provider')
      .map((k) => ({ label: k.label, rows: rows.filter((r) => r.kind === k.id) }))
      .filter((g) => g.rows.length > 0)
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((g) => { const n = g.rows.filter(needs).length; return `${g.label} (${g.rows.length})${n ? `, ${n} ${n === 1 ? 'needs' : 'need'} you` : ''}`; });
    expect(want.length).toBeGreaterThan(1);
    const groups = addons.locator('details.sgroup');
    await groups.first().waitFor();
    expect(await groups.locator('> summary').allInnerTexts()).toEqual(want);
    expect(await addons.locator('details.sgroup[open]').count()).toBe(0);
    expect(await addons.getByText(/operations|events/).filter({ visible: true }).count()).toBe(0);
    const aboutOps = rows.find((r) => (r.adds ?? []).some((l) => /operations|events/.test(l)));
    expect(aboutOps, 'a built-in row that says what it adds').toBeDefined();
    const g0 = groups.first();
    await g0.locator('> summary').click();
    expect(await g0.getByText('Built-in', { exact: true }).first().isVisible()).toBe(true);
    const target = addons.locator(`li.prow[data-id="${aboutOps!.id}"]`).first();
    const group = addons.locator('details.sgroup', { has: page.locator(`li.prow[data-id="${aboutOps!.id}"]`) });
    if ((await group.getAttribute('open')) === null) await group.locator('> summary').click();
    expect(await target.getByText(/operations|events/).first().isVisible()).toBe(false);
    await target.locator('summary').first().click();
    expect(await target.getByText(/operations|events/).first().isVisible()).toBe(true);
    // an untrusted code mod, imported without trust: its group and card are open, with Trust
    const files = {
      'mod.json': JSON.stringify({ reins: 1, id: 'wirey', kind: 'protocol', version: '1.0.0', label: 'Wirey', main: 'index.js' }),
      'index.js': 'export default function activate() {}\n',
    };
    await addons.getByRole('button', { name: 'Import', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Import a mod file' });
    await panel.getByLabel('Mod file text').fill(JSON.stringify({ reinsMod: 1, files }));
    await panel.getByRole('button', { name: 'Preview' }).click();
    await panel.getByRole('button', { name: 'Import without running its code' }).click();
    const wirey = addons.locator('li.prow[data-id="wirey"]');
    await wirey.waitFor();
    expect(await wirey.locator('details').first().getAttribute('open')).not.toBeNull();
    expect(await addons.locator('details.sgroup', { has: page.locator('li.prow[data-id="wirey"]') }).getAttribute('open')).not.toBeNull();
    expect(await wirey.getByRole('button', { name: 'Trust', exact: true }).isVisible()).toBe(true);
    expect(await addons.locator('details.sgroup', { has: page.locator('li.prow[data-id="wirey"]') }).locator('> summary').innerText()).toMatch(/^Protocols \(\d+\), 1 needs you$/);

    expect(w.errors.filter((e) => !/status of 400/.test(e))).toEqual([]);
  }, T);

  it('rows of an unknown kind or an unreadable file sit in an open "Other" group, with their problems and Remove', async () => {
    const w = await boot((dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'broken'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'broken', 'mod.json'), '{ this is not json');
      fs.mkdirSync(path.join(dir, 'mods', 'oddkind'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'oddkind', 'mod.json'), JSON.stringify({ reins: 1, id: 'oddkind', kind: 'zzz', version: '1.0.0', label: 'Odd' }));
    });
    const { page } = w;
    await openSettings(page);
    const addons = await openSection(page, 'Add-ons');
    const reply = await w.api('/api/mods');
    const byId = (id: string) => (reply.mods as Array<{ id: string; problems: string[] }>).find((r) => r.id === id);
    const other = addons.locator('details.sgroup', { has: page.locator('summary', { hasText: /^Other/ }) });
    await other.waitFor();
    expect(await other.locator('> summary').innerText()).toBe('Other (2), 2 need you');
    expect(await other.getAttribute('open')).not.toBeNull();
    expect(await addons.locator('details.sgroup').last().locator('> summary').innerText()).toBe('Other (2), 2 need you');
    for (const id of ['broken', 'oddkind']) {
      const li = other.locator(`li.prow[data-id="${id}"]`);
      await li.waitFor();
      expect(await li.locator('details').first().getAttribute('open')).not.toBeNull();
      const why = byId(id)?.problems[0];
      expect(why, `${id} has a problem in /api/mods`).toBeTruthy();
      await li.getByText(why!, { exact: false }).first().waitFor();
      await li.getByRole('button', { name: 'Remove', exact: true }).waitFor();
    }
    const broken = other.locator('li.prow[data-id="broken"]');
    await broken.getByRole('button', { name: 'Remove', exact: true }).click();
    await broken.getByRole('button', { name: 'Remove broken' }).click();
    await broken.waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(w.dir, 'mods', 'broken'))).toBe(false);
  }, T);
});
