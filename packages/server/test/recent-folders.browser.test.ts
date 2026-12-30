// W46 T4: the Recent folders menu by New chat, and Playbooks and Memory with no chat open. Headless Chromium, a real server (no engine starts).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const GOOD = '---\nreins: 1\nname: bakehouse\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';

describe.skipIf(skip)('recent folders (W46 T4)', () => {
  let browser: Browser | undefined;
  const servers: Array<{ srv: Server; store: Store }> = [];
  afterAll(async () => {
    await browser?.close();
    for (const s of servers) { await s.srv.close(); s.store.close(); }
    await cleanup();
  }, T);

  const boot = async () => {
    const store = openStore(':memory:');
    const srv = await startServer({ store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, makeEngine: () => { throw new Error('this test starts no run'); } });
    servers.push({ srv, store });
    const api = async (url: string, body: unknown = {}) => {
      const r = await fetch(new URL(url, srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true);
      return await r.json() as { id: string };
    };
    const chat = async (cwd: string, title: string) => { const { id } = await api('/api/sessions', { cwd, engine: 'claude-sub' }); await api(`/api/sessions/${id}/settings`, { title }); return id; };
    return { srv, api, chat };
  };
  const open = async (srv: Server, hash: string) => {
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(15_000);
    const posts: string[] = [], writes: string[] = [], errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (r.method() === 'POST' && u.pathname === '/api/sessions') posts.push(r.postData() ?? '');
      if (r.method() !== 'GET' && (u.pathname.startsWith('/api/memory') || u.pathname === '/api/check')) writes.push(`${r.method()} ${u.pathname}`);
    });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = '${hash}'`);
    await page.reload();
    return { page, posts, writes, errors };
  };

  it('the menu lists the folders, Playbooks picks a folder with no chat open', async () => {
    const { srv, api, chat } = await boot();
    const A = tmpDir(), B = tmpDir();
    await chat(A, 'Alpha chat');
    await new Promise((r) => setTimeout(r, 20));
    const bId = await chat(B, 'Bravo chat');
    const proj = path.join(B, '.reins', 'workflows');
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(proj, 'bakehouse.reins.md'), GOOD);
    void api;

    const { page, posts, errors } = await open(srv, 'v=sessions');
    const strip = page.getByRole('tablist', { name: 'Open chats' });
    const names = () => strip.getByRole('tab').allInnerTexts();
    await page.locator('.item', { hasText: 'Alpha chat' }).click();
    await expect.poll(names).toEqual(['Alpha chat']);

    // 1. B (newer) first, then A, then Choose another folder
    await page.getByRole('button', { name: 'Recent folders', exact: true }).click();
    const items = page.getByRole('menuitem');
    await expect.poll(async () => (await items.allInnerTexts()).map((t) => t.split('\n')[0]!.trim())).toEqual([path.basename(B), path.basename(A), 'Chat without a project', 'Choose another folder', 'Start page']);
    // 2. pick A: one new chat in A, a new tab
    await items.nth(1).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(JSON.parse(posts[0]!).cwd).toBe(A);
    await expect.poll(async () => (await names()).length).toBe(2);
    // the per-folder + still works
    await page.getByRole('button', { name: `New chat in ${path.basename(A)}` }).click();
    await expect.poll(() => posts.length).toBe(2);
    await expect.poll(async () => (await names()).length).toBe(3);

    // 3. close every tab, go to Playbooks: the folders show; pick B: its newest chat is selected and the list shows
    for (let n = (await names()).length; n > 0; n--) await strip.getByRole('tab').first().click({ button: 'middle' });
    await expect.poll(names).toEqual([]);
    const before = posts.length;
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.getByText('Pick a folder to see its playbooks.').waitFor();
    await page.locator('.page button.ropen', { hasText: path.basename(A) }).waitFor();   // the page's own list, not the sidebar's folder heads
    await page.locator('.page button.ropen', { hasText: path.basename(B) }).click();
    await page.waitForURL(/s=/);
    expect(posts.length).toBe(before);   // B has chats: none is started
    expect(page.url()).toContain(`s=${bId}`);
    await page.getByRole('complementary', { name: 'Playbooks' }).waitFor();
    await page.getByText('bakehouse').first().waitFor();
    expect(errors).toEqual([]);
  }, T);

  it('the menu is as wide as its words: every row is one line, and only a very long name is cut', async () => {
    const { srv, chat } = await boot();
    const long = path.join(tmpDir(), 'a-project-folder-with-a-name-far-too-long-for-any-menu-to-show'), short = path.join(tmpDir(), 'DuckPrep-server');
    for (const dir of [long, short]) { fs.mkdirSync(dir); await chat(dir, 'A chat'); }
    const { page, errors } = await open(srv, 'v=sessions');
    for (const width of [1280, 1536]) {   // the two text sizes (tokens.css)
      await page.setViewportSize({ width, height: 800 });
      await page.getByRole('button', { name: 'Recent folders', exact: true }).click();
      const rows = await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((b) => {
        const name = b.querySelector('span'), line = parseFloat(getComputedStyle(b).lineHeight);
        return { name: name.textContent, cut: name.scrollWidth > name.clientWidth, oneLine: [...b.children].every((c) => c.getBoundingClientRect().height < line * 1.5), title: b.getAttribute('title') };
      })`) as Array<{ name: string; cut: boolean; oneLine: boolean; title: string | null }>;
      expect(rows.map((r) => r.name).sort()).toEqual([path.basename(long), path.basename(short), 'Chat without a project', 'Choose another folder', 'Start page'].sort());
      expect(rows.filter((r) => !r.oneLine)).toEqual([]);
      expect(rows.filter((r) => r.cut).map((r) => r.title)).toEqual([long]);   // its whole path is the tooltip
      await page.keyboard.press('Escape');
    }
    expect(errors).toEqual([]);
  }, T);

  it('with no folders Playbooks and Memory say so; Memory picks a folder with no live chat and writes nothing', async () => {
    const { srv, api } = await boot();
    const { page, writes, posts } = await open(srv, 'v=playbooks');
    await page.getByText('No folders yet.').waitFor();
    await page.getByRole('button', { name: 'Open a project folder' }).waitFor();
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByText('No folders yet.').waitFor();

    const C = tmpDir();
    const { id } = await api('/api/sessions', { cwd: C, engine: 'claude-sub' });
    await api(`/api/sessions/${id}/close`);   // archived: no live chat is left
    await page.reload();
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByText('Pick a folder to see what Reins remembers there.').waitFor();
    await page.getByRole('button', { name: new RegExp(`^${path.basename(C)}`) }).click();
    await expect.poll(() => posts.length).toBe(1);   // no live chat: one is started
    await page.getByRole('heading', { name: /memory|remember/i }).first().waitFor();
    expect(writes).toEqual([]);
  }, T);
});
