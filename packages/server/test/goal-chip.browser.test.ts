// W34 U1: the goal chip, the goal rows, the fallback and judge settings and the sandbox line, in the built app against a real server.
// The four settings keys are served by a stub of /api/restore/settings here: the real route learns them in server.ts (not U1's file).
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('goal chip, rows and settings (W34 U1)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('shows the chip and the rows, saves the four settings, says the sandbox line', async () => {
    store = openStore(':memory:');
    srv = await startServer({ store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, makeEngine: testEngine().makeEngine, machine: idleMachine });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;
    const log = () => store!.readLog(id);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // the settings the real route does not serve yet
    const saved: Record<string, unknown> = { 'fallback.models': [], 'goal.judgeModel': '', 'goal.stall': 3, 'goal.rounds': 0 };
    const puts: Array<{ key: string; value: unknown }> = [];
    await page.route('**/api/restore/settings', async (route) => {
      if (route.request().method() === 'PUT') { const b = route.request().postDataJSON() as { key: string; value: unknown }; puts.push(b); saved[b.key] = b.value; return route.fulfill({ json: {} }); }
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json() as object), ...saved } });
    });
    // no provider is logged in here: one ready provider with two models, for the dropdowns
    await page.route('**/api/state', async (route) => {
      const res = await route.fetch();
      const b = await res.json() as { providers?: unknown[] };
      return route.fulfill({ response: res, json: { ...b, providers: [...(b.providers ?? []), { id: 'zeta', label: 'Zeta', ready: true, defaultModel: 'z1', defaultEffort: '', efforts: [], models: [{ id: 'z1', label: 'Zed One' }, { id: 'z2', label: 'Zed Two' }] }] } });
    });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();

    // 1. the chip follows the newest goal row; the clear button posts goal clear
    const chip = page.locator('.chip.tag', { hasText: 'Goal:' });
    expect(await chip.count()).toBe(0);
    store.appendLog(id, { type: 'goal', data: { text: 'make the tests pass in every package' } });
    await page.reload();   // rows put in the store by hand are not pushed live; a reload replays them
    await chip.waitFor();
    expect(await chip.innerText()).toContain('Goal: make the tests pass in every package');
    expect(await chip.getAttribute('title')).toBe('make the tests pass in every package');
    await page.getByText('Goal set: make the tests pass in every package').waitFor();
    await chip.getByRole('button', { name: 'Clear the goal' }).click();
    await chip.waitFor({ state: 'detached' });
    await vi.waitFor(() => expect(log().filter((r) => r.type === 'goal').at(-1)?.data).toEqual({ text: '' }));
    await page.getByText('Goal cleared.').waitFor();

    // 2. each verdict, in the spec's words
    store.appendLog(id, { type: 'goal_check', data: { verdict: 'continue', missing: 'The parser tests still fail.', round: 1 } });
    store.appendLog(id, { type: 'goal_check', data: { verdict: 'blocked', missing: 'It needs the API key.', round: 2 } });
    store.appendLog(id, { type: 'goal_check', data: { verdict: 'done', missing: '', round: 3 } });
    await page.reload();
    await page.getByText('Goal check: not done. The judge said: The parser tests still fail. Going on.', { exact: true }).waitFor();
    await page.getByText('Goal check: blocked. The judge said: It needs the API key.', { exact: true }).waitFor();
    await page.getByText('Goal check: done.', { exact: true }).waitFor();

    // 3. the settings
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('main', { name: 'Settings' }).waitFor();
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    await nav.getByRole('button', { name: 'Providers', exact: true }).click();
    await page.getByRole('region', { name: 'Providers' }).locator('details.smore > summary').click();
    const box = page.getByRole('group', { name: 'Fallback and goal' });
    await box.waitFor();
    const addOne = async () => {
      await box.getByRole('combobox', { name: 'Add a fallback model' }).click();
      const menu = page.locator('.dd-menu');
      await menu.waitFor();
      const o = menu.getByRole('option').first();
      const v = await o.getAttribute('data-value');
      await o.click();
      return v!;
    };
    const first = await addOne();
    await vi.waitFor(() => expect(saved['fallback.models']).toEqual([first]));
    const second = await addOne();
    expect(second).not.toBe(first);
    await vi.waitFor(() => expect(saved['fallback.models']).toEqual([first, second]));
    await box.getByRole('button', { name: `Move ${second} up` }).click();
    await vi.waitFor(() => expect(saved['fallback.models']).toEqual([second, first]));
    await box.getByRole('button', { name: `Remove ${second}` }).click();
    await vi.waitFor(() => expect(saved['fallback.models']).toEqual([first]));
    await box.getByRole('combobox', { name: 'Goal judge model' }).click();
    await page.locator('.dd-menu').getByRole('option').nth(1).click();
    await vi.waitFor(() => expect(typeof saved['goal.judgeModel'] === 'string' && saved['goal.judgeModel'] !== '').toBe(true));
    const stall = box.getByRole('spinbutton', { name: 'Checks with no change before a pause' });
    expect(await stall.inputValue()).toBe('3');
    await stall.fill('5');
    await stall.blur();
    await vi.waitFor(() => expect(saved['goal.stall']).toBe(5));
    const rounds = box.getByRole('spinbutton', { name: 'Most goal rounds' });
    await rounds.fill('7');
    await rounds.blur();
    await vi.waitFor(() => expect(saved['goal.rounds']).toBe(7));
    expect(puts.map((p) => p.key)).toEqual(['fallback.models', 'fallback.models', 'fallback.models', 'fallback.models', 'goal.judgeModel', 'goal.stall', 'goal.rounds']);

    // 4. the sandbox line
    await nav.getByRole('button', { name: 'Safety', exact: true }).click();
    await page.locator('details.sdetails > summary', { hasText: 'Auto-approve' }).click();
    await page.getByText("With auto-approve on, a parallel task's commands are not limited to its copy (it is not a sandbox); git commands that could change your branches are still refused.", { exact: true }).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
