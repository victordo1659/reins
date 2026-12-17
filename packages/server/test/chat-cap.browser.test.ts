// W12: the per-chat dollar limit in the built app against a real server. A plain chat at its limit shows the usd question; Allow goes on;
// Settings > Safety holds the field (under More), and a saved value is read back after a reload. No network, no real key.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startMods } from '../src/engines.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { idleMachine, PROBE } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 240_000;
const W = 15_000;

describe.skipIf(skip)('the per-chat limit in the app (W12)', () => {
  const opened: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of opened.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
  }, T);

  const unfold = async (sec: Locator, cls: string) => {
    const d = sec.locator(`details.${cls}`);
    if ((await d.getAttribute('open')) === null) await d.locator('summary').first().click();
    return d;
  };

  it('a chat at its limit asks; Allow goes on; the Safety field saves and reads back', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-chatcap-b-')));
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    const mods = await startMods({ dir, env: {} });
    const store = openStore(':memory:');
    store.putSetting('chatCapUsd', 0.3);
    const engine = testEngine([{ cost: 0.4, text: 'first reply' }, { cost: 0.4, text: 'second reply' }]);
    const srv = await startServer({ store, dir, appDir: APP, mods, env: {}, probe: async () => PROBE, makeEngine: engine.makeEngine, machine: idleMachine });
    const browser = await chromium.launch();
    opened.push(async () => {
      await browser.close();
      await srv.close();
      store.close();
      mods.dispose();
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
    });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const api = async (p: string) => (await fetch(new URL(p, srv.url), { headers: auth })).json() as Promise<any>;
    const post = (p: string, body: unknown) => fetch(new URL(p, srv.url), { method: 'POST', headers: auth, body: JSON.stringify(body) });
    const made = await post('/api/sessions', { cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'reins-chatcap-w-')), engine: 'claude-sub' });
    expect(made.ok).toBe(true);
    const id = (await made.json() as { id: string }).id;
    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();

    // turn 1 spends $0.40 of the $0.30 limit; message 2 is held and the card asks
    expect((await post(`/api/sessions/${id}/message`, { text: 'one' })).status).toBe(200);
    await vi.waitFor(() => expect(store.readLog(id).filter((r) => r.type === 'turn_ended')).toHaveLength(1), { timeout: W });
    // a message sent before the chat is idle again becomes a queued steer, not a new reply
    await vi.waitFor(() => expect(store.readLog(id).filter((r) => r.type === 'status').at(-1)?.data).toMatchObject({ status: 'idle' }), { timeout: W });
    expect((await post(`/api/sessions/${id}/message`, { text: 'two' })).status).toBe(200);
    const card = page.locator('section.qcard.usd');
    await card.waitFor();
    await card.getByText('This chat has spent $0.40 of its $0.30 limit, so Reins paused before the next AI call.').waitFor();
    expect(engine.turns).toHaveLength(1);   // the second call was held

    // Allow $1 more: the turn goes on
    await card.getByRole('textbox', { name: 'Allow: more USD' }).fill('1');
    await card.getByRole('button', { name: 'Allow', exact: true }).click();
    await vi.waitFor(() => expect(store.readLog(id).filter((r) => r.type === 'turn_ended')).toHaveLength(2), { timeout: W });
    expect(engine.turns).toHaveLength(2);
    await page.getByText('answered: allow $1').waitFor();

    // Settings > Safety: the field is under More, shows the saved value, saves, and reads back after a reload
    const views = page.getByRole('navigation', { name: 'Views' });
    await views.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Safety', exact: true }).click();
    const safety = main.locator('section.mset[aria-label="Safety"]');
    await safety.waitFor();
    expect(await safety.getByRole('spinbutton').first().isVisible()).toBe(false);   // nothing numeric before More is unfolded
    await unfold(safety, 'smore');
    const box = safety.getByRole('spinbutton', { name: 'Stop each chat at $' });
    await box.waitFor();
    expect(await box.inputValue()).toBe('0.3');
    await safety.getByText('0 means no limit. Reins asks before it spends more.').waitFor();
    await box.fill('0.75');
    await box.blur();
    await vi.waitFor(async () => expect((await api('/api/restore/settings')).chatCapUsd).toBe(0.75));
    await page.reload();
    await main.waitFor();
    await main.locator('section.mset[aria-label="Safety"]').waitFor();
    await unfold(main.locator('section.mset[aria-label="Safety"]'), 'smore');
    expect(await main.getByRole('spinbutton', { name: 'Stop each chat at $' }).inputValue()).toBe('0.75');
    expect(errors).toEqual([]);
  }, T);
});
