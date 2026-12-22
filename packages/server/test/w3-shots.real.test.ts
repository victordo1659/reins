// W3 S1: screenshots of the memory UI for the orchestrator to look at. Off unless REINS_SHOTS=1.
// Saves spike/tmp/w3-shots/<name>.png (1280x800) from the built app against a real server with the fake memory backend. No engine starts.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { MemoryFactory, MemoryHealth } from '../src/mods/types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';
import { choose } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w3-shots');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 300_000;
const W = 15_000;
const VIEW = { width: 1280, height: 800 };
const CAN: MemoryHealth['can'] = ['pack', 'recall', 'write', 'edit', 'hide', 'feedback', 'history'];
const READY: MemoryHealth = { state: 'ready', version: '1.4.2', can: CAN, kinds: ['decision', 'gotcha', 'convention', 'preference'], statuses: ['active', 'archived'] };

const PLAYBOOK = `---
reins: 1
name: ship-fix
budget: { turns: 10, minutes: 10 }
always: []
---

## phase reproduce
> Reproduce the upload failure.

## phase fix
> Fix it.
`;

const NOTES = [
  { id: 'n_01', kind: 'decision', title: 'Uploads go through the signed-URL route, never the API server', text: 'Large files are sent straight to storage with a signed URL. The API only issues the URL.', own: true, byReins: true, status: 'active', updated: '2026-11-02' },
  { id: 'n_02', kind: 'gotcha', title: 'The retry test is flaky when the clock is not faked', text: 'upload-retry.test.ts reads the wall clock. Use the fake timers helper or it fails one run in ten.', own: true, status: 'active', updated: '2026-10-29' },
  { id: 'n_03', kind: 'convention', title: 'Error words are written for the user, not the log', text: 'Say what happened and what to do next, in one line, no stack text.', own: true, byReins: true, status: 'active', updated: '2026-10-21' },
  { id: 'n_04', kind: 'preference', title: 'Small commits, one change each', text: 'The user wants each commit to hold one change that can be reverted alone.', own: true, status: 'active', updated: '2026-10-18' },
  { id: 'n_05', kind: 'gotcha', title: 'Windows paths: never join with a slash by hand', text: 'Use path.join; a hand-built path broke the packaging step on Windows.', own: true, byReins: true, status: 'active', updated: '2026-10-12' },
  { id: 'n_06', kind: 'decision', title: 'Retries stop after three tries and say why', text: 'A fourth try never helped in the logs; the third failure ends the run with the words.', own: true, status: 'archived', updated: '2026-09-30' },
  { id: 'n_07', kind: 'preference', title: 'Answer in short plain sentences', text: 'No headings for a reply under ten lines.', own: false, store: 'global', status: 'active', updated: '2026-08-14' },
  { id: 'n_08', kind: 'convention', title: 'Tests sit next to the thing they test, named *.test.ts', text: 'Keep a test file in the package test folder, one per module.', own: true, status: 'active', updated: '2026-09-02' },
  { id: 'n_09', kind: 'gotcha', title: 'The old export format is still read by the importer', text: 'Hidden because the format is gone from the product.', own: true, status: 'archived', updated: '2026-07-01' },
];

describe.skipIf(skip)('W3 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the memory page, settings, chat line and node window', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const folderA = tmpDir();
    const folderB = tmpDir();
    fs.mkdirSync(path.join(folderB, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(folderB, '.reins', 'workflows', 'ship-fix.reins.md'), PLAYBOOK);
    const f = fakeMemory({ actions: [{ id: 'check', label: 'Check' }, { id: 'restart', label: 'Restart' }], health: READY });
    f.items.push(...NOTES);
    // a real backend's list leaves hidden notes out unless asked for
    const gone = new Set(['n_09']);
    const factory: MemoryFactory = (host) => {
      const b = f.factory(host);
      const { list } = b;
      b.list = async (s, q) => (await list(s, q)).filter((i) => q.hidden || !gone.has(i.id)).filter((i) => !q.text || `${i.title} ${i.text}`.toLowerCase().includes(q.text.toLowerCase()));
      return b;
    };
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: factory,
    });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const make = async (cwd: string) => {
      const r = await fetch(new URL('/api/sessions', srv!.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd, engine: 'claude-sub' }) });
      expect(r.ok).toBe(true);
      return (await r.json() as { id: string }).id;
    };
    const putOn = (value: boolean) => fetch(new URL('/api/memory/settings', srv!.url), { method: 'PUT', headers: auth, body: JSON.stringify({ key: 'memory.on', value }) });
    const chat = await make(folderA);
    const runSess = await make(folderB);
    const add = (id: string, type: string, data: unknown, runId?: string) => store!.appendLog(id, { type, data, ...(runId ? { runId } : {}) });
    add(chat, 'message', { text: 'Why does the upload retry test fail now and then?' });
    add(chat, 'memory', { op: 'recall', by: 'reins', backend: 'fake-memory', query: 'upload retry test fail', items: [
      { id: 'n_02', kind: 'gotcha', title: 'The retry test is flaky when the clock is not faked' },
      { id: 'n_06', kind: 'decision', title: 'Retries stop after three tries and say why' },
    ], tokens: 214, ms: 38, feedback: true });
    add(chat, 'say', { text: 'It reads the wall clock. Swap in the fake timers helper and the failures stop.' });
    add(runSess, 'run_started', { workflow: 'ship-fix', steps: [{ id: 'reproduce', kind: 'phase' }, { id: 'fix', kind: 'phase' }] }, 'run-s1');
    add(runSess, 'step_started', { step: 'reproduce', parents: [] }, 'run-s1');
    add(runSess, 'memory', { op: 'recall', by: 'reins', backend: 'fake-memory', step: 'reproduce', items: [{ id: 'n_01', kind: 'decision', title: 'Uploads go through the signed-URL route, never the API server' }], tokens: 188, ms: 31 }, 'run-s1');
    add(runSess, 'memory', { op: 'recall', by: 'reins', backend: 'fake-memory', step: 'reproduce', items: [{ id: 'n_02', kind: 'gotcha', title: 'The retry test is flaky when the clock is not faked' }], tokens: 96, ms: 27 }, 'run-s1');
    add(runSess, 'turn_ended', { step: 'reproduce', cost: 0.0123, model: 'claude-haiku-5-5' }, 'run-s1');
    add(runSess, 'step_started', { step: 'fix', parents: [] }, 'run-s1');

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shoot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const memoryButton = page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Memory', exact: true });
    const list = page.getByRole('listbox', { name: 'Notes' });
    const folder = page.getByRole('combobox', { name: 'Folder' });
    const gotoSession = async (id: string) => {
      await page.goto(srv!.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    };
    const openPage = async () => {
      await memoryButton.click();
      await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    };
    const openSettings = async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Memory', exact: true }).click();
      await page.getByRole('region', { name: 'Memory' }).waitFor();
    };

    // 01 to 03: the page
    await gotoSession(chat);
    await openPage();
    await choose(folder, folderA);
    await list.getByRole('option').first().waitFor();
    await expect.poll(() => list.getByRole('option').count()).toBe(8);
    await shoot('01-page-list');
    await list.getByRole('option').filter({ hasText: 'signed-URL' }).first().click();
    await page.getByRole('region', { name: NOTES[0]!.title }).waitFor();
    await page.getByRole('button', { name: 'Edit', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Hide', exact: true }).waitFor();
    await shoot('02-page-note-open');
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('test');
    await expect.poll(() => list.getByRole('option').count()).toBe(2);
    await shoot('03-page-search');

    // 04a to 04d: the states. The page reads the view anew when it opens.
    const state = async (name: string, health: MemoryHealth, words: string) => {
      f.health = health;
      await gotoSession(chat);
      await openPage();
      await page.getByText(words, { exact: true }).waitFor();
      await shoot(name);
    };
    await state('04a-page-starting', { state: 'starting', can: [], kinds: [], statuses: [] }, 'Starting memory...');
    await state('04b-page-error', { state: 'error', words: 'Memory stopped: the notes folder could not be read. Restart it, or check the folder.', can: [], kinds: [], statuses: [] }, 'Memory stopped: the notes folder could not be read. Restart it, or check the folder.');
    await state('04c-page-unsupported', { state: 'unsupported', words: 'Memory needs a git repository here', can: [], kinds: [], statuses: [] }, 'Memory needs a git repository here');
    await putOn(false);
    f.health = READY;
    await gotoSession(chat);
    await openPage();
    await page.getByText('Memory is off. Turn it on in Settings.', { exact: true }).waitFor();
    await shoot('04d-page-off');

    // 05 to 07: Settings > Memory (off is shot now while the switch is off)
    await openSettings();
    await page.getByRole('region', { name: 'Memory' }).getByRole('checkbox', { name: 'Remember and recall for me', checked: false }).waitFor();
    await shoot('06-settings-memory-off');
    await putOn(true);
    await gotoSession(chat);
    await openSettings();
    await page.getByRole('region', { name: 'Memory' }).locator('summary.mset-bhead').click();   // W9: folded while ready
    await page.getByRole('region', { name: 'Memory' }).getByText('Fake memory 1.0').waitFor();
    await page.getByRole('region', { name: 'Memory' }).scrollIntoViewIfNeeded();
    await shoot('05-settings-memory-ready');
    f.health = { state: 'error', words: 'Memory stopped: the notes folder could not be read.', can: [], kinds: [], statuses: [] };
    await gotoSession(chat);
    await openSettings();
    await page.getByRole('region', { name: 'Memory' }).getByText('Memory stopped: the notes folder could not be read.').first().waitFor();
    await shoot('07-settings-memory-error');
    f.health = READY;

    // 08 and 09: the quiet line in a chat turn
    await gotoSession(chat);
    const line = page.locator('.mem-row');
    await line.waitFor();
    await line.getByText('Recalled 2 notes, 214 tokens, 38 ms').waitFor();
    await shoot('08-chat-memory-line');
    await line.locator('summary').click();
    await line.getByText('The retry test is flaky when the clock is not faked').waitFor();
    await shoot('09-chat-memory-line-open');

    // 10: the node window of a step that recalled twice
    await gotoSession(runSess);
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^ship-fix$/ }) }).click();
    await page.locator('.ebar b', { hasText: 'ship-fix.reins.md' }).waitFor();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.locator('.blk[data-id="reproduce"]').click();
    await page.locator('.cv-window').getByText('Memory: 2 recalls, 284 tokens').waitFor();
    await page.getByRole('button', { name: 'Fit view' }).click();
    await shoot('10-node-window');

    expect(errors).toEqual([]);
    for (const s of ['01-page-list', '02-page-note-open', '03-page-search', '04a-page-starting', '04b-page-error', '04c-page-unsupported', '04d-page-off', '05-settings-memory-ready', '06-settings-memory-off', '07-settings-memory-error', '08-chat-memory-line', '09-chat-memory-line-open', '10-node-window']) {
      expect(fs.existsSync(path.join(OUT, `${s}.png`))).toBe(true);
    }
  }, T);
});
