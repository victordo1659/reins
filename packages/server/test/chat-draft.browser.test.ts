// W5 V1c (spec 13.3, 9.1), changed by W6-U: Save as playbook from a kept job card opens a chat draft in the editor over the Playbooks rail (untick a message, Approve writes the file).
// Headless Chromium, the built app, a real server, the fake engine and the fake memory backend.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { parseWorkflow } from '@reins/core';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup } from './helpers.js';
import { PROBE, tmpDir, request, cleanup, idleMachine } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1c/', import.meta.url)));
const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const T = 180_000;
const W = 15_000;
const ANSWER = 'Fixed the discount in cart.js.\n\nThe total now takes ten percent off. Remember that discounts apply before tax.';
const HEAD = 'Draft playbook . from a chat . 2 messages . 2 files changed . check passed';

describe.skipIf(skip)('chat drafts (W5 9.1, 9.2)', () => {
  const closers: Array<() => Promise<unknown> | unknown> = [];
  afterAll(async () => {
    for (const f of closers.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
    await cleanup();
  }, T);

  /** A server with the fake memory, a chat on a folder with a test script, and two finished jobs ('fix the discount' and 'tweak it'), the second one Kept. */
  async function world(tag: string, o: { auto?: boolean } = {}) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const fake = fakeSetup([TURNS, TURNS], 10, {
      when: [{ has: 'fix the discount', write: { file: 'cart.js', text: 'export const total = (a) => a * 0.9;\n' } }, { has: 'tweak it', write: { file: 'tweak.txt', text: 'x\n' }, text: ANSWER }],
    });
    const dir = fake.dir;
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'node -e 0' } }));
    const mem = fakeMemory();
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine, memory: mem.factory, ...(o.auto ? { autoMemory: true } : {}),
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const browser = await chromium.launch();
    closers.push(async () => { await browser.close(); await srv.close(); store.close(); fs.rmSync(fake.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const id = (await request(srv, 'POST', '/api/sessions', { body: { cwd: dir } })).json.id as string;
    expect((await request(srv, 'PUT', '/api/check', { body: { cwd: dir, command: 'npm test' } })).status).toBe(200);
    // the automatic suggestion lane runs only with auto memory on; no wait after a job
    if (o.auto) expect((await request(srv, 'PUT', '/api/memory/settings', { body: { key: 'memory.autoWaitMs', value: 0 } })).status).toBe(200);
    const page: Page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const shot = (n: string) => page.screenshot({ path: path.join(SHOTS, `chat-draft-${tag}-${n}.png`) });
    const gotoChat = async () => {
      if (page.url() === 'about:blank') await page.goto(srv.url);
      await page.getByRole('navigation', { name: 'Views' }).waitFor();
      await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
      await page.reload();
      await page.getByRole('textbox', { name: 'Message' }).waitFor();
    };
    const cards = page.getByRole('region', { name: 'Job card' });
    await gotoChat();
    const box = page.getByRole('textbox', { name: 'Message' });
    for (const [n, text] of [[0, 'fix the discount'], [1, 'tweak it']] as const) {
      await box.fill(text);
      await box.press('Enter');
      await cards.nth(n).waitFor();
      await page.locator('.statusbar [data-status="idle"]').waitFor();
    }
    const second = cards.nth(1);
    expect(await second.getByRole('button', { name: 'Save as playbook' }).count()).toBe(0);   // only a kept card offers it
    expect(await second.getByRole('button', { name: 'Remember something' }).count()).toBe(0);
    await second.getByRole('button', { name: 'Keep', exact: true }).click();
    await second.getByText(/^Kept \d\d:\d\d/).waitFor();
    await shot('01-kept-card');
    return { dir, mem, page, errors, bad, shot, gotoChat, second, store, srv };
  }
  const wfFiles = (dir: string) => path.join(dir, '.reins', 'workflows');

  it('Save as playbook opens a chat draft that names the chat, Approve writes the file with the first message, and Open in editor shows it', async () => {
    const w = await world('a');
    const { page, dir, mem } = w;
    // 1. the form opens over the editor on the Playbooks rail: heading, steps, name and task; the rail stays on the left
    await w.second.getByRole('button', { name: 'Save as playbook', exact: true }).click();
    await page.getByRole('dialog', { name: 'Suggested playbook' }).waitFor();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).waitFor();
    await page.getByRole('heading', { name: HEAD }).waitFor();
    const steps = page.getByRole('list', { name: 'Steps' });
    await steps.getByRole('listitem').first().waitFor();
    expect(await steps.getByRole('listitem').count()).toBe(2);
    await page.getByText('The playbook file', { exact: true }).click();
    const diff = page.getByRole('group', { name: 'Changes' });
    await diff.getByText('> fix the discount', { exact: false }).waitFor();
    expect(await diff.getByText('> tweak it', { exact: false }).count()).toBe(0);
    expect(await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('fix-the-discount');
    expect(await page.getByRole('textbox', { name: 'Task' }).inputValue()).toBe('fix the discount');
    await w.shot('02-chat-draft');

    // 2. Approve writes the file in the chat's folder: the first message as the one step, the confirmed check as `test:`, and it parses
    expect(fs.existsSync(wfFiles(dir))).toBe(false);
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Open in editor' }).waitFor();
    expect(fs.readdirSync(wfFiles(dir))).toEqual(['fix-the-discount.reins.md']);
    const text = fs.readFileSync(path.join(wfFiles(dir), 'fix-the-discount.reins.md'), 'utf8');
    expect(text).toContain('> fix the discount');
    expect(text).not.toContain('> tweak it');
    expect(text).toContain('test: "npm test"');
    expect(text.match(/^## /gm)?.length).toBe(1);
    expect(parseWorkflow(text).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    await w.shot('03-approved');

    // 3. Open in editor: the overlay closes on the Playbooks rail and the saved file shows in Code
    await page.getByRole('button', { name: 'Open in editor' }).click();
    await page.getByRole('dialog', { name: 'Suggested playbook' }).waitFor({ state: 'detached' });
    await page.locator('.ebar b', { hasText: 'fix-the-discount.reins.md' }).waitFor();
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    await expect.poll(() => page.getByRole('textbox', { name: 'Playbook text' }).inputValue()).toContain('> fix the discount');
    expect(mem.writes).toEqual([]);   // a playbook draft writes no note to memory
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('only the first message starts ticked; ticking the second adds it to the text and Approve writes both', async () => {
    const w = await world('b');
    const { page, dir } = w;
    await w.second.getByRole('button', { name: 'Save as playbook', exact: true }).click();
    await page.getByRole('heading', { name: HEAD }).waitFor();
    const steps = page.getByRole('list', { name: 'Steps' });
    await steps.getByRole('listitem').first().waitFor();
    const ticks = () => steps.getByRole('checkbox').evaluateAll((els) => els.map((e) => (e as unknown as { checked: boolean }).checked));
    expect(await ticks()).toEqual([true, false]);
    await page.getByText('The playbook file', { exact: true }).click();
    const diff = page.getByRole('group', { name: 'Changes' });
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/drafts/'));
    await steps.getByRole('checkbox').nth(1).check();
    expect((await saved).status()).toBe(200);
    await expect.poll(() => diff.getByText('tweak it', { exact: false }).count()).toBeGreaterThan(0);
    expect(await diff.getByText('fix the discount', { exact: false }).count()).toBeGreaterThan(0);
    await w.shot('02-ticked');
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Open in editor' }).waitFor();
    const text = fs.readFileSync(path.join(wfFiles(dir), 'fix-the-discount.reins.md'), 'utf8');
    expect(text).toContain('> fix the discount');
    expect(text).toContain('tweak it');
    expect(text.match(/^## /gm)?.length).toBe(2);
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('saving a playbook by hand settles the automatic suggestion of the same chat', async () => {
    const w = await world('c', { auto: true });
    const { page } = w;
    // the automatic suggestion (draft A) is made after job 1 goes idle: wait for its row before saving by hand
    const suggested = page.locator('.row', { hasText: /^Suggested playbook: .*\.\s+Accept\s+No\s+Always$/ });
    await suggested.first().waitFor({ timeout: 40_000 });
    await w.second.getByRole('button', { name: 'Save as playbook', exact: true }).click();
    await page.getByRole('heading', { name: HEAD }).waitFor();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Open in editor' }).waitFor();
    // a mounted row reads its draft once, so reload before reading A's row (the chat remembers its Playbook tab: go back to Chat)
    await page.reload();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    const gone = page.locator('.row', { hasText: /^Not saved: .*A playbook from this chat was saved\.$/ });
    await gone.first().waitFor();
    expect(await page.getByRole('button', { name: 'Accept', exact: true }).count()).toBe(0);
    expect(await page.locator('header', { hasText: /^Suggested$/ }).count()).toBe(0);
    expect(w.errors).toEqual([]);
  }, T);
});
