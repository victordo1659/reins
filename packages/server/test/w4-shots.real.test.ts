// W4 S1: screenshots of the self-growing UI for the orchestrator to look at. Off unless REINS_SHOTS=1.
// Saves spike/tmp/w4-shots/<name>.png (1280x800) from the built app against a real server with the fake memory backend. No engine starts.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { parseWorkflow, type RunSnapshot } from '@reins/core';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Draft } from '../src/growth-types.js';
import type { MemoryFactory } from '../src/mods/types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w4-shots');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 300_000;
const W = 15_000;
const VIEW = { width: 1280, height: 800 };
const DAY = 86_400_000;
const FINISHED = ['do', 'ne'].join('');
const WF = '---\nreins: 1\nname: sample\ntask: Add CSV export\nbudget: { turns: 10, minutes: 10 }\n---\n\n## phase plan\n> Plan the export.\n\n## phase build\n> Build the export.\n';
// every counter the receipt row reads, so the chat page can draw it
const COUNTS = Object.fromEntries(['gatesHeld', 'totalRefusals', 'guardRefusals', 'readOnlyRefusals', 'loopAttempts', 'liveCardsDelivered', 'autoCardsFired', 'knowlRecalls', 'knowlStores', 'knowlSkipped'].map((k) => [k, 0]));
const RECEIPT = { workflow: 'sample', status: FINISHED, totalTurns: 3, totalTimeMs: 61_000, totalCostUsd: 0.5, unpricedTurns: 0, verifyResults: { passed: 1, failed: 0 }, ...COUNTS };
const SHOTS = ['01-tabs-with-counts', '02-preferences', '03-draft-playbook', '04-draft-problems', '05-draft-hide', '06-recent-changes', '07-chat-draft-row', '08-settings-memory', '09-drafts-memory-off', '10-chat-memory-line'];

describe.skipIf(skip)('W4 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the tabs, preferences, drafts, tidy, changes, chat rows and settings', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const folder = tmpDir();
    const f = fakeMemory();
    // the fake as a real backend behaves: a hidden note is hidden, a shown one is live again
    const factory: MemoryFactory = (host) => {
      const b = f.factory(host);
      const { hide } = b;
      b.hide = async (s, id, hidden) => { await hide(s, id, hidden); const it = f.items.find((i) => i.id === id)!; it.hidden = hidden; it.live = !hidden; };
      return b;
    };
    f.items.push(
      { id: 'k_1', kind: 'alpha', title: 'Uploads go through the signed-URL route', text: 'Large files go straight to storage; the API only issues the URL.', own: true, live: true },
      { id: 'k_2', kind: 'beta', title: 'The retry test needs the fake clock', text: 'upload-retry.test.ts reads the wall clock and fails one run in ten.', own: true, live: true },
      { id: 'k_3', kind: 'alpha', title: 'Error words are written for the user', text: 'Say what happened and what to do next, in one line.', own: true, live: true },
    );
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: factory,
    });
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, json: await r.json() as any };
    };
    const made = await call('POST', '/api/sessions', { cwd: folder, engine: 'claude-code' });
    expect(made.status).toBe(200);
    const sid = made.json.id as string;

    // a finished run with a receipt, two playbook drafts from it, a note draft from an agent, three preferences
    store.createRun({ id: 'r1', workflowPath: path.join(tmpDir(), 'r1.reins.md'), cwd: folder });
    store.saveSnapshot('r1', { workflow: parseWorkflow(WF).workflow!, status: FINISHED, commandResults: [{ exitCode: 0 }], events: [] } as unknown as RunSnapshot);
    store.appendLog(sid, { type: 'message', data: { text: 'Export the report as CSV.' } });
    store.appendLog(sid, { type: 'memory', data: { op: 'recall', by: 'reins', backend: 'fake-memory', query: 'export the report', items: [{ id: 'k_1', kind: 'alpha', title: 'Uploads go through the signed-URL route' }], prefs: 1, tokens: 142, ms: 31, feedback: true } });
    store.appendLog(sid, { type: 'say', data: { text: 'Done: the report exports as CSV.' } });
    store.appendLog(sid, { type: 'receipt', runId: 'r1', data: RECEIPT });
    const draftOf = async (name?: string) => {
      const r = await call('POST', '/api/drafts', { cwd: folder, sessionId: sid, runId: 'r1' });
      expect(r.status).toBe(200);
      const d = r.json.draft as Draft;
      if (name) expect((await call('PUT', `/api/drafts/${d.id}`, { cwd: folder, name })).status).toBe(200);
      return d;
    };
    await draftOf();
    await draftOf('second-flow');
    const note: Draft = { id: 'd_0000000a', store: 'fake-store', cwd: folder, by: 'agent', state: 'open', title: 'Rate limit', createdAt: Date.now() - 3_600_000, sessionId: sid, body: { what: 'note', title: 'Rate limit', text: 'The API allows 50 calls a second.', agent: 'a1' } };
    store.putDraft(note);
    for (const text of ['Answer in short plain sentences.', 'Commit one change at a time.', 'Say what you could not check.']) {
      expect((await call('POST', '/api/memory/preferences', { cwd: folder, text })).status).toBe(200);
    }
    store.touchUsage('fake-store', f.items.map((i) => ({ id: i.id, title: i.title })), Date.now() - 40 * DAY, 'seen');
    // the chat goes on: a draft row and a second memory line (it makes the cost line)
    store.appendLog(sid, { type: 'draft', data: { id: note.id, what: 'note', title: 'Rate limit', by: 'agent', agent: 'a1' } });
    store.appendLog(sid, { type: 'memory', data: { op: 'recall', by: 'reins', backend: 'fake-memory', query: 'totals', items: [], tokens: 3500, ms: 12 } });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const shoot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    const tabs = page.getByRole('tablist');
    const waiting = page.getByRole('list', { name: 'Waiting for you' });
    const open = (title: string) => waiting.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Open', exact: true });
    const gotoSession = async () => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${sid}`)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Sessions' }).waitFor();
    };
    const openMemory = async () => {
      await page.getByRole('button', { name: 'Memory', exact: true }).click();
      await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    };

    // 01 and 02: the tabs with their counts, the preference list
    await gotoSession();
    await openMemory();
    await expect.poll(() => tabs.getByRole('tab', { name: /^Preferences/ }).innerText()).toBe('Preferences 3');
    await expect.poll(() => tabs.getByRole('tab', { name: /^Drafts/ }).innerText()).toBe('Drafts 3');
    await page.getByRole('listbox', { name: 'Notes' }).getByRole('option').first().waitFor();
    await shoot('01-tabs-with-counts');
    await tabs.getByRole('tab', { name: /^Preferences/ }).click();
    await page.getByRole('list', { name: 'Preferences' }).getByText('Commit one change at a time.').waitFor();
    await shoot('02-preferences');

    // 03 and 04: a playbook draft with its diff and target (one step unticked), then one with problems
    await tabs.getByRole('tab', { name: /^Drafts/ }).click();
    await waiting.waitFor();
    await press(open('add-csv-export'));
    await page.getByRole('heading', { name: 'Draft playbook' }).waitFor();
    await page.locator('.memd-target').waitFor();
    const steps = page.getByRole('list', { name: 'Steps' });
    await steps.getByRole('listitem').first().waitFor();
    await steps.getByRole('checkbox', { name: /plan/i }).uncheck();
    await expect.poll(() => page.locator('.memd-diff [data-op="-"]', { hasText: 'Plan the export.' }).count()).toBe(1);
    await shoot('03-draft-playbook');
    await page.keyboard.press('Escape');
    await waiting.waitFor();
    await press(open('second-flow'));
    await page.getByRole('heading', { name: 'Draft playbook' }).waitFor();
    await press(page.getByRole('button', { name: 'Edit text', exact: true }));
    await page.getByRole('textbox', { name: 'Draft text' }).fill('this is not a playbook');
    await press(page.getByRole('button', { name: 'Save text', exact: true }));
    await page.getByRole('list', { name: 'Problems' }).getByRole('listitem').first().waitFor();
    await shoot('04-draft-problems');
    await press(page.getByRole('button', { name: 'Discard', exact: true }));
    await waiting.waitFor();

    // 05 and 06: the tidy pass proposes the three old notes; Hide ticked; Recent changes lists them
    await press(page.getByRole('button', { name: 'Tidy now', exact: true }));
    const hideRow = waiting.getByRole('listitem').filter({ hasText: 'Hide 3 notes not used lately' });
    await hideRow.waitFor();
    await press(hideRow.getByRole('button', { name: 'Open', exact: true }));
    const picks = page.getByRole('group', { name: 'Notes to hide' });
    await picks.getByRole('checkbox').first().waitFor();
    await expect.poll(() => picks.getByRole('checkbox').count()).toBe(3);
    await shoot('05-draft-hide');
    await press(page.getByRole('button', { name: 'Hide ticked', exact: true }));
    await page.getByRole('status').getByText('Hid 3 notes.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const changes = page.getByRole('list', { name: 'Recent changes' });
    await changes.waitFor();
    await expect.poll(() => changes.getByRole('listitem').filter({ hasText: 'hidden' }).count()).toBe(3);
    await changes.scrollIntoViewIfNeeded();
    await shoot('06-recent-changes');

    // 07 and 10: the draft row and the memory line with a preference in the chat
    await gotoSession();
    const draftRow = page.locator('.row', { hasText: 'a1 proposed a note: Rate limit.' });
    await draftRow.getByRole('button', { name: 'Review' }).waitFor();
    await draftRow.scrollIntoViewIfNeeded();
    await shoot('07-chat-draft-row');
    const line = page.locator('.mem-row').filter({ hasText: '1 preference' });
    await line.first().waitFor();
    await line.first().scrollIntoViewIfNeeded();
    await shoot('10-chat-memory-line');

    // 08: Settings > Memory with the tidy group and the cost line
    await page.getByRole('button', { name: 'Settings: Providers' }).click();
    const region = page.getByRole('region', { name: 'Memory' });
    await region.waitFor();
    await region.getByText(/^Notes sent in open sessions/).waitFor();
    await region.getByRole('group', { name: 'Tidy' }).waitFor();
    await region.getByText(/^Notes sent in open sessions/).scrollIntoViewIfNeeded();
    await shoot('08-settings-memory');

    // 09: Drafts with memory off; a note draft says why it cannot be approved
    expect((await call('PUT', '/api/memory/settings', { key: 'memory.on', value: false })).status).toBe(200);
    await gotoSession();
    await openMemory();
    await tabs.getByRole('tab', { name: /^Drafts/ }).click();
    await waiting.waitFor();
    await press(open('Rate limit'));
    await press(page.getByRole('button', { name: 'Approve', exact: true }));
    await page.getByRole('status').getByText('Memory is off. Turn it on in Settings.', { exact: true }).waitFor();
    await shoot('09-drafts-memory-off');

    expect(errors).toEqual([]);
    for (const s of SHOTS) expect(fs.existsSync(path.join(OUT, `${s}.png`))).toBe(true);
  }, T);
});
