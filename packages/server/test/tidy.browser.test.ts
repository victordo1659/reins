// W4 D2, changed by W6-U: the tidy pass on the Memory page by keyboard: Tidy now hides at once, the line says so, Undo shows the notes again, in the built app in headless Chromium
// against a real server with the fake memory backend. Usage rows are seeded through the test's own store handle.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { MemoryFactory } from '../src/mods/types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 240_000;
const W = 15_000;
const DAY = 86_400_000;

describe.skipIf(skip)('W4 D2 the tidy pass by keyboard', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('hides the old notes at once, says so on the page line, undoes them, and does not hide what the user got back', async () => {
    const folder = tmpDir();
    const f = fakeMemory();
    // The fake as a real backend behaves: a hidden note is hidden, a shown one is live again.
    const factory: MemoryFactory = (host) => {
      const b = f.factory(host);
      const { hide } = b;
      b.hide = async (s, id, hidden) => { await hide(s, id, hidden); const it = f.items.find((i) => i.id === id)!; it.hidden = hidden; it.live = !hidden; };
      return b;
    };
    for (const n of [1, 2, 3]) f.items.push({ id: `k_${n}`, kind: 'alpha', title: `Old note ${n}`, text: `Text ${n}`, own: true, live: true });
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: factory,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, json: await r.json() as any };
    };
    expect((await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-sub' })).status).toBe(200);
    store.touchUsage('fake-store', f.items.map((i) => ({ id: i.id, title: i.title })), Date.now() - 40 * DAY, 'seen');
    const called = (fn: string) => f.calls.filter((c) => c.fn === fn);

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await context.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const undos: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/undo')) undos.push(r.url()); });

    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    const line = page.locator('.memp-tidy');
    const tidyNow = page.getByRole('main', { name: 'Memory' }).getByRole('button', { name: 'Tidy now', exact: true });
    const undo = line.getByRole('button', { name: 'Undo', exact: true });
    const lastTidy = line.getByText(/^Last tidy /);
    const option = (title: string) => page.getByRole('list', { name: 'Notes' }).getByRole('listitem').filter({ hasText: title });
    const hides = (to: boolean) => called('hide').map((c) => c.args.slice(1)).filter((a) => a[1] === to).map((a) => a[0]).sort();

    // 1. Memory: the notes list, no report yet, no Undo; Tidy now hides the three old notes at once (no draft, no tick list)
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    // a click, not a key: the welcome can open late and take the focus, and only an action runs its dismisser (the tidy keys below are the test)
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    await tidyNow.waitFor();
    await option('Old note 3').waitFor();
    expect(await page.getByRole('tablist').count()).toBe(0);
    expect(await lastTidy.count()).toBe(0);
    expect(await undo.count()).toBe(0);
    await press(tidyNow);
    await expect.poll(() => lastTidy.innerText()).toMatch(/^Last tidy \d{2}:\d{2}: looked at 3 notes; hid 3 notes not used for 14 days\.$/);
    expect(hides(true)).toEqual(['k_1', 'k_2', 'k_3']);
    await expect.poll(() => option('Old note').count()).toBe(0);   // the hidden notes left the list
    expect(store!.listDrafts('fake-store', ['open', 'approved'])).toEqual([]);   // no draft was made
    // each hide has a ledger row by the curator
    const ledger = (await call('GET', `/api/memory/ledger?cwd=${encodeURIComponent(folder)}&by=curator`)).json.changes as Array<{ op: string; by: string; undone?: boolean }>;
    expect(ledger.filter((c) => c.op === 'hide' && c.by === 'curator')).toHaveLength(3);

    // 2. Undo on the line: every hide is put back, the line says so, the notes list shows them again
    await press(undo);
    await line.getByText('Shown again.', { exact: true }).waitFor();
    expect(hides(false)).toEqual(['k_1', 'k_2', 'k_3']);
    await option('Old note 1').waitFor();
    await option('Old note 3').waitFor();
    expect(await undo.count()).toBe(0);
    expect(undos.length).toBe(3);

    // 3. Tidy now again: the notes the user got back are not hidden a second time
    await press(tidyNow);
    await expect.poll(() => lastTidy.innerText()).toMatch(/: looked at 3 notes; nothing to hide\.$/);
    expect(hides(true)).toEqual(['k_1', 'k_2', 'k_3']);   // still the three from step 1
    await option('Old note 2').waitFor();
    expect(await undo.count()).toBe(0);
    expect(store!.listDrafts('fake-store', ['open', 'approved'])).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});