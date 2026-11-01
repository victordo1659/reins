// B6a: the Agents board is the landing page. Rows, the summary, the sidebar filter, Allow from a row, the leave guard, reduced motion.
// Headless Chromium against a real server. Sessions are seeded in the log (no engine starts), as canvas-chips.browser.test does.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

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

describe.skipIf(skip)('the Agents board (B6a)', () => {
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
    fs.mkdirSync(path.join(reins, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(reins, '.reins', 'workflows', 'bug-fix.reins.md'), WORKFLOW);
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
      const r = await api('POST', '/api/sessions', { cwd, engine: 'claude-code' });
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
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // SHOTS=1 saves the screenshots of the report (docs/ is not committed)
    const shot = async (name: string) => {
      if (!process.env.SHOTS) return;
      for (const theme of ['dark', 'light']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme) await page.getByRole('button', { name: /^Use the (light|dark) theme$/ }).click();
        await page.waitForTimeout(400);   // the theme's colour transition
        await page.screenshot({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/plan/shots/ui', `b6a-${name}-${theme}.png`) });
      }
    };
    const answered: Array<Record<string, unknown>> = [];
    await page.route('**/api/sessions/*/answer', async (route) => { answered.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });

    // 1. no session in the address: the board, with the Agents button pressed and a dot for the question
    await page.goto(srv.url);
    const board = page.getByRole('main', { name: 'Agents' });
    await board.waitFor();
    expect(await page.getByRole('button', { name: /^Agents/ }).first().getAttribute('aria-pressed')).toBe('true');
    expect(await page.getByRole('button', { name: 'Agents, needs you' }).count()).toBe(1);
    const rows = board.locator('.ag');
    await expect.poll(() => rows.count(), { timeout: W }).toBe(6);   // 3 sessions, 1 subagent, 2 tasks
    const sum = await board.locator('.agsum').innerText();
    expect(sum.replace(/\s+/g, ' ')).toMatch(/^1 Needs you 1 Running 0 Done today \$0\.31 Spent today$/);

    // 2. the rows: the question is the line, the subagent nests, the group title stands over the tasks
    const asking = rows.filter({ has: page.getByRole('button', { name: 'Uploads over 5 GB fail' }) });
    expect(await asking.locator('.agline').innerText()).toBe('Wants to run npm test');
    expect(await asking.locator('.agmeter').innerText()).toContain('1 turn · $0.31 of $4');
    expect(await asking.locator('.agsteps i').count()).toBe(3);
    const sub = board.locator('.agsub .ag');
    expect(await sub.count()).toBe(1);
    expect(await sub.innerText()).toContain('Reviewer');
    await board.locator('.aggroup', { hasText: 'Migrate 4 packages' }).waitFor();
    expect(await board.locator('.ag[data-state="need"]').count()).toBe(1);

    await shot('agents');

    // 3. the sidebar is the one filter
    const side = page.getByRole('complementary', { name: 'Agents' });
    await side.getByRole('button', { name: /^Needs you/ }).click();
    expect(await rows.count()).toBe(1);
    await side.getByRole('button', { name: /^Running/ }).click();
    expect(await rows.count()).toBe(2);   // the running session and its subagent
    await shot('filter');
    await side.getByRole('button', { name: /^Migrate 4 packages/ }).click();
    expect(await rows.count()).toBe(2);
    await side.getByRole('button', { name: new RegExp(`^${path.basename(other)}`) }).click();
    expect(await rows.count()).toBe(1);
    await side.getByRole('button', { name: /^All agents/ }).click();
    expect(await rows.count()).toBe(6);

    // 4. Allow from the row answers the question and does not open the session
    await asking.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => answered.length, { timeout: W }).toBe(1);
    expect(answered[0]).toEqual({ questionId: 'q1', answer: 'y' });
    expect(await page.getByRole('main', { name: 'Agents' }).count()).toBe(1);

    // 5. reduced motion: nothing on the board moves
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate('document.getAnimations({ subtree: true }).length')).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // 6. a click on the row opens the session on Chat and the Sessions list comes back
    await rows.filter({ has: page.getByRole('button', { name: 'Explain the fence' }) }).click();
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await page.getByRole('navigation', { name: 'Sessions' }).waitFor();
    expect(page.url()).toContain(`s=${calm}`);

    // 7. unsaved Code text: the Agents button asks first; a dismissed question leaves the text where it was
    await page.getByRole('button', { name: 'Refactor the rail' }).click();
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

    expect(errors).toEqual([]);
  }, T);
});
