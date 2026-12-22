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
import { sessionTimings } from '../src/timings.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { testEngine, type TestTurn } from './test-engine.js';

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

// a fake run: two plain steps around a three-branch fork (C4)
const TIMED = `---
reins: 1
name: timed
budget: { turns: 20, minutes: 10, usd: 2.00 }
always: []
---

## phase one
> First.

## fork
id: f
next: a
next: b
next: c

## phase merge
> Put the three together.

## end

${['a', 'b', 'c'].map((k) => `## phase ${k}\nid: ${k}\n> BRANCH-${k}\n\n## end\n`).join('\n')}`;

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
    const focused = (prop: string) => page.evaluate(`document.activeElement && document.activeElement.dataset.${prop}`);
    const empty = async () => {
      const p = await page.evaluate(`(() => {
        const v = document.querySelector('[aria-label="Workspace"]'), r = v.getBoundingClientRect();
        for (let y = r.bottom - 24; y > r.top + 24; y -= 24) for (let x = r.right - 24; x > r.left + 24; x -= 24) {
          const e = document.elementFromPoint(x, y);
          if (e === v || (e && e.classList.contains('sx-world'))) return { x, y };
        }
        return null;
      })()`) as { x: number; y: number } | null;
      expect(p, 'no empty surface in the workspace').not.toBeNull();
      return p!;
    };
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
    // 8e.8: the arrows walk the reading order; Escape from a node clears the selection
    await row('plan').focus();
    await page.keyboard.press('ArrowDown');
    const next = await focused('id');
    expect(next).toBeTruthy();
    expect(next).not.toBe('plan');
    await page.keyboard.press('ArrowUp');
    expect(await focused('id')).toBe('plan');
    // Start's panel: the session's model is its first row, and the button to the file says Code like the tab
    await page.locator('.cv-start').click();
    await inspector.waitFor();
    expect(await inspector.locator('[role=combobox], input, textarea').first().getAttribute('aria-label')).toBe('Model');
    await page.keyboard.press('Escape');

    // 2. 8d.1: Alt+Up and Alt+Down move the focused node in its list, the focus follows, and the text comes back byte for byte
    await row('implement').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(async () => { const t = await code(); return t.indexOf('## phase implement') < t.indexOf('## gate'); }, { timeout: W }).toBe(true);
    await row('implement').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(code, { timeout: W }).toBe(base);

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

    // 6. a refused wire changes nothing and says why: the fail port of the verify step already goes to `implement`
    const verify = (await page.locator('.blk[data-family="verify"]').first().getAttribute('data-id'))!;
    const before = await code();
    await page.getByRole('button', { name: 'Fit view' }).click();   // both ends of the drag must be in the viewport
    await page.waitForTimeout(500);
    const port =await row(verify).locator('.cv-port[data-port="fail"]').boundingBox();
    const target = await row('playbook-1').boundingBox();
    expect(port && target).toBeTruthy();
    await page.mouse.move(port!.x + port!.width / 2, port!.y + port!.height / 2);
    await page.mouse.down();
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => note.innerText(), { timeout: W }).toMatch(/already has a wire/);
    expect(await code()).toBe(before);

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

    // 9. 8e.5: draw a link by "Connect to..." from the new step to `playbook-1`; delete it from its menu; draw it again; delete it with the Delete key
    const text9 = (await code()).trimEnd();   // a canvas edit prints the file with one final newline
    const same = async () => (await code()).trimEnd();
    const link = page.locator(`g[data-link="${askId}/0"][data-lk="next"]`);
    const draw = async () => {
      await tabTo(askId, '.cv-port[data-port="out"]');
      await page.keyboard.press('Enter');
      await page.getByRole('menu', { name: 'Connect to' }).waitFor();
      await page.getByRole('menuitem').filter({ hasText: /^review-pass$/ }).first().focus();
      await page.keyboard.press('Enter');
      await link.waitFor({ state: 'attached' });
    };
    await draw();
    expect(added(text9, await same())).toContain('next: playbook-1');
    await link.focus();
    await page.keyboard.press('Shift+F10');
    await menu.getByRole('menuitem', { name: 'Delete link' }).waitFor();
    await page.keyboard.press('Enter');
    await expect.poll(() => link.count(), { timeout: W }).toBe(0);
    expect((await code()).trimEnd()).toBe(text9);
    await draw();
    await link.focus();
    await page.keyboard.press('Delete');
    await expect.poll(() => link.count(), { timeout: W }).toBe(0);
    expect((await code()).trimEnd()).toBe(text9);

    // 10. 8e.5b: `against:` is a wire; Delete on it removes the line; the line typed in Code draws it again
    const against = page.locator(`g[data-link="${verify}/-1"][data-lk="against"]`);
    await against.waitFor({ state: 'attached' });
    await against.focus();
    await page.keyboard.press('Delete');
    await expect.poll(() => against.count(), { timeout: W }).toBe(0);
    const noAgainst = await same();
    expect(noAgainst).not.toContain('against: plan');
    expect(noAgainst).toBe(text9.replace('against: plan\n', ''));
    await tab('Code').click();
    await editor.fill(text9);
    await tab('Visual').click();
    await against.waitFor({ state: 'attached' });

    // 11. 8e.4: the node menu (right-click, then Shift+F10), the link menu and the surface menu
    const count = async () => ((await code()).match(/> Write a plan/g) ?? []).length;
    await row('plan').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect.poll(count, { timeout: W }).toBe(2);
    await view.focus();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect.poll(count, { timeout: W }).toBe(1);
    await row('plan').focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    expect(await page.evaluate('document.activeElement && document.activeElement.getAttribute("role")')).toBe('menuitem');
    expect(await page.evaluate('document.activeElement && document.activeElement.textContent')).toContain('Duplicate');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    expect(await focused('id')).toBe('plan');
    await against.focus();
    await page.keyboard.press('Shift+F10');
    expect(await menu.getByRole('menuitem').allInnerTexts()).toEqual([expect.stringContaining('Delete link'), expect.stringContaining('Edit in Code')]);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    const bare = await empty();
    await page.mouse.click(bare.x, bare.y, { button: 'right' });
    expect(await menu.getByRole('menuitem').allInnerTexts()).toEqual([expect.stringContaining('Fit view'), expect.stringContaining('Reset zoom')]);
    await menu.getByRole('menuitem', { name: /Reset zoom/ }).click();
    await expect.poll(() => page.locator('.sx-zoom output').innerText(), { timeout: W }).toBe('100%');

    // 12. R1 (the whole-part review): each step is kept apart, so one miss does not hide the others; the case fails at its end
    const missed: string[] = [];
    const soft = async (what: string, go: () => Promise<void>) => { try { await go(); } catch (e) { missed.push(`${what}: ${(e as Error).message.split('\n')[0]}`); } };
    const undoIfGone = async (id: string) => { if ((await row(id).count()) === 0) { await view.focus(); await page.keyboard.press('ControlOrMeta+Z'); await row(id).waitFor(); } };
    await soft('12a Delete with Start focused keeps the selected node', async () => {
      await row('plan').focus();
      await page.keyboard.press('Enter');   // plan is selected
      for (let i = 0; i < 6 && !(await page.evaluate('document.activeElement.classList.contains("cv-start")')); i++) await page.keyboard.press('ArrowUp');
      expect(await page.evaluate('document.activeElement.classList.contains("cv-start")'), 'Start has the focus').toBe(true);
      await page.keyboard.press('Delete');
      await page.waitForTimeout(1000);   // absence needs a short wait: the edit goes to the server and back
      const kept = await row('plan').count();
      await undoIfGone('plan');
      expect(kept, 'plan is still there').toBe(1);
    });
    await soft('12b Add Check after plan wraps it in a loop (Alt+C), saves the lines, and Delete on that loop gives the file back', async () => {
      const before = (await code()).trimEnd();
      await row('plan').focus();
      await page.keyboard.press('Alt+C');
      await row('repeat-2').waitFor();
      const block = '## repeat\nid: repeat-2\nuntil: tests pass\nmax: 3\n\n### phase plan\n';
      expect(await code()).toContain(block);
      await row('repeat-2').focus();
      await page.keyboard.press('ControlOrMeta+S');
      await note.getByText('Saved.').waitFor();
      expect(fs.readFileSync(file, 'utf8')).toContain(block);
      await row('repeat-2').focus();
      await page.keyboard.press('Delete');
      await expect.poll(() => row('repeat-2').count(), { timeout: W }).toBe(0);
      expect(await row('plan').count()).toBe(1);
      expect((await code()).trimEnd()).toBe(before);
    });
    await soft('12c Delete on the loop of the example keeps its steps and says so', async () => {
      const before = (await code()).trimEnd();
      try {
        await row('repeat-1').focus();
        await page.keyboard.press('Delete');
        await expect.poll(() => row('repeat-1').count(), { timeout: W }).toBe(0);
        expect(await row('fix').count(), 'fix is still there').toBe(1);
        expect(await code()).toContain('npm test');
        await expect.poll(() => note.innerText(), { timeout: W }).toContain('`fix`');
      } finally { await undoIfGone('repeat-1'); }
      expect((await code()).trimEnd()).toBe(before);
    });
    await soft('12d Tab reaches the + and the port of a node, Enter opens the menu, Escape goes back to the node', async () => {
      await tabTo('implement', '.cv-plus[data-port="out"]');
      await page.keyboard.press('Enter');
      await menu.waitFor();
      expect(await menu.getAttribute('aria-label')).toBe('Add a step');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      await tabTo('implement', '.cv-port[data-port="out"]');
      await page.keyboard.press('Enter');
      await page.getByRole('menu', { name: 'Connect to' }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('menu', { name: 'Connect to' }).waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');   // from the port back to its node
      expect(await focused('id')).toBe('implement');
    });
    expect(missed).toEqual([]);
    expect(errors).toEqual([]);
  }, T);

  it('shows the time chips and the node window on a fake run, stops it from the window, and stills every node under reduced motion', async () => {
    await browser?.close();   // the first case's boot
    await srv?.close();
    store?.close();
    const folder = tmpDir();
    const dir = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'timed.reins.md'), TIMED);
    // the first turn (`one`) is held until release(); each branch takes 1.5 s at once, so the fork's wall time is below its work
    const script: TestTurn[] = [{ hold: true }, {}, {}, {}, {}];
    const eng = testEngine(script);
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'fake-token' },   // the run starts: the session's provider needs a login (a fake one; the engine is the test's)
      makeEngine: (o) => {
        const e = eng.makeEngine(o);
        return { ...e, open: async (opts) => { const s = await e.open(opts); return { ...s, turn: async (text) => { if (text.includes('BRANCH-')) await new Promise((r) => setTimeout(r, 1500)); return s.turn(text); } }; } };
      },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    const rows = () => store!.readLog(c.id);
    const timing = () => sessionTimings(rows(), Date.now()).runs.at(-1)!;
    const mmss = (ms: number) => `${Math.floor(Math.floor(ms / 1000) / 60)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
    const spent = (step: string) => timing().steps.filter((s) => s.step === step).reduce((n, s) => n + ((s.ended ?? 0) - s.started), 0);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.clock.install({ time: Date.now() });   // before the load: the app's timers and Date are the test's

    const row = (id: string) => page.locator(`.blk[data-id="${id}"]`);
    const win = page.locator('.cv-window');
    const runBtn = page.getByRole('button', { name: /^Run\b/ });
    const toCanvas = async () => {
      await page.getByRole('tab', { name: 'Playbook', exact: true }).click();
      await page.getByRole('tab', { name: 'Visual', exact: true }).click();
      await page.locator('.cv-start').waitFor();
    };
    const start = async () => {
      await runBtn.click();
      const trust = page.getByRole('region', { name: 'trust question' });   // asked once per folder, in Chat
      await page.getByRole('tab', { name: 'Chat', exact: true }).click();
      if (await trust.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await trust.getByRole('button', { name: 'Trust', exact: true }).click();
    };

    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^timed$/ }) }).click();
    await page.locator('.ebar b', { hasText: 'timed.reins.md' }).waitFor();

    // 1. the held step: active, with the badge; its chip is the time since its row, and grows with the clock
    await start();
    await expect.poll(() => rows().some((r) => r.type === 'step_started'), { timeout: W }).toBe(true);
    await toCanvas();
    expect(await row('one').getAttribute('data-state')).toBe('active');
    expect(await row('one').getAttribute('aria-current')).toBe('true');
    await row('one').locator('.sx-livebadge').waitFor();
    const began = timing().steps.find((s) => s.step === 'one')!.started;
    const chip = row('one').locator('.cv-time');
    await page.clock.setFixedTime(began + 1000);
    await page.clock.runFor(1000);
    await expect.poll(() => chip.innerText(), { timeout: W }).toBe('0:01');
    await page.clock.setFixedTime(began + 2000);
    await page.clock.runFor(1000);
    await expect.poll(() => chip.innerText(), { timeout: W }).toBe('0:02');

    // 2. the node window of the running node: its time and its Stop
    await row('one').click();
    await win.waitFor();
    expect(await win.getAttribute('aria-label')).toBe('Live window of one');
    await expect.poll(() => win.locator('.cw-time').innerText(), { timeout: W }).toBe('0:02');
    await win.locator('.cw-halt').waitFor();

    // 3. the run goes on: after it, each chip equals sessionTimings of the rows, and the fork shows its wall time below its work
    eng.release();
    await expect.poll(() => rows().some((r) => r.type === 'run_finished'), { timeout: W }).toBe(true);
    const group = timing().groups.at(-1)!;
    expect(group.members.sort()).toEqual(['a', 'b', 'c']);
    expect(group.wallMs).toBeLessThan(group.workMs);
    await expect.poll(() => win.locator('.cw-time').innerText(), { timeout: W }).toBe(mmss(spent('one')));   // the window keeps the time of a finished step
    // the node chips of a finished run; the later steps need the run to go on, so a miss is kept and fails the case at its end
    const missed: string[] = [];
    const chipsOf = timing();
    const chips = async (id: string, want: string) => {
      try { await expect.poll(() => row(id).locator('.cv-time').innerText({ timeout: 2000 }), { timeout: 4000 }).toBe(want); } catch (e) { missed.push(`${id}: want ${want}: ${(e as Error).message.split('\n')[0]}`); }
    };
    for (const id of ['one', 'a', 'b', 'c', 'merge']) await chips(id, mmss(chipsOf.steps.filter((s) => s.step === id).reduce((n, s) => n + ((s.ended ?? 0) - s.started), 0)));
    await chips('f', `${mmss(group.wallMs)} wall, ${mmss(group.workMs)} of work`);

    // 4. reduced motion: no node has a running animation (with motion on, the running node has some, so the check can fail)
    script.push({ hold: true });
    await start();
    await toCanvas();
    await expect.poll(() => row('one').getAttribute('data-state'), { timeout: W }).toBe('active');
    const animations = () => page.evaluate(`[...document.querySelectorAll('.blk[data-id]')].map((e) => e.getAnimations({ subtree: true }).length)`) as Promise<number[]>;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(async () => Math.max(...await animations()), { timeout: W }).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(async () => Math.max(...await animations()), { timeout: W }).toBe(0);

    // 5. Stop in the window of the running node ends the run with a run_stopped row
    await row('one').click();
    await win.locator('.cw-halt').click();
    // the window's Stop is the stop card: it pauses the run and asks "resume or stop"; the run is stopped when that question gets Stop
    await expect.poll(() => rows().some((r) => r.type === 'run_paused' && (r.data as { reason?: string }).reason === 'stop'), { timeout: W }).toBe(true);
    expect(rows().some((r) => r.type === 'run_stopped')).toBe(false);
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await page.getByRole('region', { name: 'resume question' }).getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => rows().some((r) => r.type === 'run_stopped'), { timeout: W }).toBe(true);
    await toCanvas();
    await expect.poll(() => row('one').getAttribute('data-ended'), { timeout: W }).toBe('stopped');
    expect(missed).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});

