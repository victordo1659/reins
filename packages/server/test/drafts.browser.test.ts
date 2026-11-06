// W4 D2: the Drafts tab by keyboard, in the built app in headless Chromium against a real server with the fake memory backend.
// One server and one browser boot. Autosave is 300 ms on the page clock, so nothing here waits on the wall clock.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { parseWorkflow, type RunSnapshot } from '@reins/core';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Draft } from '../src/growth-types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 240_000;
const W = 15_000;
const FINISHED = ['do', 'ne'].join('');
const WF = '---\nreins: 1\nname: sample\ntask: Add CSV export\nbudget: { turns: 10, minutes: 10 }\n---\n\n## phase plan\n> Plan it.\n\n## phase build\n> Build it.\n';
// every counter the receipt row reads, so the chat page the editor opens on can draw it
const COUNTS = Object.fromEntries(['gatesHeld', 'totalRefusals', 'guardRefusals', 'readOnlyRefusals', 'loopAttempts', 'liveCardsDelivered', 'autoCardsFired', 'knowlRecalls', 'knowlStores', 'knowlSkipped'].map((k) => [k, 0]));
const RECEIPT = { workflow: 'sample', status: FINISHED, totalTurns: 3, totalTimeMs: 1000, totalCostUsd: 0.5, unpricedTurns: 0, verifyResults: { passed: 0, failed: 0 }, ...COUNTS };
const OFF = 'Memory is off. Turn it on in Settings.';

describe.skipIf(skip)('W4 D2 the Drafts tab by keyboard', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('opens, edits, approves and discards drafts; opens the saved file in the editor; speaks memory off', async () => {
    const folder = tmpDir();
    const home = tmpDir();
    const f = fakeMemory();
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: home, appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: f.factory,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, json: await r.json() as any };
    };
    const made = await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-code' });
    expect(made.status).toBe(200);
    const sessionId = made.json.id as string;
    store.createRun({ id: 'r1', workflowPath: path.join(home, 'runs', 'r1.reins.md'), cwd: folder });
    store.saveSnapshot('r1', { workflow: parseWorkflow(WF).workflow!, status: FINISHED, commandResults: [{ exitCode: 0 }], events: [] } as unknown as RunSnapshot);
    store.appendLog(sessionId, { type: 'receipt', runId: 'r1', data: RECEIPT });
    const draftOf = async (name?: string) => {
      const r = await call('POST', '/api/drafts', { cwd: folder, sessionId, runId: 'r1' });
      expect(r.status).toBe(200);
      const d = r.json.draft as Draft;
      if (name) expect((await call('PUT', `/api/drafts/${d.id}`, { cwd: folder, name })).status).toBe(200);
      return d;
    };
    const wfA = await draftOf();   // add-csv-export
    const wfB = await draftOf('second-flow');
    const noteDraft = (id: string, title: string): Draft => ({ id, store: 'fake-store', cwd: folder, by: 'agent', state: 'open', title, createdAt: 1, sessionId, body: { what: 'note', title, text: 'The API allows 50 calls a second.', agent: 'helper' } });
    store.putDraft(noteDraft('d_0000000a', 'Rate limit'));

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await context.newPage();
    await page.clock.install();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const decides: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/decide')) decides.push(r.url()); });

    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    const focused = (l: Locator) => l.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'));
    const tabs = page.getByRole('tablist');
    const draftsTab = tabs.getByRole('tab', { name: /^Drafts/ });
    const waiting = page.getByRole('list', { name: 'Waiting for you' });
    const row = (title: string) => waiting.getByRole('listitem').filter({ hasText: title });
    const open = (title: string) => row(title).getByRole('button', { name: 'Open', exact: true });
    const heading = page.getByRole('heading', { name: 'Draft playbook' });
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    const status = page.getByRole('status');
    const same = (a: string, b: string) => expect(path.resolve(a).toLowerCase()).toBe(path.resolve(b).toLowerCase());
    const target = async () => (await page.locator('.memd-path').getAttribute('title'))!;
    const saved = (id: string) => page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes(`/api/drafts/${id}`));

    // 1. Memory, Drafts: the count, the waiting list (newest first), a row names its kind
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    await press(page.getByRole('button', { name: 'Memory', exact: true }));
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    await expect.poll(() => draftsTab.innerText()).toBe('Drafts 3');
    await draftsTab.click();
    await page.getByRole('heading', { name: 'Waiting for you' }).waitFor();
    await expect.poll(() => waiting.getByRole('listitem').count()).toBe(3);
    expect(await waiting.getByRole('listitem').first().innerText()).toContain('second-flow');
    expect(await row('Rate limit').innerText()).toContain('Note');
    expect(await row('add-csv-export').innerText()).toContain('Playbook');

    // 2. [Open] by keyboard: focus is on the draft heading; the source line, the steps, the target
    await press(open('add-csv-export'));
    await heading.waitFor();
    await expect.poll(() => focused(heading)).toBe(true);
    await page.getByText(/^from run r1, /).waitFor();
    expect(await page.getByText(/^from run r1, /).innerText()).toContain('$0.50');
    const steps = page.getByRole('list', { name: 'Steps' });
    await steps.getByRole('listitem').first().waitFor();
    expect(await steps.getByRole('listitem').count()).toBe(2);
    same(await target(), path.join(folder, '.reins', 'workflows', 'add-csv-export.reins.md'));
    const planStep = steps.getByRole('checkbox', { name: /plan/i });
    expect(await planStep.isChecked()).toBe(true);
    const gone = page.locator('.memd-diff [data-op="-"]', { hasText: 'Plan it.' });
    expect(await gone.count()).toBe(0);
    expect(await page.locator('.memd-diff [data-op="="]', { hasText: 'Plan it.' }).count()).toBe(1);
    // polish: the name is not a change the user made; the comparison says what it compares; Save to sits on its own row under Name; Saves to has its own label and the folder in bold
    expect(await page.locator('.memd-diff [data-op]', { hasText: /name: / }).count()).toBe(0);
    await page.getByText('Changes from the run', { exact: true }).waitFor();
    const under = async (a: Locator, b: Locator) => (await b.boundingBox())!.y >= (await a.boundingBox())!.y + (await a.boundingBox())!.height;
    expect(await under(name, page.getByRole('radiogroup', { name: 'Save to' }))).toBe(true);
    await page.locator('.memd-target').getByText('Saves to', { exact: true }).waitFor();
    expect(await page.locator('.memd-path strong').innerText()).toBe(path.basename(folder));
    expect((await page.locator('.memd-path').innerText()).length).toBeLessThan((await target()).length);
    const approveBtn = page.getByRole('button', { name: 'Approve', exact: true });
    expect(await approveBtn.getAttribute('aria-disabled')).toBeNull();

    // 3. untick a step: 300 ms later the diff shows its lines as removed
    await planStep.focus();
    await page.keyboard.press('Space');
    let reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(() => gone.count()).toBe(1);
    expect(await page.locator('.memd-diff [data-op="="]', { hasText: 'Plan it.' }).count()).toBe(0);
    await planStep.focus();
    await page.keyboard.press('Space');
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(() => gone.count()).toBe(0);

    // 4. type in Name: the caret stays across the reply; Saves to follows the name
    await name.focus();
    await page.keyboard.press('Home');
    await page.keyboard.type('zz');
    const caret = () => name.evaluate((el) => (el as unknown as { selectionStart: number }).selectionStart);
    expect(await caret()).toBe(2);
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(async () => (await target()).endsWith('zzadd-csv-export.reins.md')).toBe(true);
    expect(await caret()).toBe(2);
    expect(await name.inputValue()).toBe('zzadd-csv-export');
    await name.fill('csv-tool');
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(async () => (await target()).endsWith('csv-tool.reins.md')).toBe(true);
    same(await target(), path.join(folder, '.reins', 'workflows', 'csv-tool.reins.md'));
    // a name the server would refuse is not sent: the page says so and the file name stays
    await name.fill('Bad Name');
    await page.clock.runFor(300);
    await page.getByText('A name has lowercase letters, digits and dashes, and at most 64 characters.', { exact: true }).waitFor();
    expect(await target()).toContain('csv-tool.reins.md');
    await name.fill('csv-tool');
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    // Save to: all my projects points into the home folder
    await page.getByRole('radio', { name: 'all my projects' }).check();
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(async () => path.resolve(await target()).toLowerCase().startsWith(path.resolve(home).toLowerCase())).toBe(true);
    await page.getByRole('radio', { name: 'this project' }).check();
    reply = saved(wfA.id);
    await page.clock.runFor(300);
    await reply;
    await expect.poll(async () => path.resolve(await target()).toLowerCase().startsWith(path.resolve(folder).toLowerCase())).toBe(true);

    // 5. type a new name and press Approve at once, while the save of that name is still on its way: the file takes the new name, and the late reply does not replace the Saved to line
    const draftUrl = (u: URL) => u.pathname.startsWith('/api/drafts/');
    await page.route(draftUrl, async (route) => {
      if (route.request().method() !== 'PUT') { await route.continue(); return; }
      await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    await name.fill('final-tool');
    await page.clock.runFor(300);   // the save has left and is slow; Approve is pressed with it in flight
    await press(page.getByRole('button', { name: 'Approve', exact: true }));
    await status.getByText('Saved to .reins/workflows/final-tool.reins.md.', { exact: true }).waitFor();
    await page.waitForTimeout(900);
    await page.unroute(draftUrl);
    expect(await status.innerText()).toBe('Saved to .reins/workflows/final-tool.reins.md.');
    await expect.poll(() => focused(status)).toBe(true);
    expect(fs.existsSync(path.join(folder, '.reins', 'workflows', 'final-tool.reins.md'))).toBe(true);
    expect(await page.getByRole('button', { name: 'Approve', exact: true }).count()).toBe(0);

    // 6. [Open in editor]: the Playbook side shows that file in Code, with its text
    await press(page.getByRole('button', { name: 'Open in editor', exact: true }));
    await page.locator('.ebar b', { hasText: 'final-tool.reins.md' }).waitFor();
    expect(await page.getByRole('tab', { name: 'Code', exact: true }).getAttribute('aria-selected')).toBe('true');
    await expect.poll(() => page.getByRole('textbox', { name: 'Playbook text' }).inputValue()).toContain('name: final-tool');

    // 7. back on a fresh page (no session picked, the editor state of the folder not loaded): Decided, [Open], [Open in editor]
    const fresh = await context.newPage();
    fresh.setDefaultTimeout(W);
    fresh.on('pageerror', (e) => errors.push(e.message));
    fresh.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await fresh.goto(srv.url);
    await fresh.getByRole('main', { name: 'Agents' }).waitFor();
    await fresh.getByRole('button', { name: 'Memory', exact: true }).click();
    await fresh.getByRole('tab', { name: /^Drafts/ }).click();
    await fresh.getByText(/^Decided/).click();
    await fresh.getByRole('list', { name: 'Decided' }).getByRole('listitem').filter({ hasText: 'final-tool' }).getByRole('button', { name: 'Open', exact: true }).click();
    await fresh.getByRole('status').getByText('Saved to .reins/workflows/final-tool.reins.md.', { exact: true }).waitFor();
    await fresh.getByRole('button', { name: 'Open in editor', exact: true }).click();
    await fresh.locator('.ebar b', { hasText: 'final-tool.reins.md' }).waitFor();
    expect(await fresh.getByRole('tab', { name: 'Code', exact: true }).getAttribute('aria-selected')).toBe('true');
    await expect.poll(() => fresh.getByRole('textbox', { name: 'Playbook text' }).inputValue()).toContain('name: final-tool');
    await fresh.close();

    // 8. back to Memory on the first page; Escape from an open draft returns focus to its [Open]
    await press(page.getByRole('button', { name: 'Memory', exact: true }));
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    await draftsTab.click();
    await waiting.waitFor();
    await press(open('second-flow'));
    await expect.poll(() => focused(heading)).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => focused(open('second-flow'))).toBe(true);

    // 9. a draft with an error: hand edit the text, the problem shows, Approve says so and sends nothing
    await press(open('second-flow'));
    await expect.poll(() => focused(heading)).toBe(true);
    await press(page.getByRole('button', { name: 'Edit text', exact: true }));
    const text = page.getByRole('textbox', { name: 'Draft text' });
    await expect.poll(() => focused(text)).toBe(true);
    await text.fill('this is not a playbook');
    await press(page.getByRole('button', { name: 'Save text', exact: true }));
    const problems = page.getByRole('list', { name: 'Problems' });
    await problems.getByRole('listitem').first().waitFor();
    const first = await problems.getByRole('listitem').first().innerText();
    // polish: Approve is dimmed and marked unavailable, and the problem stands next to it
    expect(await page.getByRole('button', { name: 'Approve', exact: true }).getAttribute('aria-disabled')).toBe('true');
    expect(await page.locator('.memd-actions .memd-why').innerText()).toMatch(/^Fix the errors first: /);
    await press(page.getByRole('button', { name: 'Approve', exact: true }));
    await expect.poll(() => status.innerText()).toMatch(/^Fix the errors first: /);
    expect(await status.innerText()).toContain(first.replace(/^\w+: /, '').slice(0, 20));
    expect(decides.length).toBe(1);   // the one Approve of step 5
    expect(await focused(status)).toBe(true);

    // 10. Discard the first of two waiting drafts: focus goes to the next one's [Open]
    await press(page.getByRole('button', { name: 'Discard', exact: true }));
    await waiting.waitFor();
    await expect.poll(() => row('second-flow').count()).toBe(0);
    await expect.poll(() => focused(open('Rate limit'))).toBe(true);
    expect(store.getDraft(wfB.id)?.state).toBe('discarded');

    // 11. a note draft: title and text are editable (autosave), Approve makes one write with the note purpose
    await press(open('Rate limit'));
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    const body = page.getByRole('textbox', { name: 'Text', exact: true });
    await expect.poll(() => title.inputValue()).toBe('Rate limit');
    expect(await body.inputValue()).toBe('The API allows 50 calls a second.');
    await title.fill('Rate limit is 50 a second');
    reply = saved('d_0000000a');
    await page.clock.runFor(300);
    await reply;
    expect((store.getDraft('d_0000000a')!.body as { title: string }).title).toBe('Rate limit is 50 a second');
    await press(page.getByRole('button', { name: 'Approve', exact: true }));
    await status.getByText('Saved to memory.', { exact: true }).waitFor();
    await expect.poll(() => focused(status)).toBe(true);
    expect(f.writes.map((w) => [w.purpose, w.title])).toEqual([['note', 'Rate limit is 50 a second']]);

    // 12. memory off: the workflow draft still lists and opens; a note draft says why it cannot be approved, and sends nothing
    const wfC = await draftOf('third-flow');
    store.putDraft(noteDraft('d_0000000b', 'Second note'));
    expect((await call('PUT', '/api/memory/settings', { key: 'memory.on', value: false })).status).toBe(200);
    await page.getByRole('button', { name: 'Sessions', exact: true }).click();
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    await draftsTab.click();
    await waiting.waitFor();
    await row('third-flow').waitFor();
    await row('Second note').waitFor();
    const before = decides.length;
    // polish: the off words are above the list at once, not after a press; Approve and Discard of a note carry them as title and are marked unavailable
    await page.locator('.memd-off').getByText(OFF, { exact: true }).waitFor();
    await press(open('Second note'));
    expect(await page.getByRole('button', { name: 'Approve', exact: true }).getAttribute('aria-disabled')).toBe('true');
    expect(await page.getByRole('button', { name: 'Approve', exact: true }).getAttribute('title')).toBe(OFF);
    expect(await page.getByRole('button', { name: 'Discard', exact: true }).getAttribute('aria-disabled')).toBe('true');
    await press(page.getByRole('button', { name: 'Approve', exact: true }));
    await expect.poll(() => status.innerText()).toBe(OFF);
    await page.keyboard.press('Escape');
    await press(open('third-flow'));
    await heading.waitFor();
    expect(decides.length).toBe(before);
    expect(store.getDraft(wfC.id)?.state).toBe('open');
    expect(store.getDraft('d_0000000b')?.state).toBe('open');
    expect(errors).toEqual([]);
  }, T);
});
