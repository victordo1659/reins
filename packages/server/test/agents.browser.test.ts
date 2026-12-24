// B6a and B6b: the Agents board is the landing page. Rows, the summary, the sidebar filter, Allow and Stop from a row, the detail panel, a parallel group, the leave guard, reduced motion.
// Headless Chromium against a real server. Sessions are seeded in the log (no engine starts), as canvas-chips.browser.test does.
import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { choose, chosen, skipWelcome, toBoard } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;

const WORKFLOW = `---
reins: 1
name: bug-fix
budget: { turns: 40, minutes: 60, usd: 4.00 }
always: []
---

## phase plan
> Write a plan.

## end
`;
const STEPS = [{ id: 'plan', kind: 'phase' }, { id: 'rev', kind: 'verify' }, { id: 'end-1', kind: 'end' }];

describe.skipIf(skip)('the Agents board (B6a, B6b)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('lands on the board, lists agents, filters, answers from a row, opens a session, keeps unsaved text', async () => {
    const reins = tmpDir();
    const other = tmpDir();
    // `reins` is a repo with one changed and one new file; `other` is not a repo
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: reins, windowsHide: true });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(reins, 'a.txt'), 'one\n');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    fs.writeFileSync(path.join(reins, 'a.txt'), 'two\n');
    fs.writeFileSync(path.join(reins, 'new.txt'), 'fresh\n');
    fs.mkdirSync(path.join(reins, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(reins, '.reins', 'workflows', 'bug-fix.reins.md'), WORKFLOW);
    fs.mkdirSync(path.join(other, '.reins', 'workflows'), { recursive: true });   // an idle session with a playbook, for Ctrl+K
    fs.writeFileSync(path.join(other, '.reins', 'workflows', 'bug-fix.reins.md'), WORKFLOW);
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const api = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { ok: r.ok, json: await r.json() as any };
    };
    const make = async (cwd: string, title: string) => {
      const r = await api('POST', '/api/sessions', { cwd, engine: 'claude-sub' });
      expect(r.ok).toBe(true);
      await api('POST', `/api/sessions/${r.json.id}/settings`, { title });
      return r.json.id as string;
    };
    const asks = await make(reins, 'Uploads over 5 GB fail');
    const works = await make(reins, 'Refactor the rail');
    const calm = await make(other, 'Explain the fence');
    const add = (id: string, type: string, data: unknown, runId = 'r1') => store!.appendLog(id, { type, data, runId });
    const plain = (id: string, type: string, data: unknown) => store!.appendLog(id, { type, data });

    add(asks, 'run_started', { workflow: 'bug-fix', steps: STEPS, budget: { turns: 40, minutes: 60, usd: 4 } });
    add(asks, 'step_started', { step: 'plan', parents: [] });
    add(asks, 'turn_ended', { step: 'plan', cost: 0.31 });
    plain(asks, 'question', { id: 'q1', kind: 'tool', prompt: 'Wants to run npm test' });
    plain(asks, 'status', { status: 'waiting' });
    add(works, 'run_started', { workflow: 'safe-refactor', steps: STEPS, budget: { turns: 40, minutes: 60, usd: 3 } });
    add(works, 'step_started', { step: 'plan', parents: [] });
    add(works, 'engine', { type: 'tool_call', tool: 'Edit', input: { file_path: 'Rail.tsx' } });
    add(works, 'subagent_started', { step: 'rev', title: 'Reviewer' });
    plain(works, 'status', { status: 'running' });

    // two tasks of a parallel run (plain folders: no run is started)
    const base = tmpDir();
    const repo = path.join(base, 'repo');
    fs.mkdirSync(repo);
    const dirs = ['core', 'app'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
    const par = await api('POST', '/api/parallel', { title: 'Migrate 4 packages', repo, tasks: dirs.map((dir, i) => ({ name: ['core', 'app'][i], dir })) });
    expect(par.ok, JSON.stringify(par.json)).toBe(true);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    // a Notification that records, and a way to say whether the window has the focus (headless always has it) and to make the stream reconnect
    await page.addInitScript(`
      window.__notes = [];
      window.__focused = true;
      document.hasFocus = () => window.__focused;
      window.Notification = class {
        static permission = 'default';
        static async requestPermission() { window.Notification.permission = 'granted'; return 'granted'; }
        constructor(title, o) { window.__notes.push({ title, ...o }); window.Notification.last = this; }
        close() {}
      };
      const ES = window.EventSource;
      window.__es = [];
      window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es.push(this); } };
    `);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // SHOTS=1 saves the screenshots of the report (docs/ is not committed)
    const shot = async (name: string) => {
      if (!process.env.SHOTS) return;
      for (const theme of ['dark', 'light']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme) await page.getByRole('button', { name: /^Use the (light|dark) theme$/ }).click();
        await page.waitForTimeout(400);   // the theme's colour transition
        await page.screenshot({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/plan/shots/ui', `b${name}-${theme}.png`) });
      }
    };
    // the same while a dialog is open: the theme button would close it, so the attribute is set directly and put back
    const shotOpen = async (name: string) => {
      if (!process.env.SHOTS) return;
      const was = await page.locator('html').getAttribute('data-theme');
      for (const theme of ['dark', 'light']) {
        await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/plan/shots/ui', `b${name}-${theme}.png`) });
      }
      await page.evaluate(`document.documentElement.dataset.theme = '${was ?? 'dark'}'`);
    };
    const answered: Array<Record<string, unknown>> = [];
    await page.route('**/api/sessions/*/answer', async (route) => { answered.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });

    const cards: Array<Record<string, unknown>> = [];
    await page.route('**/api/sessions/*/card', async (route) => { cards.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });
    const steered: Array<Record<string, unknown>> = [];
    await page.route('**/api/sessions/*/message', async (route) => { steered.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });

    // 1. no session in the address: the board, with the Agents button pressed and a dot for the question
    await page.goto(srv.url);
    const board = page.getByRole('main', { name: 'Agents' });
    await toBoard(page);
    expect(await page.getByRole('button', { name: /^Agents/ }).first().getAttribute('aria-pressed')).toBe('true');
    expect(await page.getByRole('button', { name: /^Inbox, \d+ needs? you$/ }).count()).toBe(1);   // W53: the count is on Inbox
    await board.getByText('Your chats and the helpers they started', { exact: false }).waitFor();
    const rows = board.locator('.ag');
    await expect.poll(() => rows.count(), { timeout: W }).toBe(6);   // 3 sessions, 1 subagent, 2 tasks
    const sum = await board.locator('.agsum').innerText();
    expect(sum.replace(/\s+/g, ' ')).toMatch(/^5 All agents 1 Needs you 1 Running 3 Done 0 Done today \$0\.310 Spent today$/);   // agents, not their subagents

    // 2. the rows: the question is the line, the subagent nests, the group title stands over the tasks
    const asking = rows.filter({ has: page.getByRole('button', { name: 'Uploads over 5 GB fail' }) });
    expect(await asking.locator('.agline').innerText()).toBe('Wants to run npm test');
    expect(await asking.locator('.agmeter').innerText()).toContain('1 turn · $0.310 of $4');
    expect(await asking.locator('.agsteps i').count()).toBe(3);
    const sub = board.locator('.agsub .ag');
    expect(await sub.count()).toBe(1);
    expect(await sub.innerText()).toContain('Reviewer');
    await board.locator('.aggroup', { hasText: 'Migrate 4 packages' }).waitFor();
    expect(await board.locator('.ag[data-state="need"]').count()).toBe(1);
    expect(await page.evaluate(`getComputedStyle(document.querySelector('.ag[data-state="need"] .acts')).opacity`)).toBe('1');   // the row's buttons are seen without hover

    await shot('6a-agents');

    // 3. one filter: the number tiles, or a parallel run, or a project; the last pick wins
    const tile = (words: RegExp) => board.locator('.agsum').getByRole('button', { name: words });
    const pressed = () => board.locator('.agsum button[aria-pressed="true"] .l').allInnerTexts();
    const runPick = board.getByRole('combobox', { name: 'Parallel run' });
    const projectPick = board.getByRole('combobox', { name: 'Project' });
    expect(await page.getByRole('complementary', { name: 'Agents' }).count()).toBe(0);
    expect(await pressed()).toEqual(['All agents']);
    await tile(/Needs you/).click();
    expect(await rows.count()).toBe(1);
    expect(await pressed()).toEqual(['Needs you']);
    await tile(/Running/).click();
    expect(await rows.count()).toBe(2);   // the running session and its subagent
    await shot('6a-filter');
    await choose(runPick, 'Migrate 4 packages · 0 of 2 done');
    expect(await rows.count()).toBe(2);
    expect(await pressed()).toEqual([]);
    await choose(projectPick, `${path.basename(other)} (1)`);
    expect(await rows.count()).toBe(1);
    expect(await chosen(runPick)).toBe('');
    expect(await board.getByRole('button', { name: 'Forget run…' }).count()).toBe(0);
    await tile(/Needs you/).click();
    expect(await rows.count()).toBe(1);
    expect(await rows.first().getAttribute('data-state')).toBe('need');
    expect(await chosen(projectPick)).toBe('');
    await tile(/All agents/).click();
    expect(await rows.count()).toBe(6);

    // 3b. at 1100x760 no row is cut off sideways, with and without the detail panel
    const cut = () => page.evaluate(`[...document.querySelectorAll('.page, .agsum, .ag, .ag .acts')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)`);
    await page.setViewportSize({ width: 1100, height: 760 });
    expect(await cut()).toEqual([]);
    await rows.first().locator('.agline').click();
    await page.getByRole('complementary', { name: /^Agent: / }).waitFor();
    expect(await cut()).toEqual([]);
    await rows.first().locator('.agline').click();
    await page.getByRole('complementary', { name: /^Agent: / }).waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 1440, height: 900 });

    // 4. Allow from the row answers the question and does not open the session
    await asking.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => answered.length, { timeout: W }).toBe(1);
    expect(answered[0]).toEqual({ questionId: 'q1', answer: 'y' });
    expect(await page.getByRole('main', { name: 'Agents' }).count()).toBe(1);

    // 5. Stop on a running row sends the stop card and opens nothing; a subagent row has no Stop
    const working = rows.filter({ has: page.getByRole('button', { name: 'Refactor the rail' }) });
    await working.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => cards.length, { timeout: W }).toBe(1);
    expect(cards[0]).toEqual({ kind: 'stop', text: '' });
    expect(await sub.getByRole('button', { name: 'Stop' }).count()).toBe(0);
    expect(await page.getByRole('complementary', { name: /^Agent: / }).count()).toBe(0);

    // 6. a click on a row opens its panel: steps, live tail, budget, steer
    await working.locator('.agline').click();
    const panel = page.getByRole('complementary', { name: 'Agent: Refactor the rail' });
    await panel.waitFor();
    expect(await panel.locator('.slist li').count()).toBe(3);
    expect(await panel.locator('.slist li[aria-current="step"]').innerText()).toContain('plan');
    expect(await panel.locator('.tail').innerText()).toContain('› Edit Rail.tsx');
    expect((await panel.locator('.agmeter').innerText()).replace(/\s+/g, ' ')).toMatch(/^0 \/ 40 turns · 0m \d\ds \/ 60m · \$0\.0000 \/ \$3\.00$/);
    await shot('6b-panel');
    await panel.getByRole('textbox', { name: 'Steer the agent' }).fill('use BigInt');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => steered.length, { timeout: W }).toBe(1);
    expect(steered[0]).toEqual({ text: 'use BigInt' });
    expect(await panel.getByRole('button', { name: 'Stop' }).count()).toBe(0);   // Stop is on the row, once

    // 6b. Changes (B7): the branch is on the row, the panel lists the files, a click opens the diff in main, Back returns
    expect(await working.locator('.who').innerText()).toContain('main');
    expect(await rows.filter({ has: page.getByRole('button', { name: 'Explain the fence' }) }).getByRole('button', { name: /^Changes of/ }).count()).toBe(0);   // not a repo: nothing to show
    await panel.locator('.file', { hasText: 'a.txt' }).waitFor();
    expect((await panel.locator('.lab', { hasText: 'Changes' }).innerText()).replace(/\s+/g, ' ')).toBe('Changes · 3 files +1 −1');   // a.txt, new.txt, and the playbook file the test wrote
    await shot('7-panel');
    await panel.locator('.file', { hasText: 'a.txt' }).click();
    const changes = page.getByRole('main', { name: 'Changes' });
    await changes.waitFor();
    expect(await changes.locator('.dl.del').innerText()).toBe('-one');
    expect(await changes.locator('.dl.add').innerText()).toBe('+two');
    expect(await changes.locator('.dl.hunk').count()).toBe(1);
    await shot('7-changes');
    await changes.getByRole('navigation', { name: 'Changed files' }).locator('.file', { hasText: 'new.txt' }).click();
    await changes.locator('.dl.add', { hasText: '+fresh' }).waitFor();   // a new file reads as all-added lines (wait for ITS diff: a.txt's lines stay until it lands)
    expect(await changes.locator('.dl.del').count()).toBe(0);
    await changes.getByRole('button', { name: 'Back' }).click();
    await board.waitFor();
    // from the row: that chat's own Changes view (its jobs picker, the address holds c=), not the whole folder's; Escape closes it and leaves the chat
    await working.getByRole('button', { name: 'Changes of Refactor the rail' }).click();
    await changes.waitFor();
    expect(await chosen(changes.getByRole('combobox', { name: 'Show' }))).toBe('folder');
    expect(page.url()).toMatch(/s=[0-9a-f]+/);
    expect(page.url()).toContain('c=folder');
    await changes.locator('h2', { hasText: 'Changes' }).waitFor();
    await page.keyboard.press('Escape');
    await changes.waitFor({ state: 'detached' });
    expect(page.url()).not.toContain('c=');
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: /^Agents/ }).click();
    await board.waitFor();
    await panel.waitFor();   // the panel was open and still is
    // the question sits in the panel of the waiting row, and Allow there answers it
    await asking.locator('.agline').click();
    const askPanel = page.getByRole('complementary', { name: 'Agent: Uploads over 5 GB fail' });
    await askPanel.getByRole('region', { name: /^tool question/ }).getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => answered.length, { timeout: W }).toBe(2);
    expect(await askPanel.getByRole('button', { name: 'Stop', exact: true }).count()).toBe(0);   // a card offers Stop: one Stop on screen
    await askPanel.getByRole('button', { name: 'Open the chat' }).focus();
    await page.keyboard.press('Escape');
    await askPanel.waitFor({ state: 'detached' });

    // 7. picking the parallel run puts the group's panel (counts, cost, cap) above its two tasks; a task opens a panel
    expect(await board.locator('.group.parallel').count()).toBe(0);
    await choose(runPick, 'Migrate 4 packages · 0 of 2 done');
    const group = page.locator('.agwrap .group.parallel', { hasText: 'Migrate 4 packages' });
    await group.waitFor();
    await group.getByRole('spinbutton', { name: 'Cap in USD' }).waitFor();
    expect(await page.locator('.agents .ag').count()).toBe(2);
    await page.locator('.agents .ag .agname').first().click();
    const task = page.getByRole('complementary', { name: /^Agent: (core|app)$/ });
    await task.waitFor();
    await shot('6b-group');
    await task.getByRole('button', { name: 'Open the chat' }).focus();
    await page.keyboard.press('Escape');   // Escape closes the panel
    await task.waitFor({ state: 'detached' });
    await tile(/All agents/).click();   // the filter back to all, for the rows below

    // 8. Run in parallel opens the start form in a popover, aimed at the project filter
    const run = page.getByRole('main', { name: 'Agents' }).getByRole('button', { name: 'Run in parallel' });   // W53: in the page's header
    expect(await run.getAttribute('title')).toBe('Split one job into tasks and run them at the same time');
    await run.click();
    const form = page.getByRole('dialog', { name: 'Run in parallel' });
    await form.getByRole('textbox', { name: 'One task per line' }).waitFor();
    expect(await form.getByRole('button', { name: 'Parallel run' }).count()).toBe(0);
    // not through shot(): its theme button closes the popover
    if (process.env.SHOTS) await page.screenshot({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/plan/shots/ui', `b6b-start-${await page.locator('html').getAttribute('data-theme')}.png`) });
    await page.keyboard.press('Escape');
    await form.waitFor({ state: 'detached' });

    // 9. reduced motion: nothing on the board moves
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate('document.getAnimations({ subtree: true }).length')).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // 10. a row's panel opens the session on Chat and the Sessions list comes back
    await rows.filter({ has: page.getByRole('button', { name: 'Explain the fence' }) }).locator('.st').click();   // this row has no line to click, and nothing spent to show
    await page.getByRole('complementary', { name: 'Agent: Explain the fence' }).getByRole('button', { name: 'Open the chat' }).click();    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    expect(page.url()).toContain(`s=${calm}`);

    // 11. unsaved Code text: the Agents button asks first; a dismissed question leaves the text where it was
    await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'Refactor the rail' }).click();   // the chat list row, not the tab's Close button
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^bug-fix$/ }) }).click();
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.waitFor();
    await editor.press('End');
    await editor.pressSequentially('\n');
    const typed = await editor.inputValue();
    const dialogs: string[] = [];
    page.once('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
    await page.getByRole('button', { name: /^Agents/ }).first().click();
    await expect.poll(() => dialogs.length, { timeout: W }).toBe(1);
    expect(dialogs[0]).toBe('Discard unsaved changes?');
    expect(await page.getByRole('main', { name: 'Agents' }).count()).toBe(0);
    expect(await editor.inputValue()).toBe(typed);
    // accepted, the board comes up
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: /^Agents/ }).first().click();
    await page.getByRole('main', { name: 'Agents' }).waitFor();

    // 12. Ctrl+K (B8): works from the board and from a textarea, filters, moves with the arrows, Enter goes, Escape gives the focus back
    const bar = page.getByRole('dialog', { name: 'Command bar' });
    const find = bar.getByRole('combobox');
    const options = bar.getByRole('option');
    await page.keyboard.press('Control+k');
    await find.waitFor();
    expect(await page.evaluate("document.activeElement.getAttribute('role')")).toBe('combobox');
    expect(await options.filter({ hasText: /^New chat/ }).count()).toBe(3);   // New chat (Ctrl+T), New chat in another folder and New chat without a project
    expect(await options.filter({ hasText: 'Explain the fence' }).count()).toBe(1);
    await shotOpen('8-ctrlk');
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+k');
    await find.fill('fence');
    expect(await options.count()).toBe(1);
    await shotOpen('8-ctrlk-query');
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+k');
    await find.fill('e');
    expect(await options.nth(0).getAttribute('aria-selected')).toBe('true');
    await page.keyboard.press('ArrowDown');
    expect(await options.nth(1).getAttribute('aria-selected')).toBe('true');
    expect(await find.getAttribute('aria-activedescendant')).toBe(await options.nth(1).getAttribute('id'));
    await page.keyboard.press('ArrowUp');
    expect(await options.nth(0).getAttribute('aria-selected')).toBe('true');
    await find.fill('fence');
    await page.keyboard.press('Enter');
    await bar.waitFor({ state: 'detached' });
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    expect(page.url()).toContain(`s=${calm}`);
    // inside the textarea, and Escape returns the focus to it
    const message = page.getByRole('textbox', { name: 'Message' });
    await message.focus();
    await page.keyboard.press('Control+k');
    await find.waitFor();
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    expect(await page.evaluate("document.activeElement.getAttribute('aria-label')")).toBe('Message');
    // a session is open: its playbooks are offered, as Run
    await page.keyboard.press('Control+k');
    await options.filter({ hasText: 'Run bug-fix' }).waitFor();
    await page.keyboard.press('Escape');
    // the sidebar row opens it too
    await shot('8-search-row');
    await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: /^Search/ }).click();
    await find.waitFor();
    await find.fill('theme');
    const before = await page.locator('html').getAttribute('data-theme');
    await page.keyboard.press('Enter');
    await bar.waitFor({ state: 'detached' });
    expect(await page.locator('html').getAttribute('data-theme')).not.toBe(before);
    // the leave guard: Agents from the bar asks about unsaved text first
    await page.keyboard.press('Control+k');
    await find.fill('agents');
    await page.keyboard.press('Enter');
    await page.getByRole('main', { name: 'Agents' }).waitFor();

    // 13. notifications (B8): opt-in from the status bar, asks only on the click, tells about a session that now waits, a click selects it
    const bell = page.getByRole('contentinfo').getByRole('button', { name: /^Alerts (on|off)$/ });
    expect(await bell.getAttribute('aria-pressed')).toBe('false');
    expect(await page.evaluate('window.__notes.length')).toBe(0);
    expect(await page.evaluate('Notification.permission')).toBe('default');   // nothing asked yet
    await bell.click();
    await expect.poll(() => bell.getAttribute('aria-pressed'), { timeout: W }).toBe('true');
    expect(await page.evaluate('localStorage.getItem("reins-notify")')).toBe('1');
    await page.evaluate('window.__focused = true');
    plain(calm, 'status', { status: 'waiting' });
    await page.evaluate('window.__es.at(-1).dispatchEvent(new Event("error"))');
    await page.waitForTimeout(2500);   // the reconnect and its replay
    expect(await page.evaluate('window.__notes.length')).toBe(0);   // the window is focused: nothing shows
    plain(calm, 'status', { status: 'idle' });
    await page.evaluate('window.__es.at(-1).dispatchEvent(new Event("error"))');
    await page.waitForTimeout(2500);
    plain(calm, 'status', { status: 'waiting' });
    await page.evaluate('window.__focused = false');
    await page.evaluate('window.__es.at(-1).dispatchEvent(new Event("error"))');
    await expect.poll(() => page.evaluate('window.__notes.length'), { timeout: W }).toBe(1);
    expect(await page.evaluate('window.__notes[0].title')).toBe('Explain the fence');
    expect(await page.evaluate('window.__notes[0].tag')).toBe(calm);
    await page.locator('.rail .item', { hasText: 'Refactor the rail' }).click();
    await expect.poll(() => page.url(), { timeout: W }).toContain(`s=${works}`);
    await page.evaluate('window.Notification.last.onclick()');
    await expect.poll(() => page.url(), { timeout: W }).toContain(`s=${calm}`);
    // off again
    await bell.click();
    expect(await bell.getAttribute('aria-pressed')).toBe('false');
    expect(await page.evaluate('localStorage.getItem("reins-notify")')).toBe('0');

    expect(errors).toEqual([]);
  }, T);
});
