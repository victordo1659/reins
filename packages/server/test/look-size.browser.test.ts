// W57 T2: Settings > Appearance, and the text size. The size is a zoom on the page root, so whatever places something by a rect or a pointer
// event is checked here at Small and Big with a real mouse in headless Chromium. Build first. No engine starts.
// SHOTS=1 also saves pictures of Chat, Settings and the canvas under docs/plan/w57-shots.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { openSetting, skipWelcome, toChat } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup, idleMachine } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const OUT = fileURLToPath(new URL('../../../docs/plan/w57-shots/', import.meta.url));
const T = 300_000;
const W = 15_000;
const NAME = 'upload-retry';
const SIZES = [['small', 0.9], ['big', 1.15]] as const;

const box = async (l: Locator) => (await l.boundingBox())!;
const mid = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const near = (got: number, want: number, what: string, tol = 2) => expect(Math.abs(got - want), `${what}: ${got} is not ${want}`).toBeLessThanOrEqual(tol);

describe.skipIf(skip)('W57 T2 look and size', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  const ids: string[] = [];
  const errors: string[] = [];

  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  const boot = async () => {
    if (srv) return;
    const cwd = tmpDir();
    const dir = path.join(cwd, '.reins', 'workflows');
    fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true });
    for (const f of [`${NAME}.reins.md`, 'blocks/review-pass.reins.md']) fs.writeFileSync(path.join(dir, f), fs.readFileSync(fileURLToPath(new URL(`../../../examples/${f}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n'));
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine, pickFolder: async () => '',
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' },
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    for (const title of ['Alpha chat', 'Bravo chat', 'Charlie chat']) {
      const call = async (url: string, body: unknown) => (await (await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()) as { id: string };
      const { id } = await call('/api/sessions', { cwd, engine: 'claude-sub' });
      await call(`/api/sessions/${id}/settings`, { title });
      store.appendLog(id, { type: 'message', data: { role: 'user', text: 'Make the upload retry' } });
      store.appendLog(id, { type: 'engine', data: { type: 'text', text: 'The upload retries three times now, with a short wait between tries.\n\n- `upload.mjs` holds the loop\n- the test covers a failing second try' } });
      store.appendLog(id, { type: 'turn_ended', data: { cost: 0.02 } });
      ids.push(id);
    }
    browser = await chromium.launch();
  };

  const open = async (size: string | undefined, width = 1600, scheme: 'dark' | 'light' = 'dark'): Promise<Page> => {
    const context = await browser!.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: 'reduce' });
    if (size) await context.addInitScript(`localStorage.setItem('reins-size', '${size}')`);
    const page = await context.newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv!.url);
    await page.evaluate(`location.hash = 's=${ids[0]}&v=sessions'`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    return page;
  };
  const rootZoom = (p: Page) => p.evaluate('getComputedStyle(document.documentElement).zoom') as Promise<string>;
  const themeOf = (p: Page) => p.evaluate('document.documentElement.dataset.theme') as Promise<string>;
  const canvas = async (page: Page) => {
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${NAME}$`) }) }).click();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.waitForTimeout(500);
  };
  const drag = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }, up = true) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    if (up) await page.mouse.up();
  };

  it('has a section for the theme and the text size, and keeps both', async () => {
    await boot();
    const page = await open(undefined);
    await openSetting(page, 'Appearance');
    const theme = page.getByRole('group', { name: 'Theme' });
    const size = page.getByRole('group', { name: 'Text size' });
    const pressed = (g: Locator) => g.locator('button[aria-pressed="true"]').innerText();
    expect([await pressed(theme), await pressed(size), await themeOf(page), await rootZoom(page)]).toEqual(['Dark', 'Normal', 'dark', '1']);

    await size.getByRole('button', { name: 'Big', exact: true }).click();
    expect([await pressed(size), await rootZoom(page)]).toEqual(['Big', '1.15']);
    await theme.getByRole('button', { name: 'Same as Windows', exact: true }).click();
    expect(await themeOf(page)).toBe('dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => themeOf(page)).toBe('light');
    // the sun and moon button shows what is on screen, and picks the opposite as a fixed choice
    await page.getByRole('button', { name: 'Use the dark theme', exact: true }).first().click();
    expect([await themeOf(page), await pressed(theme)]).toEqual(['dark', 'Dark']);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(200);
    expect(await themeOf(page)).toBe('dark');

    await theme.getByRole('button', { name: 'Light', exact: true }).click();
    await page.reload();
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    expect([await themeOf(page), await rootZoom(page)]).toEqual(['light', '1.15']);
    await page.context().close();
    expect(errors).toEqual([]);
  }, T);

  it.each(SIZES)('at %s, menus, lists, grips, tabs and the canvas follow the pointer', async (name, z) => {
    await boot();
    const page = await open(name);
    expect(await rootZoom(page)).toBe(String(z));
    const chats = page.getByRole('navigation', { name: 'Chats' });
    const item = (t: string) => chats.locator('.item', { hasText: t });

    // a right-click menu opens at the pointer
    const row = await box(item('Bravo chat'));
    const point = { x: row.x + 40, y: row.y + row.height / 2 };
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.locator('.sx-menu');
    await menu.waitFor();
    near((await box(menu)).x, point.x, 'menu x');
    near((await box(menu)).y, point.y, 'menu y');
    await page.keyboard.press('Escape');

    // from the keyboard it sits at the row's bottom left
    await item('Bravo chat').focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    const at = await box(menu), r = await box(item('Bravo chat').locator('xpath=..'));
    near(at.x, r.x, 'keyboard menu x', 12);
    near(at.y, r.y + r.height, 'keyboard menu y', 12);
    await page.keyboard.press('Escape');

    // the side grip follows the pointer
    const grip = page.getByRole('separator', { name: 'Resize side panel' });
    const before = (await box(chats)).width;
    const g = await box(grip);
    await drag(page, { x: g.x + g.width / 2, y: g.y + 200 }, { x: g.x + g.width / 2 + 60, y: g.y + 200 });
    near((await box(chats)).width, before + 60, 'side width');

    // a dragged tab: the ghost is by the pointer, and it drops where the pointer is
    for (const t of ['Alpha chat', 'Bravo chat', 'Charlie chat']) await item(t).click();
    const tab = (t: string) => page.getByRole('tab', { name: t, exact: true });
    const panes = page.locator('section.pane');
    const paneOf = (t: string) => panes.filter({ has: tab(t) });
    const root = await box(page.locator('.panes'));
    const edge = { x: root.x + root.width * 0.97, y: root.y + root.height / 2 };
    await drag(page, mid(await box(tab('Bravo chat'))), edge, false);
    near((await box(page.locator('.pane-drag'))).x, edge.x + 12 * z, 'ghost x');
    near((await box(page.locator('.pane-drag'))).y, edge.y + 12 * z, 'ghost y');
    await page.mouse.up();
    await expect.poll(() => panes.count()).toBe(2);
    const right = await box(paneOf('Bravo chat'));
    const into = { x: right.x + right.width * 0.4, y: right.y + right.height * 0.5 };
    await drag(page, mid(await box(tab('Charlie chat'))), into, false);
    near((await box(page.locator('.drop-preview'))).x, right.x, 'preview x', 4);
    near((await box(page.locator('.drop-preview'))).width, right.width, 'preview width', 4);
    await page.mouse.up();
    await expect.poll(() => paneOf('Bravo chat').locator('.ctabs [role=tab]').allInnerTexts()).toEqual(['Bravo chat', 'Charlie chat']);

    // the bar between the panes follows the pointer
    const bar = page.locator('[role=separator][aria-label="Resize panes"]');
    const wide = (await box(paneOf('Alpha chat'))).width;
    const b = mid(await box(bar));
    await drag(page, b, { x: b.x + 60, y: b.y });
    near((await box(paneOf('Alpha chat'))).width, wide + 60, 'pane width', 3);

    // the canvas: a block and the camera follow the pointer, the wheel keeps the point under it, the menu opens at it
    await canvas(page);
    const blk = (id: string) => page.locator(`.blk[data-id="${id}"]`);
    const view = page.getByRole('region', { name: 'Workspace' });
    await page.getByRole('button', { name: 'Fit view' }).click();
    const verify = (await page.locator('.blk[data-family="verify"]').first().getAttribute('data-id'))!;
    // a wire dropped on a block: that port already goes on, so the note says why
    await drag(page, mid(await box(blk(verify).locator('.cv-port[data-port="fail"]'))), mid(await box(blk('playbook-1'))));
    await expect.poll(() => page.locator('.note[role="status"]').innerText()).toMatch(/already has a wire/);
    await page.keyboard.press('Escape');

    // the canvas can still fold again after the drag above: measure once the block holds still
    let was = await box(blk('implement'));
    await expect.poll(async () => { const p = was; await page.waitForTimeout(300); was = await box(blk('implement')); return Math.abs(was.x - p.x) + Math.abs(was.y - p.y); }, { timeout: W }).toBeLessThan(0.5);
    await drag(page, mid(was), { x: mid(was).x + 90, y: mid(was).y + 30 });
    await page.waitForTimeout(500);   // the picked block is read again: it stays where it was dropped (W64)
    near((await box(blk('implement'))).x, was.x + 90, 'block x');
    near((await box(blk('implement'))).y, was.y + 30, 'block y');

    await page.waitForTimeout(600);   // the picked block opens the inspector and its canvas settles
    const held = await box(blk('implement'));
    await page.mouse.move(mid(held).x, mid(held).y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -40);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await box(blk('implement'))).width).toBeGreaterThan(held.width * 1.2);
    near(mid(await box(blk('implement'))).x, mid(held).x, 'wheel x', 3);
    near(mid(await box(blk('implement'))).y, mid(held).y, 'wheel y', 3);
    await page.waitForTimeout(400);   // the camera is saved 250 ms after the last wheel step

    // a spot of the canvas with nothing on it: where the camera puts the blocks is not fixed, and a drag on a block moves the block
    const v = await box(view);
    const free = await page.evaluate(`(() => {
      const empty = (x, y) => { const e = document.elementFromPoint(x, y); return !!e?.closest('.sx-view') && !e.closest('.cv-node, [data-link], button, input, .sx-zoom, .note'); };
      for (let y = ${v.y + 30}; y < ${v.y + v.height - 60}; y += 20) for (let x = ${v.x + 30}; x < ${v.x + v.width - 60}; x += 20)
        if (empty(x, y) && empty(x + 20, y + 20)) return { x, y };
    })()`) as { x: number; y: number };
    expect(free, 'an empty spot of the canvas').toBeTruthy();
    const from = await box(blk('implement'));
    await drag(page, free, { x: free.x + 40, y: free.y + 20 });
    near((await box(blk('implement'))).x, from.x + 40, 'pan x');
    near((await box(blk('implement'))).y, from.y + 20, 'pan y');
    await page.mouse.click(free.x + 20, free.y + 20, { button: 'right' });
    await menu.waitFor();
    // the free spot can be near an edge of the canvas, where the menu is moved inside
    const surface = '../../app/src/surface.js';   // by name: the file needs the DOM types, which the server's tests do not have
    const { placeMenu } = await import(/* @vite-ignore */ surface);
    const m = await box(menu), put = placeMenu({ x: free.x + 20 - v.x, y: free.y + 20 - v.y }, { w: m.width, h: m.height }, { w: v.width, h: v.height });
    near(m.x, v.x + put.x, 'canvas menu x');
    near(m.y, v.y + put.y, 'canvas menu y');
    await page.keyboard.press('Escape');

    // a dropdown sits under its button
    await page.getByRole('button', { name: 'Fit view' }).click();
    await blk('implement').click();
    const who = page.getByRole('combobox', { name: 'Who does it' });
    await who.click();
    const list = page.locator('.dd-menu');
    await list.waitFor();
    const btn = await box(who), l = await box(list);
    near(l.x, btn.x, 'list x');
    if (l.y > btn.y) near(l.y, btn.y + btn.height + 4 * z, 'list y');
    else near(l.y + l.height, btn.y - 4 * z, 'list bottom');
    await page.context().close();
    expect(errors).toEqual([]);
  }, T);

  it.each(SIZES)('at %s, a press on the chat\'s scroll bar still counts as the person\'s own move', async (name) => {
    await boot();
    const long = (await (await fetch(new URL('/api/sessions', srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) })).json()) as { id: string };
    for (let i = 0; i < 30; i++) {
      store!.appendLog(long.id, { type: 'message', data: { role: 'user', text: `question number ${i}` } });
      store!.appendLog(long.id, { type: 'engine', data: { type: 'text', text: `answer number ${i}` } });
      store!.appendLog(long.id, { type: 'turn_ended', data: { cost: 0 } });
    }
    // headless hides scroll bars, and this is about pressing one
    const bars = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      const context = await bars.newContext({ viewport: { width: 1600, height: 900 } });
      await context.addInitScript(`localStorage.setItem('reins-size', '${name}')`);
      const page = await context.newPage();
      await skipWelcome(page);
      page.setDefaultTimeout(W);
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = 's=${long.id}&v=sessions'`);
      await page.reload();
      const feed = page.locator('.sx-feed');
      await page.locator('.msg.user').last().waitFor();
      const gap = () => feed.evaluate((e: any) => e.scrollHeight - e.scrollTop - e.clientHeight);
      await expect.poll(gap).toBeLessThan(2);
      const f = await box(feed);
      await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
      await page.mouse.wheel(0, -600);
      await expect.poll(gap).toBeGreaterThan(200);
      await page.mouse.click(f.x + f.width - 4, f.y + 30);   // the track above the thumb
      await page.waitForTimeout(500);
      await feed.evaluate((e: any) => { e.scrollTop = e.scrollHeight - e.clientHeight - 20; });
      await expect.poll(gap).toBeLessThan(2);   // their own move down, near the end: live again
    } finally {
      await bars.close();
    }
  }, T);

  it.each(SIZES)('at %s, the page has no scroll bar of its own at 900 and 1600 px', async (name) => {
    await boot();
    for (const width of [900, 1600]) {
      const page = await open(name, width);
      const fits = async (where: string) => {
        const [sw, cw, sh, ch] = await page.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth, document.documentElement.scrollHeight, document.documentElement.clientHeight]') as number[];
        expect([sw! <= cw!, sh! <= ch!], `${where} at ${width}: ${sw}x${sh} in ${cw}x${ch}`).toEqual([true, true]);
        const shell = await box(page.locator('.shell'));
        near(shell.width, width, `${where} width`);
        near(shell.height, 900, `${where} height`);
      };
      const shot = async (what: string) => {
        if (!process.env.SHOTS) return;
        fs.mkdirSync(OUT, { recursive: true });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(OUT, `${what}-${name}-${width}.png`) });
      };
      await toChat(page);   // the chat keeps its open tab, and another test may have left it on Playbook
      await page.locator('.msg.user').first().waitFor();
      await fits('chat');
      await shot('chat');
      await openSetting(page, 'Appearance');
      await fits('settings');
      await shot('settings');
      await canvas(page);
      await fits('canvas');
      await shot('canvas');
      await page.context().close();
    }
    expect(errors).toEqual([]);
  }, T);

  it('at 900 px a provider that is not logged in does not push the page sideways (W57 T5)', async () => {
    await boot();
    const env = { ...process.env };
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    delete env.ANTHROPIC_API_KEY;
    const bare = openStore(':memory:');
    const out = await startServer({ store: bare, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine, pickFolder: async () => '', env, makeEngine: () => { throw new Error('this test starts no run'); } });
    try {
      const made = (await (await fetch(new URL('/api/sessions', out.url), { method: 'POST', headers: { Authorization: `Bearer ${out.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) })).json()) as { id: string };
      const context = await browser!.newContext({ viewport: { width: 900, height: 900 } });
      const page = await context.newPage();
      await skipWelcome(page);
      page.setDefaultTimeout(W);
      await page.goto(out.url);
      await page.evaluate(`location.hash = 's=${made.id}&v=sessions'`);
      await page.reload();
      const warning = page.locator('.statusbar [role="alert"]');
      await warning.getByRole('button', { name: 'Log in', exact: true }).waitFor();
      expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(900);
      const button = await box(warning.getByRole('button', { name: 'Log in', exact: true }));
      expect(button.x + button.width).toBeLessThanOrEqual(900); // cut in the words, never in the button
      expect(await warning.locator('.words').evaluate((e: any) => [e.ownerDocument.defaultView.getComputedStyle(e).textOverflow,e.title === e.textContent])).toEqual(['ellipsis', true]);
      await context.close();
    } finally {
      await out.close();
      bare.close();
    }
  }, T);
});
