// W42 T1: Settings > Roles in the built app against a real server and the real roles mod (the app test fed fake rows, so it never saw the empty list).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { keyEnvNames, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { idleMachine, PROBE } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const ROLES = (JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/roles-default/mod.json', import.meta.url)), 'utf8')) as { roles: Array<{ id: string; label: string }> }).roles;

describe.skipIf(skip)('Settings > Roles with the real roles mod (W42 T1)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => { for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } } }, T);

  it('shows a provider picker per role, a model and effort picker once one is chosen, and keeps the pick', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-roles-real-')));
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    const mods = await startMods({ dir, env: {} });
    const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
    const store = openStore(':memory:');
    const srv = await startServer({
      store, dir, appDir: APP, mods, env: {}, redactor, probe: async () => PROBE,
      makeEngine: testEngine().makeEngine, memory: fakeMemory({ actions: [] }).factory, machine: idleMachine,
    });
    const browser = await chromium.launch();
    opened.push(async () => {
      await browser.close(); await srv.close(); store.close(); mods.dispose();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 760 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(srv.url);
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Settings', exact: true }).click();
    const open = async () => {
      await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Roles', exact: true }).click();
      const sec = page.getByRole('main', { name: 'Settings' }).locator('section.mset[aria-label="Roles"]');
      await sec.waitFor();
      return sec;
    };
    let sec = await open();
    for (const r of ROLES) await sec.getByRole('combobox', { name: `${r.label} provider` }).waitFor();
    expect(await sec.getByRole('combobox').count()).toBe(ROLES.length);   // nothing set: one picker per row
    const first = ROLES[0]!;
    await sec.getByRole('combobox', { name: `${first.label} provider` }).click();
    await page.getByRole('listbox', { name: `${first.label} provider` }).getByRole('option').nth(1).click();   // option 0 is "not set"
    await sec.getByRole('combobox', { name: `${first.label} model` }).waitFor();
    await sec.getByRole('combobox', { name: `${first.label} effort` }).waitFor();
    await sec.getByText('Saved.', { exact: true }).waitFor();   // F1: a role is a setting like the others
    await page.reload();
    sec = await open();
    await sec.getByRole('combobox', { name: `${first.label} model` }).waitFor();
    expect(await sec.getByRole('combobox').count()).toBe(ROLES.length + 2);
  }, T);
});
