// W48 T5: Park from the app, the note rows and the Resume card, then a restart on the same home brings back the panes and the card.
// Headless Chromium, a real server, a scripted engine (no model call).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('park in the app (W48 T5)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await Promise.race([srv?.close(), new Promise((r) => setTimeout(r, 5_000))]);
    store?.close();
    await cleanup();
  }, T);

  it('park shows the notes and the card; a restart keeps the address, the token, both panes and the card; Resume and Dismiss work', async () => {
    const dir = tmpDir();
    const db = path.join(dir, 'reins.db');
    // Turn 1 holds (chat A is running at park). Turn 2 is the resume of A, which holds again so the second park cuts it once more.
    // Turns 3 and 4 are Bravo's: parked alone, then the person writes on.
    const eng = testEngine([{ hold: true }, { hold: true }, { hold: true }, { hold: true }]);
    const boot = (o: { port?: number; token?: string } = {}) => {
      store = openStore(db);
      return startServer({
        store, dir, appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, lockFile: path.join(dir, 'serve.lock'),
        env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine, ...o,
      });
    };
    srv = await boot();
    const api = (method: string, p: string, body?: unknown) => fetch(new URL(p, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const cwd = tmpDir();
    const ids: string[] = [];
    for (const title of ['Alpha chat', 'Bravo chat']) {
      const { id } = (await (await api('POST', '/api/sessions', { cwd, engine: 'claude-sub' })).json()) as { id: string };
      await api('POST', `/api/sessions/${id}/settings`, { title });
      ids.push(id);
    }
    const layout = { v: 1, focus: 'p1', root: { dir: 'row', at: 50, a: { pane: 'p1' }, b: { pane: 'p2' } }, panes: { p1: { tabs: [ids[0]], active: ids[0] }, p2: { tabs: [ids[1]], active: ids[1] } } };

    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await ctx.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => void d.accept());
    await page.addInitScript(`if (!localStorage.getItem('reins-layout')) localStorage.setItem('reins-layout', ${JSON.stringify(JSON.stringify(layout))});`);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`);
    await page.reload();
    const panes = page.locator('section.pane');
    await expect.poll(() => panes.count()).toBe(2);

    // Chat A runs a turn that holds, so a park cuts it.
    await api('POST', `/api/sessions/${ids[0]}/message`, { text: 'work on it' });
    await expect.poll(async () => ((await (await api('GET', '/api/state')).json()) as { sessions: Array<{ id: string; status: string }> }).sessions.find((s) => s.id === ids[0])?.status).toBe('running');

    await page.getByRole('button', { name: 'Park all', exact: true }).click();
    await page.getByRole('button', { name: 'Unpark', exact: true }).waitFor();
    // Both open chats get a note (Bravo is idle but in a tab); only the cut turn is an item.
    await expect.poll(() => page.locator('.park-note').count()).toBe(2);
    const card = page.getByRole('region', { name: 'Resume work' });
    await card.waitFor();
    // W66: the agent has a minute to wrap up, with no Resume yet. This one never answers, so the person stops it.
    await card.getByText('Wrapping up', { exact: true }).waitFor();
    expect(await card.getByRole('button', { name: 'Resume' }).count()).toBe(0);
    await api('POST', `/api/sessions/${ids[0]}/card`, { text: '', kind: 'stop' });
    await expect.poll(() => card.getByRole('button', { name: 'Resume' }).count()).toBe(1);
    await expect.poll(() => card.textContent()).toContain('Alpha chat');
    // the page Reins opens on has it too (W64), and the panes come back as they were
    const here = await page.evaluate('location.hash') as string;
    await page.evaluate("location.hash = 'v=agents'");
    await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor();
    await expect.poll(() => card.textContent()).toContain('Alpha chat');
    await page.evaluate(`location.hash = ${JSON.stringify(here)}`);
    await expect.poll(() => panes.count()).toBe(2);

    // Restart on the same home: the same port and token (as serve.last gives them), the same layout, and the card is back above the panes.
    const { port, token } = srv;
    const layoutBefore = await page.evaluate(() => localStorage.getItem('reins-layout'));
    await srv.close();
    store!.close();
    srv = await boot({ port, token });
    expect(srv.port).toBe(port);
    await page.reload();
    await expect.poll(() => panes.count()).toBe(2);
    expect(await page.evaluate(() => localStorage.getItem('reins-layout'))).toBe(layoutBefore);
    await card.waitFor();
    // The card sits above the panes.
    const cardBox = (await card.boundingBox())!;
    const paneBox = (await panes.first().boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(paneBox.y + 1);
    // A fresh start is never parked (review B4).
    await page.getByRole('button', { name: 'Park all', exact: true }).waitFor();

    // Focus Bravo, then Resume: Alpha is shown in its own pane (the left one), the layout keeps two panes, and the card empties.
    await page.getByRole('tab', { name: 'Bravo chat', exact: true }).click();
    await expect.poll(() => panes.nth(1).getAttribute('aria-label')).toMatch(/, focused$/);
    await card.getByRole('button', { name: 'Resume' }).click();
    await expect.poll(() => panes.nth(0).getAttribute('aria-label')).toMatch(/, focused$/);
    await expect.poll(() => panes.count()).toBe(2);
    await expect.poll(() => card.count()).toBe(0);
    await expect.poll(() => eng.turns.length).toBe(2);
    expect(eng.turns[1]).toContain('[Reins resume]');

    // The resumed turn holds again; a second park cuts it once more, and Dismiss removes that row.
    await page.getByRole('button', { name: 'Park all', exact: true }).click();
    await card.waitFor();
    await expect.poll(() => card.getByRole('button', { name: 'Dismiss' }).count()).toBe(1);
    await card.getByRole('button', { name: 'Dismiss' }).click();
    await expect.poll(() => card.count()).toBe(0);

    // W67: Park in a chat's title bar parks that chat alone, and a message typed in it goes on.
    await page.getByRole('button', { name: 'Unpark', exact: true }).click();
    const statusOf = async (id: string) => ((await (await api('GET', '/api/state')).json()) as { sessions: Array<{ id: string; status: string }> }).sessions.find((s) => s.id === id)?.status;
    const alpha = await statusOf(ids[0]!);
    const bravo = panes.nth(1);
    await page.getByRole('tab', { name: 'Bravo chat', exact: true }).click();
    await bravo.getByLabel('Message', { exact: true }).fill('bravo work');
    await bravo.getByLabel('Message', { exact: true }).press('Enter');
    await expect.poll(() => eng.turns.length).toBe(3);
    await bravo.getByRole('button', { name: 'Park this chat', exact: true }).click();
    await expect.poll(() => card.textContent()).toContain('Bravo chat');
    expect(await card.textContent()).not.toContain('Alpha chat');
    expect(await page.getByRole('button', { name: 'Unpark', exact: true }).count()).toBe(0);   // Reins itself is not parked
    expect(await statusOf(ids[0]!)).toBe(alpha);
    await api('POST', `/api/sessions/${ids[1]}/card`, { text: '', kind: 'stop' });
    await expect.poll(() => statusOf(ids[1]!)).toBe('idle');
    await bravo.getByRole('button', { name: 'Resume', exact: true }).waitFor();
    if (process.env.PARK_SHOT) await page.screenshot({ path: process.env.PARK_SHOT });
    await bravo.getByLabel('Message', { exact: true }).fill('go on please');
    await bravo.getByLabel('Message', { exact: true }).press('Enter');
    await expect.poll(() => eng.turns.length).toBe(4);
    expect(eng.turns[3]).toContain('go on please');
    await expect.poll(() => card.count()).toBe(0);
    expect(errors).toEqual([]);
  }, T);
});
