// W57 T3: a chat on screen says "needs you" once, in its sidebar row. Headless Chromium against a real server and the fake model. No window, the folder picker is stubbed.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { skipWelcome, toChat, toPlaybook } from './browser-start.js';
import { browserLoop, cleanup } from './browser-loop.js';
import type { LoopTurn } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;

/** The words on screen that say the person is waited for, each as "where: words". Words kept for screen readers only (a 1 px box) are not on screen. */
const WAITING = `(() => {
  const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!/needs you|waiting for you|your answer/i.test(n.textContent)) continue;
    const el = n.parentElement;
    if (!el.checkVisibility({ visibilityProperty: true })) continue;
    let hidden = false;
    for (let e = el; e && e !== document.body; e = e.parentElement) { const r = e.getBoundingClientRect(); if (r.width <= 1 && r.height <= 1 && getComputedStyle(e).position === 'absolute') hidden = true; }
    if (!hidden) out.push((el.closest('nav[aria-label="Chats"]') ? 'sidebar: ' : 'elsewhere: ') + n.textContent.trim());
  }
  return out;
})()`;

const FLOW = '---\nreins: 1\nname: held\nbudget: { turns: 10, minutes: 30, usd: 4.00 }\nalways: []\n---\n\n## phase plan\n> Plan it.\n\n## gate\nuntil: you approve\n';

describe.skipIf(skip)('needs you, inside the chat (W57 T3)', () => {
  let browser: Browser | undefined;
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const close of closers.splice(0)) await close(); await cleanup(); }, T);
  afterAll(async () => { await browser?.close(); }, T);

  const boot = async (turns: LoopTurn[]) => {
    const folders: string[] = [];
    const w = await browserLoop(turns, { server: { appDir: APP, pickFolder: async () => folders.shift() ?? null } });
    folders.push(w.cwd);
    closers.push(w.close);
    w.store.putSetting('learn.on', false);
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const post = async (route: string, body: unknown) => {
      const res = await fetch(new URL(route, w.srv.url), { method: 'POST', headers: { Authorization: `Bearer ${w.srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(res.ok).toBe(true);
      return res.json() as Promise<{ id: string }>;
    };
    const rail = page.getByRole('navigation', { name: 'Chats' });
    const nowStatus = page.locator('.sx-nowbar [role="status"]');
    const saidOnce = () => page.locator('main.chat [role="status"]', { hasText: 'Waiting for your answer' }).count();
    return { w, page, errors, post, rail, nowStatus, saidOnce, runline: page.locator('.runline') };
  };

  it('a plain turn with a question: one mark in the sidebar, the card, Stop and Go to the question', async () => {
    const { w, page, errors, post, rail, nowStatus, saidOnce, runline } = await boot([{ tools: [{ name: shellToolName(process.platform), input: { command: 'node -e 0' } }], text: 'done' }]);
    const other = await post('/api/sessions', { cwd: w.cwd, engine: w.engine });
    const chat = await post('/api/sessions', { cwd: w.cwd, engine: w.engine });
    await post(`/api/sessions/${chat.id}/message`, { text: 'go' });
    await page.goto(w.srv.url);
    await rail.locator('button.item', { hasText: 'Needs you' }).click();
    const card = page.getByRole('region', { name: 'tool question' });
    await card.waitFor();
    await rail.getByText('Needs you').waitFor();

    await expect.poll(() => page.evaluate(WAITING)).toEqual(['sidebar: Needs you']);
    expect(await nowStatus.innerText()).toBe('Waiting for your answer');
    expect(await saidOnce()).toBe(1);
    expect(await page.locator('.sx-working').count()).toBe(0);
    const front = page.locator(`#ctab-${chat.id}`);
    expect(await front.locator('.dot.waiting').count()).toBe(0);
    expect(await front.getAttribute('title')).not.toContain('waiting');

    await runline.getByRole('button', { name: 'Go to the question', exact: true }).click();
    await expect.poll(() => page.evaluate('!!document.activeElement?.closest(".log [data-qid]")')).toBe(true);

    // another chat in front: the waiting one keeps its mark on its tab
    await rail.locator('button.item').filter({ hasNotText: 'Needs you' }).first().click();
    await page.locator(`#ctab-${other.id}[aria-selected="true"]`).waitFor();
    await front.locator('.dot.waiting').waitFor();
    expect(await front.getAttribute('title')).toContain('(waiting)');

    await front.click();
    await card.waitFor();
    await runline.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => rail.getByText('Needs you').count()).toBe(0);
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);

  it('Changes or a file open over the chat: the status bar, the Inbox count and the tab still say it waits', async () => {
    const { w, page, errors, post, rail } = await boot([{ tools: [{ name: shellToolName(process.platform), input: { command: 'node -e 0' } }], text: 'done' }]);
    fs.writeFileSync(path.join(w.cwd, 'note.txt'), 'words\n');
    const chat = await post('/api/sessions', { cwd: w.cwd, engine: w.engine });
    await post(`/api/sessions/${chat.id}/message`, { text: 'go' });
    await page.goto(w.srv.url);
    await rail.locator('button.item', { hasText: 'Needs you' }).click();
    await page.getByRole('region', { name: 'tool question' }).waitFor();
    const badge = () => page.getByRole('navigation', { name: 'Views' }).locator('button', { hasText: 'Inbox' }).locator('.badge').count();
    const front = page.locator(`#ctab-${chat.id}`);
    await expect.poll(badge).toBe(0);
    for (const view of ['c=folder', 'f=note.txt']) {
      await page.evaluate(`location.hash = 's=${chat.id}&v=sessions&${view}'`);
      await page.reload();
      await page.getByRole('button', { name: /^Back( to chat)?$/ }).waitFor();
      await rail.getByText('Needs you').waitFor();
      await expect.poll(() => page.locator('.statusbar').innerText()).toMatch(/waiting for you/i);
      await expect.poll(badge).toBe(1);
      if (await front.count()) {
        expect(await front.locator('.dot.waiting').count()).toBe(1);
        expect(await front.getAttribute('title')).toContain('(waiting)');
      }
    }
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);

  it('a playbook at its gate: the Chat tab names the step, the Playbook tab still says it waits', async () => {
    const { w, page, errors, rail, nowStatus, saidOnce, runline } = await boot([{ on: 'Plan it.', text: 'ONE' }]);
    fs.mkdirSync(path.join(w.cwd, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(w.cwd, '.reins', 'workflows', 'held.reins.md'), FLOW);
    await page.goto(w.srv.url);
    await rail.waitFor();
    await page.keyboard.press('ControlOrMeta+O');
    await rail.getByText(path.basename(w.cwd)).waitFor();
    await toPlaybook(page);
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^held$/ }) }).click();
    await page.getByRole('button', { name: 'Run held', exact: true }).click();
    await toChat(page);
    await page.getByRole('region', { name: 'trust question' }).getByRole('button', { name: 'Trust', exact: true }).click();
    await page.getByRole('region', { name: 'gate question' }).waitFor();

    await expect.poll(() => page.evaluate(WAITING)).toEqual(['sidebar: Needs you']);
    expect(await nowStatus.innerText()).toBe('Waiting for your answer');
    expect(await saidOnce()).toBe(1);
    expect(await runline.locator('.what b').innerText()).toBe('gate-1');
    const head = page.getByRole('button', { name: /^Step wait until \(gate-1\) · waiting for you/ }); // the name keeps the words
    await head.waitFor();
    expect(await head.locator('.sx-kstate').textContent()).toBe('');
    expect(await page.locator('.strip-chip[data-source="playbook"] .strip-state').innerText()).toBe('waiting');
    await runline.getByRole('button', { name: 'Go to the question', exact: true }).waitFor();

    await toPlaybook(page);
    await runline.getByText('Waiting for you · gate question').waitFor();
    await runline.getByRole('button', { name: 'Go to the question', exact: true }).click();
    await page.getByRole('region', { name: 'gate question' }).waitFor();
    expect(errors).toEqual([]);
    await page.context().close();
  }, T);
});
