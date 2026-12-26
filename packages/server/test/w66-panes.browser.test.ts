// W66: a chat dropped on another pane's tab strip joins its tabs; with more than one pane the others are dim, and the mouse brings focus and the text box.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { skipWelcome } from './browser-start.js';
import { PROBE, cleanup, idleMachine, tmpDir } from './http-helpers.js';
import { testEngine, type TestTurn } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;

describe.skipIf(skip)('panes and the mouse (W66)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => { await browser?.close(); await srv?.close(); store?.close(); await cleanup(); }, 60_000);

  it('dims, focuses under the mouse, and merges on the tab strip', { timeout: 180_000 }, async () => {
    store = openStore(':memory:');
    const script: TestTurn[] = [];
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE,
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' }, makeEngine: testEngine(script).makeEngine, machine: idleMachine,
    });
    const post = async (url: string, body: unknown) => (await fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).text();
    const cwd = tmpDir();
    const ids: Record<string, string> = {};
    for (const title of ['Alpha chat', 'Bravo chat', 'Gamma chat']) {
      const { id } = JSON.parse(await post('/api/sessions', { cwd, engine: 'claude-sub' })) as { id: string };
      await post(`/api/sessions/${id}/settings`, { title });
      ids[title] = id;
    }
    await post(`/api/sessions/${ids['Gamma chat']}/close`, {});   // archived
    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    await page.goto(srv.url);
    const list = page.getByRole('navigation', { name: 'Chats' });
    for (const t of ['Alpha chat', 'Bravo chat']) await list.locator('.item', { hasText: t }).click();

    const panes = page.locator('section.pane');
    const paneOf = (t: string) => panes.filter({ has: page.getByRole('tab', { name: t, exact: true }) });
    const tab = (t: string) => page.getByRole('tab', { name: t, exact: true });
    const drag = async (from: Locator, to: Locator, fx: number, fy: number) => {
      const s = (await from.boundingBox())!;
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
      await page.mouse.down();
      const t = (await to.boundingBox())!;
      await page.mouse.move(t.x + t.width * fx, t.y + t.height * fy, { steps: 10 });
      await page.mouse.up();
    };
    const over = async (t: string) => { const b = (await paneOf(t).boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 }); };
    const opacity = (t: string) => paneOf(t).evaluate((e) => Number((globalThis as unknown as { getComputedStyle(x: unknown): { opacity: string } }).getComputedStyle(e).opacity));
    const typesIn = (t: string) => paneOf(t).getByRole('textbox', { name: 'Message' });

    await drag(tab('Bravo chat'), panes.first(), 0.97, 0.5);
    await expect.poll(() => panes.count()).toBe(2);

    for (const [on, off] of [['Alpha chat', 'Bravo chat'], ['Bravo chat', 'Alpha chat']] as const) {
      await over(on);
      await expect.poll(() => opacity(on)).toBe(1);
      await expect.poll(() => opacity(off)).toBeLessThan(0.9);
      await page.keyboard.type('hi');
      expect(await typesIn(on).inputValue()).toBe('hi');
      if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, `panes-${on.split(' ')[0]}.png`) }); }
    }
    expect(await typesIn('Alpha chat').inputValue()).toBe('hi');   // the draft of the pane one left is kept, and got nothing more

    // a field that is being typed in keeps the keyboard
    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog').locator('input').first();
    await search.waitFor();
    await over('Alpha chat');
    await page.keyboard.type('zz');
    expect(await search.inputValue()).toBe('zz');
    await page.keyboard.press('Escape');
    await search.waitFor({ state: 'detached' });

    // the search closes over the other pane while the mouse rests there: the keyboard stays, until the mouse really moves
    await over('Bravo chat');
    await over('Alpha chat');
    await page.keyboard.press('Control+k');
    await search.waitFor();
    await over('Bravo chat');
    await page.keyboard.press('Escape');
    await search.waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    await page.keyboard.type('yy');
    expect(await typesIn('Alpha chat').inputValue()).toContain('yy');
    const rest = (await paneOf('Bravo chat').boundingBox())!;
    await page.mouse.move(rest.x + rest.width / 2 + 4, rest.y + rest.height / 2);
    await page.keyboard.type('ww');
    expect(await typesIn('Bravo chat').inputValue()).toContain('ww');

    // the mouse does not take the keyboard from a question's button, and a pane with a question is not dim
    script.push({ tools: [{ tool: 'Bash', input: { command: 'rm -rf build' }, approve: true }] });   // only scripted, never run
    await post(`/api/sessions/${ids['Bravo chat']}/message`, { text: 'go' });
    const allow = paneOf('Bravo chat').locator('.qcard .btns button').first();
    await allow.focus();
    await over('Alpha chat');
    expect(await allow.evaluate((e) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === e)).toBe(true);
    await tab('Alpha chat').click();
    await expect.poll(() => opacity('Bravo chat')).toBe(1);
    await allow.click();
    await paneOf('Bravo chat').locator('.qcard').waitFor({ state: 'detached' });

    // an archived chat being read has no tab: the mouse over the other pane does not put it away
    await tab('Alpha chat').click();
    await list.getByText(/^Archived \(/).click();
    await list.locator('.item', { hasText: 'Gamma chat' }).click();
    await expect.poll(() => page.evaluate('location.hash')).toContain(ids['Gamma chat']);
    await over('Bravo chat');
    await page.waitForTimeout(300);
    expect(await page.evaluate('location.hash')).toContain(ids['Gamma chat']);
    await tab('Alpha chat').click();

    // the owner's two pictures: from side by side to two tabs, by a drop on the strip, even at its far right end
    await drag(tab('Bravo chat'), paneOf('Alpha chat').locator('.ctabs'), 0.97, 0.5);
    await expect.poll(() => panes.count()).toBe(1);
    expect(await page.locator('.ctabs [role=tab]').allInnerTexts()).toEqual(['Alpha chat', 'Bravo chat']);
    await expect.poll(() => opacity('Bravo chat')).toBe(1);
  });
});
