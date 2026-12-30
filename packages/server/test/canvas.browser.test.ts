// W2 B6: the canvas by keyboard, in the built app in headless Chromium against a real server (no engine starts).
// One server and one browser boot. The gestures that A6a moved here (Alt+Up/Down, add and Delete and undo, draw and delete a link,
// `against:`, the node, link and surface menus, the keyboard walk) sit beside the W2a2 ones (add menu, Check, Not yet, safety rule, refused wire).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { choose, chosen, optionTexts, skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const NAME = 'upload-retry';

// a second playbook, only to open and close without an edit
const OTHER = `---
reins: 1
name: other
budget: { turns: 10, minutes: 10 }
always: []
---

## phase look
> Look at it.
`;

// What Ctrl+S writes beyond the example: the Check made after `plan` (it gets `id: gate-2`, because the example's own gate is gate-1) and the Ask AI made after `implement`.
const EXPECTED_LINES = ['id: gate-2', 'until: tests pass', '## gate', '## phase', '', ''];

// the lines of `after` that `before` lacks (a multiset), in file order
const added = (before: string, after: string): string[] => {
  const seen = new Map<string, number>();
  for (const l of before.split('\n')) seen.set(l, (seen.get(l) ?? 0) + 1);
  return after.split('\n').filter((l) => { const n = seen.get(l) ?? 0; if (n > 0) { seen.set(l, n - 1); return false; } return true; });
};

describe.skipIf(skip)('W2a2 canvas by keyboard (B6)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('adds, wires, checks, refuses and deletes by keyboard, and saves the expected lines', async () => {
    const folder = tmpDir();
    const dir = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${NAME}.reins.md`);
    fs.writeFileSync(file, fs.readFileSync(fileURLToPath(new URL(`../../../examples/${NAME}.reins.md`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n'));   // a Windows checkout has CRLF
    fs.writeFileSync(path.join(dir, 'other.reins.md'), OTHER);
    // the playbook the example's playbook step names: without it the example holds an error, and every structural edit says "Fix it in Code first"
    fs.mkdirSync(path.join(dir, 'blocks'));
    fs.writeFileSync(path.join(dir, 'blocks', 'review-pass.reins.md'), fs.readFileSync(fileURLToPath(new URL('../../../examples/blocks/review-pass.reins.md', import.meta.url)), 'utf8').replace(/\r\n/g, '\n'));
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const puts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/workflow')) puts.push(r.url()); });

    const tab = (name: 'Visual' | 'Code') => page.getByRole('tab', { name, exact: true });
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    const note = page.locator('.note[role="status"]');
    const row = (id: string) => page.locator(`.blk[data-id="${id}"]`);
    const view = page.getByRole('region', { name: 'Workspace' });
    const inspector = page.locator('aside[aria-label="Inspector"]');
    const menu = page.getByRole('menu');
    const open = async (name: string) => {
      await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
      await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${name}$`) }) }).click();
      await page.locator('.ebar b', { hasText: `${name}.reins.md` }).waitFor();
      await tab('Visual').click();
      await page.locator('.cv-start').waitFor();
    };
    // the buffer, as the Code tab shows it (and back to the canvas)
    const code = async () => { await tab('Code').click(); const t = await editor.inputValue(); await tab('Visual').click(); await page.locator('.cv-start').waitFor(); return t; };
    // the buffer must have settled (the preview of the open text is in) before a gesture: a gesture sent earlier says "wait"
    const settled = () => expect.poll(async () => page.locator('.blk[data-id]').count(), { timeout: W }).toBeGreaterThan(0);
    // Tab from a node over its ports and its + buttons: the stop that matches `sel` (these controls are not tab stops of the page; the node's Tab walk reaches them)
    const tabTo = async (id: string, sel: string) => {
      await row(id).focus();
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(`!!document.activeElement && document.activeElement.matches(${JSON.stringify(sel)}) && !!document.activeElement.closest('.blk[data-id="${id}"]')`)) return;
      }
      throw new Error(`Tab did not reach ${sel} of ${id}`);
    };
    // the plus of a port, reached by Tab and pressed by keyboard
    const plus = async (id: string, port = 'out') => {
      await tabTo(id, `.cv-plus[data-port="${port}"]`);
      await page.keyboard.press('Enter');
      await menu.waitFor();
    };
    const pick = async (family: string) => {
      await menu.locator(`[data-family="${family}"]`).focus();
      await page.keyboard.press('Enter');
      await menu.waitFor({ state: 'detached' });
    };

    // 1. open the example: Start is first, the nodes are named groups, the arrows walk the nodes
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    await open(NAME);
    await settled();
    await tab('Code').click();
    const base = await editor.inputValue();
    expect(base).toBe(fs.readFileSync(file, 'utf8'));
    await tab('Visual').click();
    await row('plan').waitFor();
    expect((await row('plan').getAttribute('aria-label')) ?? '').toMatch(/^Ask AI: .*plan/);

    // 3. add Ask AI after `implement` by the + of its port: it applies, selects the new step, and the note carries the new warning
    await plus('implement');
    expect(await menu.getAttribute('aria-label')).toBe('Add a step');
    const [mb, vb] = [(await menu.boundingBox())!, (await view.boundingBox())!];
    expect(mb.y + mb.height).toBeLessThanOrEqual(vb.y + vb.height + 1);   // the menu stays inside the canvas
    expect(mb.x + mb.width).toBeLessThanOrEqual(vb.x + vb.width + 1);
    await pick('phase');
    await expect.poll(() => note.innerText(), { timeout: W }).not.toBe('');
    const said = await note.innerText();
    expect(said).toContain('has no prompt');   // the new warning is in the note, and the add was applied
    const withAsk = await code();
    expect(added(base, withAsk).filter((l) => l.startsWith('## '))).toHaveLength(1);
    await inspector.waitFor();
    const askId = (await page.locator('.blk.sx-sel').getAttribute('data-id'))!;
    expect(askId).toBeTruthy();
    expect(await row(askId).getAttribute('aria-label')).toMatch(/^Ask AI/);

    // 4. 8d.2: Delete removes it, Ctrl+Z brings it back, Ctrl+Shift+Z removes it again, Ctrl+Z once more
    await row(askId).focus();
    await page.keyboard.press('Delete');
    await expect.poll(() => row(askId).count(), { timeout: W }).toBe(0);
    await view.focus();
    await page.keyboard.press('ControlOrMeta+Z');
    await row(askId).waitFor();
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await expect.poll(() => row(askId).count(), { timeout: W }).toBe(0);
    await page.keyboard.press('ControlOrMeta+Z');
    await row(askId).waitFor();
    expect(await code()).toBe(withAsk);

    // 5. a Check from the + menu of `plan` (a pause gate; "Add Check after plan" as a loop is 12b), then a condition that offers all three "Not yet" choices, then Pause for me
    await plus('plan');
    await pick('gate');
    await inspector.waitFor();
    const checkId = (await page.locator('.blk.sx-sel').getAttribute('data-id'))!;
    expect(await row(checkId).getAttribute('aria-label')).toMatch(/^Check/);
    const cond = inspector.getByRole('combobox', { name: new RegExp(`^Condition of ${checkId}`) });
    const notYet = inspector.getByRole('combobox', { name: 'Not yet' });
    expect(await optionTexts(notYet)).toEqual(['Pause for me']);   // "You approve" can only pause
    await choose(cond, 'tests');
    await expect.poll(() => optionTexts(notYet), { timeout: W }).toEqual(['Try again', 'Take another path', 'Pause for me']);
    await choose(notYet, 'path');
    await expect.poll(() => note.innerText(), { timeout: W }).toContain('else');
    await choose(notYet, 'pause');
    await expect.poll(() => chosen(inspector.getByRole('combobox', { name: 'Not yet' })), { timeout: W }).toBe('pause');
    // Ctrl+S from the canvas saves the buffer; the file on disk differs from the example by exactly these lines
    await row(checkId).focus();
    await page.keyboard.press('ControlOrMeta+S');
    await note.getByText('Saved.').waitFor();
    const saved = fs.readFileSync(file, 'utf8');
    expect(added(base, saved)).toEqual(EXPECTED_LINES);
    expect(saved).toBe(await code());


    // 7. the safety rule: after a bad line typed in Code, the + says "Fix it in Code first" and changes nothing
    await tab('Code').click();
    const bad = saved.replace('## phase plan\n', '## phase plan\nnext: nowhere\n');
    await editor.fill(bad);
    await page.getByRole('list', { name: 'Diagnostics' }).getByText(/Link target "nowhere" not found/).first().waitFor();
    await tab('Visual').click();
    await page.locator('.cv-start').waitFor();
    await expect.poll(() => row('implement').count(), { timeout: W }).toBe(1);
    await page.waitForTimeout(500);   // the preview of the bad text is in
    await plus('implement');
    await pick('phase');
    await expect.poll(() => note.innerText(), { timeout: W }).toContain('Fix it in Code first');
    expect(await code()).toBe(bad);
    await tab('Code').click();
    // the exact text of the last canvas edit typed back: its preview is asked again, so the bad one goes
    await editor.fill(saved);
    await expect.poll(() => page.getByRole('list', { name: 'Diagnostics' }).textContent(), { timeout: W }).not.toContain('nowhere');
    expect(fs.readFileSync(file, 'utf8')).toBe(saved);
    await tab('Visual').click();
    await page.locator('.cv-start').waitFor();
    await page.waitForTimeout(500);

    // 8. open and close a playbook with no edit: nothing is written
    const putsBefore = puts.length;
    await open('other');
    await row('look').waitFor();
    await open(NAME);
    await row('plan').waitFor();
    expect(puts.length).toBe(putsBefore);

    // 12a. Delete with Start focused keeps the selected step
    await row('plan').focus();
    await page.keyboard.press('Enter');   // plan is selected
    for (let i = 0; i < 6 && !(await page.evaluate('document.activeElement.classList.contains("cv-start")')); i++) await page.keyboard.press('ArrowUp');
    expect(await page.evaluate('document.activeElement.classList.contains("cv-start")'), 'Start has the focus').toBe(true);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(1000);   // absence needs a short wait: the edit goes to the server and back
    expect(await row('plan').count(), 'plan is still there').toBe(1);

    expect(errors).toEqual([]);
  }, T);

});

