// W45 T4: panes. Drag a chat tab to split or move, resize bars, restore after a reload, and keys on the focused pane.
// Headless Chromium, a real server, a scripted engine (no model call). Drags are real mouse moves.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome, toChat } from './browser-start.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 240_000;
const W = 15_000;

const PLAYBOOK = `---
reins: 1
name: other
budget: { turns: 10, minutes: 10 }
always: []
---

## phase look
> Look at it.
`;

describe.skipIf(skip)('panes (W45 T4)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    // two turns are held by the script and the test engine can free only the newest, so the server may wait on the other: do not wait for it
    await Promise.race([srv?.close(), new Promise((r) => setTimeout(r, 5_000))]);
    store?.close();
    await cleanup();
  }, T);

  it('splits and moves by drag, resizes, restores, and keys act on the focused pane', async () => {
    store = openStore(':memory:');
    const eng = testEngine([{ hold: true }, { hold: true }]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(r.ok).toBe(true);
      const text = await r.text();
      return (text ? JSON.parse(text) : {}) as { id: string };
    };
    const cwd = tmpDir();
    fs.mkdirSync(path.join(cwd, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.reins', 'workflows', 'other.reins.md'), PLAYBOOK);
    const ids: Record<string, string> = {};
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat', 'Echo chat']) {
      const { id } = await call('POST', '/api/sessions', { cwd, engine: 'claude-sub' });
      await call('POST', `/api/sessions/${id}/settings`, { title });
      ids[title] = id;
    }
    // Alpha has a long log, so its feed can scroll
    for (let i = 0; i < 40; i++) {
      store.appendLog(ids['Alpha chat']!, { type: 'message', data: { role: 'user', text: `question number ${i}` } });
      store.appendLog(ids['Alpha chat']!, { type: 'engine', data: { type: 'text', text: `answer number ${i} with a few words to fill the line` } });
      store.appendLog(ids['Alpha chat']!, { type: 'turn_ended', data: { cost: 0 } });
    }
    store.appendLog(ids['Bravo chat']!, { type: 'turn_ended', data: { cost: 0.5 } });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const cards: Array<{ url: string; body: { kind?: string } }> = [];
    let streams = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/card')) cards.push({ url: r.url(), body: r.postDataJSON() as { kind?: string } });
      if (r.url().includes('/api/stream')) streams++;
    });

    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids['Alpha chat']}&v=sessions'`);
    await page.reload();
    const list = page.getByRole('navigation', { name: 'Chats' });
    const item = (t: string) => list.locator('.item', { hasText: t });
    const panes = page.locator('section.pane');
    const paneOf = (title: string) => panes.filter({ has: page.getByRole('tab', { name: title, exact: true }) });
    const tabsOf = (title: string) => paneOf(title).locator('.ctabs [role=tab]').allInnerTexts();
    const box = async (l: Locator) => (await l.boundingBox())!;
    const focusedPane = () => page.locator('section.pane[aria-label$=", focused"]');
    const hash = () => page.evaluate('location.hash') as Promise<string>;
    const preview = page.locator('.drop-preview');
    const close = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }, tol = 4) =>
      Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
    // a real drag: press on the tab, move in ten steps, and (if asked) release
    const press = async (title: string) => {
      const b = await box(page.getByRole('tab', { name: title, exact: true }));
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
    };
    const dragTo = async (title: string, pane: Locator, fx: number, fy: number, up = true) => {
      await press(title);
      const b = await box(pane);
      await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 10 });
      if (up) await page.mouse.up();
    };

    // 0. one pane, the four W42 tabs, as before
    for (const t of ['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat']) await item(t).click();
    await expect.poll(async () => panes.count()).toBe(1);
    expect(await tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat']);
    expect(await page.getByRole('tablist', { name: 'Open chats' }).count()).toBe(1);

    // 1. drag B to the right edge: two panes, B alone on the right and focused, the address and the status bar name B
    const root = page.locator('.panes');
    await dragTo('Bravo chat', root, 0.97, 0.5);
    await expect.poll(async () => panes.count()).toBe(2);
    expect(await tabsOf('Bravo chat')).toEqual(['Bravo chat']);
    expect(await tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Charlie chat', 'Delta chat']);
    await expect.poll(() => paneOf('Bravo chat').getAttribute('aria-label')).toMatch(/, focused$/);
    expect(await focusedPane().count()).toBe(1);
    expect(await hash()).toContain(`s=${ids['Bravo chat']}`);
    await expect.poll(() => page.locator('.statusbar [data-key="cost"]').innerText()).toContain('0.5');
    expect((await box(paneOf('Bravo chat'))).x).toBeGreaterThan((await box(paneOf('Alpha chat'))).x);
    expect(await page.getByRole('tablist', { name: 'Open chats, pane 2' }).count()).toBe(1);

    // 1b. a click in the focused pane changes nothing: on the Code tab, a click in the editor keeps Code and t= in the address
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^other$/ }) }).click();
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.click();
    expect(await page.getByRole('tab', { name: 'Code', exact: true }).getAttribute('aria-selected')).toBe('true');
    expect(await hash()).toContain('t=text');
    await toChat(page);   // back to the chat (W53: the Playbook view has no chat tabs)
    await page.locator('.composer textarea').first().waitFor();

    // 3. the preview: the right half at the right edge, the whole pane in the middle; Esc and a release cancel
    const right = paneOf('Bravo chat');
    await dragTo('Delta chat', right, 0.95, 0.5, false);
    await preview.waitFor();
    const rb = await box(right);
    expect(close(await box(preview), { x: rb.x + rb.width / 2, y: rb.y, width: rb.width / 2, height: rb.height })).toBe(true);
    await expect.poll(() => preview.innerText()).toContain('Split right');
    expect(await page.locator('.pane-drag').count()).toBe(1);
    await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2, { steps: 5 });
    expect(close(await box(preview), rb)).toBe(true);
    await expect.poll(() => preview.innerText()).toContain('Move here');
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'detached' });
    expect(await page.locator('.pane-drag').count()).toBe(0);
    await page.mouse.up();
    expect(await panes.count()).toBe(2);
    expect(await tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Charlie chat', 'Delta chat']);
    expect(cards).toEqual([]);

    // 3b. scroll: Alpha's feed scrolled up 300 px keeps its place when C splits off under it
    await page.getByRole('tab', { name: 'Alpha chat', exact: true }).click();
    const feed = (js: string) => page.evaluate(`(() => { const e = [...document.querySelectorAll('section.pane')].find((p) => p.querySelector('.ctabs [aria-selected=true]')?.textContent === 'Alpha chat')?.querySelector('.sx-feed'); return e ? ${js} : null; })()`) as Promise<number | null>;
    await expect.poll(() => feed('e.scrollHeight - e.clientHeight')).toBeGreaterThan(400);
    await feed('(e.scrollTop = Math.max(0, e.scrollTop - 300))');
    const before = (await feed('e.scrollTop'))!;
    await dragTo('Charlie chat', paneOf('Alpha chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(3);
    await page.waitForTimeout(300);
    expect(Math.abs((await feed('e.scrollTop'))! - before)).toBeLessThanOrEqual(2);
    expect(await tabsOf('Charlie chat')).toEqual(['Charlie chat']);

    // 2. D to the bottom of the right pane: four panes, in four corners; with four panes no edge is offered
    await dragTo('Delta chat', paneOf('Bravo chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(4);
    const [a, b, c, d] = await Promise.all(['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat'].map((t) => box(paneOf(t))));
    expect(Math.abs(a!.x - c!.x)).toBeLessThan(3);
    expect(Math.abs(b!.x - d!.x)).toBeLessThan(3);
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(3);
    expect(Math.abs(c!.y - d!.y)).toBeLessThan(3);
    expect(a!.x).toBeLessThan(b!.x);
    expect(a!.y).toBeLessThan(c!.y);
    await dragTo('Alpha chat', paneOf('Bravo chat'), 0.97, 0.5, false);
    await preview.waitFor();
    await expect.poll(() => preview.innerText()).toContain('Move here');
    expect(close(await box(preview), await box(paneOf('Bravo chat')))).toBe(true);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await panes.count()).toBe(4);
    expect(await tabsOf('Alpha chat')).toEqual(['Alpha chat']);

    // 6. unsent text survives a move: C's tab into A's pane, and back out under it
    const cbox = () => paneOf('Charlie chat').locator('.composer textarea');
    await cbox().fill('half');
    await dragTo('Charlie chat', paneOf('Alpha chat'), 0.5, 0.5);
    await expect.poll(() => tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Charlie chat']);
    expect(await panes.count()).toBe(3);
    await expect.poll(() => cbox().inputValue()).toBe('half');
    await dragTo('Charlie chat', paneOf('Alpha chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(4);
    await expect.poll(() => cbox().inputValue()).toBe('half');
    await cbox().fill('');

    // 4. keys act on the focused pane only (C's pane, bottom left, has C and E)
    await item('Echo chat').click();
    await expect.poll(() => tabsOf('Charlie chat')).toEqual(['Charlie chat', 'Echo chat']);
    const sel = (t: string) => paneOf(t).locator('.ctabs [role=tab][aria-selected=true]').innerText();
    const others = async () => [await sel('Alpha chat'), await sel('Bravo chat'), await sel('Delta chat')];
    expect(await others()).toEqual(['Alpha chat', 'Bravo chat', 'Delta chat']);
    await page.keyboard.press('Alt+1');
    await expect.poll(() => sel('Charlie chat')).toBe('Charlie chat');
    await page.keyboard.press('Alt+BracketRight');
    await expect.poll(() => sel('Charlie chat')).toBe('Echo chat');
    await page.keyboard.press('Alt+2');
    await expect.poll(() => sel('Charlie chat')).toBe('Echo chat');
    await page.keyboard.press('Alt+1');
    await expect.poll(() => sel('Charlie chat')).toBe('Charlie chat');
    expect(await others()).toEqual(['Alpha chat', 'Bravo chat', 'Delta chat']);
    await page.keyboard.press('Alt+Backslash');
    await expect.poll(() => paneOf('Bravo chat').getAttribute('aria-label')).toMatch(/, focused$/);
    expect(await focusedPane().count()).toBe(1);
    expect(await hash()).toContain(`s=${ids['Bravo chat']}`);
    await page.keyboard.press('Alt+KeyL');
    await expect.poll(() => page.evaluate("document.activeElement === [...document.querySelectorAll('section.pane')].find((p) => p.querySelector('.ctabs [aria-selected=true]')?.textContent === 'Bravo chat')?.querySelector('#chat-input')")).toBe(true);
    expect(await page.locator('#chat-input').count()).toBe(1);

    // 10. a chat that is in another pane is focused there, never opened twice
    await item('Alpha chat').click();
    await expect.poll(() => paneOf('Alpha chat').getAttribute('aria-label')).toMatch(/, focused$/);
    expect(await page.getByRole('tab', { name: 'Alpha chat', exact: true }).count()).toBe(1);

    // 5. Esc stops only the focused pane's chat
    await paneOf('Bravo chat').locator('.composer textarea').fill('go B');
    await paneOf('Bravo chat').locator('.composer textarea').press('Enter');
    await expect.poll(() => eng.turns.length).toBe(1);
    await paneOf('Alpha chat').locator('.composer textarea').fill('go A');
    await paneOf('Alpha chat').locator('.composer textarea').press('Enter');
    await expect.poll(() => eng.turns.length).toBe(2);
    await expect.poll(() => paneOf('Alpha chat').locator('.dot.running').count()).toBe(1);
    await expect.poll(() => paneOf('Bravo chat').locator('.dot.running').count()).toBe(1);
    // Esc in the middle of a drag cancels the drag and stops nothing
    await dragTo('Alpha chat', paneOf('Bravo chat'), 0.5, 0.5, false);
    await preview.waitFor();
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'detached' });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(cards).toEqual([]);
    expect(await panes.count()).toBe(4);
    await paneOf('Alpha chat').locator('.composer textarea').click();
    await page.keyboard.press('Escape');
    await expect.poll(() => cards.length).toBe(1);
    await page.waitForTimeout(500);
    expect(cards.map((x) => x.body.kind)).toEqual(['stop']);
    expect(cards[0]!.url).toContain(`/api/sessions/${ids['Alpha chat']}/card`);
    const turnA = eng.turnsBy.find((t) => t.text === 'go A')!.session;
    expect(eng.interruptedIds).toEqual([turnA]);

    // 7. the bar between left and right: drag 100 px, a reload keeps all of it; the arrow key steps 5
    const bar = page.locator('[role=separator][aria-label="Resize panes"][aria-orientation=vertical]');
    expect(await bar.count()).toBe(1);
    await expect.poll(() => bar.getAttribute('aria-valuenow')).toBe('50');
    const aw = (await box(paneOf('Alpha chat'))).width;
    const bb = await box(bar);
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 4);
    await page.mouse.down();
    await page.mouse.move(bb.x + bb.width / 2 + 100, bb.y + bb.height / 4, { steps: 10 });
    await page.mouse.up();
    expect(Math.abs((await box(paneOf('Alpha chat'))).width - aw - 100)).toBeLessThanOrEqual(3);
    const widths = async () => [(await box(paneOf('Alpha chat'))).width, (await box(paneOf('Bravo chat'))).width];
    const w0 = await widths();
    const tabs0 = await Promise.all(['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat'].map(tabsOf));
    const focus0 = await focusedPane().getAttribute('aria-label');
    const streams0 = streams;
    await page.reload();
    await expect.poll(async () => panes.count()).toBe(4);
    await expect.poll(() => streams - streams0).toBe(1);   // the panes come from storage and may be drawn before the stream is asked for
    const w1 = await widths();
    expect(Math.abs(w1[0]! - w0[0]!)).toBeLessThanOrEqual(2);
    expect(Math.abs(w1[1]! - w0[1]!)).toBeLessThanOrEqual(2);
    expect(await Promise.all(['Alpha chat', 'Bravo chat', 'Charlie chat', 'Delta chat'].map(tabsOf))).toEqual(tabs0);
    expect(await focusedPane().getAttribute('aria-label')).toBe(focus0);
    const was = Number(await bar.getAttribute('aria-valuenow'));
    await bar.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => bar.getAttribute('aria-valuenow')).toBe(String(was + 5));

    // 8. closing the only tab of the bottom right pane: three panes, its neighbour grows and is focused
    const bh = (await box(paneOf('Bravo chat'))).height;
    await paneOf('Delta chat').getByRole('button', { name: 'Close tab Delta chat' }).click();
    await expect.poll(async () => panes.count()).toBe(3);
    expect((await box(paneOf('Bravo chat'))).height).toBeGreaterThan(bh * 1.5);
    await expect.poll(() => paneOf('Bravo chat').getAttribute('aria-label')).toMatch(/, focused$/);
    expect(await hash()).toContain(`s=${ids['Bravo chat']}`);

    // 9. a chat deleted while alone in a pane (Alpha, stopped above): after a reload the pane is gone and nothing is shown as an error; archiving goes the same way
    await call('DELETE', `/api/sessions/${ids['Alpha chat']}`);
    await page.reload();
    await expect.poll(async () => panes.count()).toBe(2);
    expect(await page.getByRole('tab', { name: 'Alpha chat', exact: true }).count()).toBe(0);
    await paneOf('Charlie chat').getByRole('button', { name: 'Close tab Charlie chat' }).click();
    await expect.poll(() => tabsOf('Echo chat')).toEqual(['Echo chat']);
    await call('POST', `/api/sessions/${ids['Echo chat']}/close`);
    await page.reload();
    await expect.poll(async () => panes.count()).toBe(1);
    expect(await tabsOf('Bravo chat')).toEqual(['Bravo chat']);
    await page.locator('.composer textarea').first().waitFor();
    expect(await page.locator('.toast').count()).toBe(0);    expect(errors).toEqual([]);
  }, T);
});
describe.skipIf(skip)('drag from the side list and from a search hit (W49 T5)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await Promise.race([srv?.close(), new Promise((r) => setTimeout(r, 5_000))]);
    store?.close();
    await cleanup();
  }, T);

  it('a row dragged to an edge splits, a hit dragged to a centre opens there, a short press only selects, and a chat is in one pane', async () => {
    store = openStore(':memory:');
    const eng = testEngine([]);
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: eng.makeEngine, machine: idleMachine,
    });
    const call = async (url: string, body: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return (await r.json()) as { id: string };
    };
    const cwd = tmpDir();
    const ids: Record<string, string> = {};
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat']) {
      const { id } = await call('/api/sessions', { cwd, engine: 'claude-sub' });
      await call(`/api/sessions/${id}/settings`, { title });
      ids[title] = id;
    }
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/search*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
      { sessionId: ids['Charlie chat'], seq: 1, ts: 1, who: 'you', title: 'Charlie chat', snippet: 'a word of charlie', at: 0 },
    ]) }));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = 's=${ids['Alpha chat']}&v=sessions'`);
    await page.reload();
    const list = page.getByRole('navigation', { name: 'Chats' });
    const item = (t: string) => list.locator('.item', { hasText: t });
    const panes = page.locator('section.pane');
    const paneOf = (title: string) => panes.filter({ has: page.getByRole('tab', { name: title, exact: true }) });
    const tabsOf = (title: string) => paneOf(title).locator('.ctabs [role=tab]').allInnerTexts();
    const box = async (l: Locator) => (await l.boundingBox())!;
    await panes.first().waitFor();
    const dragFrom = async (from: Locator, to: Locator, fx: number, fy: number) => {
      const s = await box(from);
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
      await page.mouse.down();
      const t = await box(to);
      await page.mouse.move(t.x + t.width * fx, t.y + t.height * fy, { steps: 10 });
      await page.mouse.up();
    };

    // 1. a press that moves less than 6 px only selects
    const bravo = item('Bravo chat');
    const b0 = await box(bravo);
    await page.mouse.move(b0.x + 20, b0.y + b0.height / 2);
    await page.mouse.down();
    await page.mouse.move(b0.x + 23, b0.y + b0.height / 2, { steps: 3 });
    await page.mouse.up();
    await expect.poll(() => tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Bravo chat']);
    expect(await panes.count()).toBe(1);

    // 2. a row dragged to the right edge: two panes, the chat in the new one, and in one pane only
    await dragFrom(item('Alpha chat'), page.locator('.panes'), 0.97, 0.5);   // already open: moves, not copies
    await expect.poll(async () => panes.count()).toBe(2);
    expect(await tabsOf('Alpha chat')).toEqual(['Alpha chat']);
    expect(await page.getByRole('tab', { name: 'Alpha chat', exact: true }).count()).toBe(1);
    expect(await page.getByRole('tab', { name: 'Bravo chat', exact: true }).count()).toBe(1);

    // 3. a chat in no pane, dragged to the bottom of a pane, makes a third pane with only that chat
    expect(await page.getByRole('tab', { name: 'Charlie chat', exact: true }).count()).toBe(0);
    await dragFrom(item('Charlie chat'), paneOf('Bravo chat'), 0.5, 0.95);
    await expect.poll(async () => panes.count()).toBe(3);
    expect(await tabsOf('Charlie chat')).toEqual(['Charlie chat']);
    expect(await page.getByRole('tab', { name: 'Charlie chat', exact: true }).count()).toBe(1);

    // 4. a search hit dragged to a pane centre opens its chat there, and the box closes
    await page.keyboard.press('Control+k');
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    await bar.getByRole('combobox', { name: 'Search' }).fill('charlie');
    const hit = bar.getByRole('option').filter({ hasText: 'a word of charlie' });
    await hit.waitFor();
    await dragFrom(hit, paneOf('Alpha chat'), 0.5, 0.5);
    await bar.waitFor({ state: 'hidden' });
    await expect.poll(() => tabsOf('Alpha chat')).toEqual(['Alpha chat', 'Charlie chat']);
    expect(await panes.count()).toBe(2);
    expect(await page.getByRole('tab', { name: 'Charlie chat', exact: true }).count()).toBe(1);
    expect(errors).toEqual([]);
  }, T);
});