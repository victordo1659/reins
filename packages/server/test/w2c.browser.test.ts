// W2c D5: the file viewer with agent cursors, from Changes. Headless Chromium against a real server.
// Rows are seeded in the log (no engine starts), as agents.browser.test does: two agents edit one file, one edit is answered
// by a good result, the other by an error result (what a denied edit leaves), so only the first cursor turns solid.
import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('the file viewer with cursors (W2c D5)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('shows two agents on one file, keeps a refused edit hollow, survives a reload, and words the file it cannot show', async () => {
    const repo = tmpDir();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, windowsHide: true });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'a\nb\nc\n');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'a\nB\nc\nd\n');
    fs.writeFileSync(path.join(repo, 'big.txt'), 'x'.repeat(3 * 1024 * 1024));
    fs.writeFileSync(path.join(repo, 'blob.bin'), Buffer.from([1, 2, 0, 3, 4]));

    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no engine'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: repo, engine: 'claude-sub' }) });
    expect(made.ok).toBe(true);
    const id = ((await made.json()) as { id: string }).id;
    await fetch(new URL(`/api/sessions/${id}/settings`, srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Two hands' }) });

    const add = (type: string, data: unknown) => store!.appendLog(id, { type, data, runId: 'r1' });
    add('run_started', { workflow: 'flow', steps: [{ id: 'plan', kind: 'phase' }], budget: { turns: 40, minutes: 60, usd: 4 } });
    add('agent_started', { agent: 'ag1', slug: 'ada', name: 'Ada', provider: 'claude-sub', modelId: 'test-model', colour: 'tomato', cursor: { shape: 'M3 2L3 19L8 14Z', label: 'Ada' } });
    add('agent_started', { agent: 'ag2', slug: 'bo', name: 'Bo', provider: 'claude-sub', modelId: 'test-model', colour: 'teal', cursor: { shape: 'M2 2L20 2L20 20L2 20Z', label: 'Bo' } });
    add('agent_edit', { agent: 'ag1', file: 'shared.txt', kind: 'edit', from: 2, to: 2, added: 1, removed: 1, call: 'c1' });
    add('engine', { type: 'tool_call', tool: 'Edit', input: { file_path: 'shared.txt' }, id: 'c1' });
    add('engine', { type: 'tool_result', tool: 'Edit', output: 'ok', id: 'c1' });
    add('agent_edit', { agent: 'ag2', file: 'shared.txt', kind: 'edit', from: 4, to: 4, added: 1, removed: 0, call: 'c2' });
    add('engine', { type: 'tool_call', tool: 'Edit', input: { file_path: 'shared.txt' }, id: 'c2' });
    add('engine', { type: 'tool_result', tool: 'Edit', output: 'denied', id: 'c2', error: true });
    store.appendLog(id, { type: 'status', data: { status: 'running' } });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    // the Agents board is the landing page; the row's Changes button opens the files
    const changes = page.getByRole('main', { name: 'Changes' });
    const opening = async () => {
      await page.goto(srv!.url);
      await page.getByRole('button', { name: 'Changes of Two hands' }).click();
      await changes.waitFor();
    };
    const show = async (file: string) => {
      await changes.getByRole('navigation', { name: 'Changed files' }).locator('.file', { hasText: file }).click();
      const section = changes.getByRole('region', { name: file });
      await section.getByRole('button', { name: 'Show with cursors' }).click();
      return section.locator('.cv-viewer');
    };
    const cursors = async (viewer: ReturnType<typeof changes.locator>) => {
      const marks = viewer.locator('.cv-cursor');
      await expect.poll(() => marks.count(), { timeout: W }).toBe(2);
      return Promise.all([0, 1].map(async (i) => ({
        agent: await marks.nth(i).getAttribute('data-agent'),
        solid: await marks.nth(i).getAttribute('data-solid'),
        paint: await marks.nth(i).locator('path').getAttribute('style'),
        name: await viewer.locator('.cv-cname').nth(i).innerText(),
      })));
    };
    const twoCursors = async () => {
      const viewer = await show('shared.txt');
      await viewer.locator('.cv-src', { hasText: 'd' }).waitFor();   // the text arrived: the cursors sit at their lines
      const got = await cursors(viewer);
      expect(got.map((c) => [c.agent, c.name, c.solid])).toEqual([['ag1', 'Ada', 'true'], ['ag2', 'Bo', 'false']]);   // the refused edit never turns solid
      expect(got[0]!.paint).toContain('tomato');
      expect(got[1]!.paint).toContain('teal');
      expect(await viewer.locator('.cv-row').count()).toBe(4);
    };

    // 1. two cursors with the names and colours of the rows; the edit with an error result stays hollow
    await opening();
    await twoCursors();

    // 2. a reload mid-run (no run_finished) shows the same cursors
    await page.reload();
    await changes.waitFor();   // the address holds c=: the Changes view comes back by itself
    await twoCursors();

    // 3. a file over the cap and a binary one say so in words
    const big = await show('big.txt');
    await big.locator('.hint', { hasText: 'This file is larger than 2 MB' }).waitFor();
    const blob = await show('blob.bin');
    await blob.locator('.hint', { hasText: 'Binary file: there is no text to show.' }).waitFor();

    expect(errors).toEqual([]);
  }, T);
});
