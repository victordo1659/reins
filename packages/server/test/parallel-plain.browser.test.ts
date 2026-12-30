// W11 item 2: the plain "Run several tasks at once" form. Headless Chromium against a real server and a temp git repo; the real loop on the fake Messages server runs the tasks.
// The form's own folder box is filled, so the test does not depend on which project the board is filtered to.
import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import type { Server } from '../src/server.js';
import { browserLoop } from './browser-loop.js';
import type { LoopTurn } from './helpers.js';
import { tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard, toChat } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('the plain run form (W11 item 2)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('opens on the plain form, shows the words, saves a dirty folder, starts two tasks, and keeps the tasks-file form', async () => {
    const base = tmpDir();
    const repo = path.join(base, 'repo');
    const plain = tmpDir();   // not a git project
    fs.mkdirSync(repo);
    // a repo-local identity: Save reads `git config user.email`, and CI has no global one
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, windowsHide: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    fs.writeFileSync(path.join(repo, 'new.txt'), 'fresh\n');   // the dirty file

    const w = await browserLoop(Array.from({ length: 4 }, (): LoopTurn => ({ text: 'REINS: done' })), { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    srv = w.srv;
    const api = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(new URL(url, srv!.url), { method, headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { ok: r.ok, json: await r.json() as any };
    };
    // /api/check refuses a folder with no open chat, so open one in the repo, then save its check
    const made = await api('POST', '/api/sessions', { cwd: repo, engine: w.engine });
    expect(made.ok).toBe(true);
    const put = await api('PUT', '/api/check', { cwd: repo, command: 'node --version' });
    expect(put.ok).toBe(true);

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(srv.url);
    await toBoard(page);
    const board = page.getByRole('main', { name: 'Agents' });
    await board.getByRole('button', { name: 'Run in parallel' }).click();
    const form = page.getByRole('dialog', { name: 'Run in parallel' });
    const tasks = form.getByRole('textbox', { name: 'One task per line' });
    const folder = form.getByRole('textbox', { name: 'Project folder' });
    const start = form.getByRole('button', { name: 'Start', exact: true });
    const fence = form.getByRole('checkbox', { name: /Let tasks work without asking/ });
    const disabled = (b: typeof start) => expect.poll(() => b.isDisabled(), { timeout: W });

    // 1. the plain form is what opens, with the words about the AI's copies
    await form.getByRole('heading', { name: 'Run several tasks at once' }).waitFor();
    await tasks.waitFor();
    await tasks.fill('fix the nav\n\nadd a footer\n');

    // 2. a folder that is not a git project: its words, Start off
    await folder.fill(plain);
    await form.getByText('Running tasks at once needs this folder to be a git project.').waitFor();
    await disabled(start).toBe(true);

    // 3. the repo is dirty: the words, the file, Start off; Save them in git now clears them and turns Start on
    await folder.fill(repo);
    await form.getByText('This project has changes that are not saved in git yet.').waitFor();
    await form.getByText('new.txt', { exact: true }).waitFor();
    await disabled(start).toBe(true);
    await form.getByRole('button', { name: 'Save them in git now' }).click();
    await form.getByText('This project has changes that are not saved in git yet.').waitFor({ state: 'detached' });
    await disabled(start).toBe(false);
    expect(git('log', '-1', '--format=%s').toString().trim()).toBe('Saved by Reins before running tasks');

    // 4. the words line shows the check, and the fence box changes it
    await form.getByText('your check (node --version) passes').waitFor();
    await form.getByText('Tasks may read and edit files in their own copy and run tests, lint and type checks.').waitFor();
    await fence.uncheck();
    await form.getByText('Each tool request asks you in the task\'s chat.').waitFor();
    expect(await form.getByText('Tasks may read and edit files').count()).toBe(0);
    await fence.check();
    await form.getByText('Tasks may read and edit files').waitFor();

    // 5. the tasks-file form is still there; a missing file shows the server's words
    await form.getByRole('button', { name: 'Use a tasks file instead' }).click();
    const file = form.getByRole('textbox', { name: 'Tasks file' });
    await file.fill('missing.json');
    await form.getByRole('button', { name: 'Read' }).click();
    await page.getByRole('alert').filter({ hasText: 'Cannot read the tasks file.' }).waitFor();
    await form.getByRole('button', { name: 'Use the plain form instead' }).click();
    await tasks.waitFor();

    // 6. the plain form kept nothing from before (a new form), so fill it again and Start: two task rows under one group
    await folder.fill(repo);
    await tasks.fill('fix the nav\n\nadd a footer\n');
    await disabled(start).toBe(false);
    await start.click();
    await form.waitFor({ state: 'detached' });
    await board.getByRole('combobox', { name: 'Parallel run' }).click();
    await page.getByRole('option', { name: /2 tasks at once/ }).click();
    const panel = page.locator('.agwrap .group.parallel', { hasText: '2 tasks at once' });
    await panel.waitFor();
    await expect.poll(() => page.locator('.agents .ag').count(), { timeout: W }).toBe(2);
    const names = await page.locator('.agents .ag .agname').allInnerTexts();
    expect(names.some((n) => n.includes('1. fix the nav'))).toBe(true);
    expect(names.some((n) => n.includes('2. add a footer'))).toBe(true);

    // 7. "Stop all?" on the chat's strip does not stay armed (a made-up run owned by the chat)
    const id = made.json.id as string;
    const run = { id: 'p1', title: 'Big run', createdAt: Date.now(), tasks: [], phase: 'running', ended: false, job: { owner: id, words: '', tasks: [], merged: [], notMerged: [] } };
    await page.route('**/api/parallel', (route) => route.fulfill({ json: { runs: [run] } }));
    await page.evaluate(`location.hash = 's=${id}'`);
    await page.reload();
    await toChat(page);
    const strip = page.getByRole('region', { name: 'Running in this chat' });
    await strip.getByRole('button', { name: 'Stop Big run' }).click();
    await strip.getByText('Stop all?', { exact: true }).waitFor();
    await strip.getByText('Stop all?', { exact: true }).waitFor({ state: 'detached', timeout: 8000 });
    expect(errors).toEqual([]);
  }, T);
});
