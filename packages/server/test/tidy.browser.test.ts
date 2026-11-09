// W4 D2: the tidy pass on the Drafts tab by keyboard: Tidy now, the Hide draft, Recent changes and Undo, in the built app in headless Chromium
// against a real server with the fake memory backend. Usage rows are seeded through the test's own store handle.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Draft } from '../src/growth-types.js';
import type { MemoryFactory } from '../src/mods/types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 240_000;
const W = 15_000;
const DAY = 86_400_000;
const PUT_BACK = 'Put back the text from before this change? A later change to this note is replaced.';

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

  it('proposes old notes, hides the ticked ones, lists the changes, undoes them, and proposes nothing the user kept', async () => {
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
    expect((await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-code' })).status).toBe(200);
    store.touchUsage('fake-store', f.items.map((i) => ({ id: i.id, title: i.title })), Date.now() - 40 * DAY, 'seen');
    const called = (fn: string) => f.calls.filter((c) => c.fn === fn);

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await context.newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const undos: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/undo')) undos.push(r.url()); });

    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    const focused = (l: Locator) => l.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'));
    const tabs = page.getByRole('tablist');
    const waiting = page.getByRole('list', { name: 'Waiting for you' });
    const tidyNow = page.getByRole('button', { name: 'Tidy now', exact: true });
    const lastTidy = page.getByText(/^Last tidy /);
    const changes = page.getByRole('list', { name: 'Recent changes' });
    const change = (words: string) => changes.getByRole('listitem').filter({ hasText: words });

    // 1. Memory, Drafts: no Hide draft, no report yet; Tidy now makes one, and the line says what the pass saw
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    await press(page.getByRole('button', { name: 'Memory', exact: true }));
    await tabs.getByRole('tab', { name: /^Drafts/ }).click();
    await tidyNow.waitFor();
    expect(await lastTidy.count()).toBe(0);
    expect(await page.getByText('Hide 3 notes not used lately').count()).toBe(0);
    await press(tidyNow);
    await expect.poll(() => lastTidy.innerText()).toMatch(/^Last tidy \d{2}:\d{2}: looked at 3 notes; 3 were not used for 14 days, so they are proposed for hiding above\.$/);
    const size = (l: Locator) => l.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { fontSize: string } }).getComputedStyle(el).fontSize);
    expect(await size(lastTidy)).toBe(await size(page.locator('.memd-item .memp-title').first()));
    const hideRow = waiting.getByRole('listitem').filter({ hasText: 'Hide 3 notes not used lately' });
    await hideRow.waitFor();
    expect(await hideRow.innerText()).toContain('Hide');

    // 2. open it: three ticked rows with their words; untick one by keyboard
    await press(hideRow.getByRole('button', { name: 'Open', exact: true }));
    const picks = page.getByRole('group', { name: 'Notes to hide' });
    await picks.getByRole('checkbox').first().waitFor();
    expect(await picks.getByRole('checkbox').count()).toBe(3);
    for (const box of await picks.getByRole('checkbox').all()) expect(await box.isChecked()).toBe(true);
    expect(await picks.innerText()).toContain('Not used for 40 days');
    const third = picks.getByRole('checkbox', { name: /Old note 3/ });
    // the save of the untick is slow; Hide ticked is pressed at once and must not hide the note that was just unticked (B1)
    const draftUrl = (u: URL) => u.pathname.startsWith('/api/drafts/');
    await page.route(draftUrl, async (route) => {
      if (route.request().method() !== 'PUT') { await route.continue(); return; }
      await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    await third.focus();
    await page.keyboard.press('Space');
    expect(await third.isChecked()).toBe(false);
    // 3. Hide ticked: two hides reach the backend; the status line says so and has focus
    await press(page.getByRole('button', { name: 'Hide ticked', exact: true }));
    const status = page.getByRole('status');
    await status.getByText('Hid 2 notes.', { exact: true }).waitFor();
    await page.unroute(draftUrl);
    expect((store!.listDrafts('fake-store', ['approved'])[0]!.body as { items: Array<{ id: string; pick: boolean }> }).items.map((i) => [i.id, i.pick]).sort()).toEqual([['k_1', true], ['k_2', true], ['k_3', false]]);
    await expect.poll(() => focused(status)).toBe(true);
    expect(called('hide').map((c) => c.args.slice(1)).sort()).toEqual([['k_1', true], ['k_2', true]]);

    // 4. back to the list: Recent changes lists the two hides by the tidy pass
    await page.keyboard.press('Escape');
    await changes.waitFor();
    await expect.poll(() => change('hidden').count()).toBe(2);
    for (const r of await change('hidden').all()) expect(await r.innerText()).toContain('by tidy pass');
    expect(await changes.getByRole('button', { name: 'Undo', exact: true }).count()).toBe(2);
    // polish: each row has date and time; the tidy pass rows sit under their own quiet sub-heading
    expect(await change('hidden').first().innerText()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s/);
    expect(await changes.getByText('By the tidy pass', { exact: true }).count()).toBe(0);   // one group: no sub-heading

    // 5. Undo one: the backend shows the note again; the row says undone and has no Undo
    const one = change('Old note 1');
    await press(one.getByRole('button', { name: 'Undo', exact: true }));
    await expect.poll(() => called('hide').map((c) => c.args.slice(1)).filter((a) => a[0] === 'k_1' && a[1] === false).length).toBe(1);
    await expect.poll(() => change('Old note 1').filter({ hasText: 'undone' }).count()).toBe(1);
    expect(await change('Old note 1').filter({ hasText: 'hidden' }).getByRole('button', { name: 'Undo', exact: true }).count()).toBe(0);
    expect(undos.length).toBe(1);

    // 6. an edit made on the Notes page is listed; its Undo asks first (Cancel sends nothing), then puts the text back
    expect((await call('PUT', '/api/memory/items/k_3', { cwd: folder, title: 'Renamed note' })).status).toBe(200);
    await tabs.getByRole('tab', { name: /^Notes/ }).click();
    await tabs.getByRole('tab', { name: /^Drafts/ }).click();
    await change('edited').waitFor();
    // polish: your change and the tidy pass rows now sit under their own quiet sub-headings
    await changes.getByText('Your changes', { exact: true }).waitFor();
    await changes.getByText('By the tidy pass', { exact: true }).waitFor();
    const undoEdit = change('edited').getByRole('button', { name: 'Undo', exact: true });
    await press(undoEdit);
    const ask = page.getByRole('group', { name: 'Undo this change' });
    await ask.getByText(PUT_BACK, { exact: true }).waitFor();
    await press(ask.getByRole('button', { name: 'Cancel', exact: true }));
    await expect.poll(() => ask.count()).toBe(0);
    await expect.poll(() => focused(undoEdit)).toBe(true);
    expect(undos.length).toBe(1);
    expect(called('edit').length).toBe(1);
    await press(undoEdit);
    await press(page.getByRole('group', { name: 'Undo this change' }).getByRole('button', { name: 'Put back', exact: true }));
    await expect.poll(() => called('edit').length).toBe(2);
    expect(called('edit').at(-1)!.args.slice(1)).toMatchObject(['k_3', { title: 'Old note 3' }]);
    await expect.poll(() => change('edited').filter({ hasText: 'undone' }).count()).toBe(1);
    expect(undos.length).toBe(2);

    // 7. Tidy now again: the hidden note is not asked for twice, the kept one and the undone one are not proposed again
    await press(tidyNow);
    await expect.poll(() => lastTidy.innerText()).toMatch(/: looked at 3 notes; nothing to hide\.$/);
    expect(await waiting.getByRole('listitem').filter({ hasText: 'Hide' }).count()).toBe(0);
    expect(store.listDrafts('fake-store', ['open'])).toEqual([] as Draft[]);
    expect(errors).toEqual([]);
  }, T);
});
