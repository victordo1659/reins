// W53: pictures of every page, both themes, two window sizes. Not a check: it runs only when SHOTS names a folder under docs/plan/w53-shots
// (SHOTS=before, SHOTS=after). Build first. Headless, a temp home, a fake model, a stubbed folder picker.
// A page that is not there (yet, or any more) is listed at the end, not failed on.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import { browserLoop, cleanup } from './browser-loop.js';
import { openRunning, openSetting, skipWelcome, toChat } from './browser-start.js';
import { request, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const SHOTS = process.env.SHOTS;
const OUT = fileURLToPath(new URL(`../../../docs/plan/w53-shots/${SHOTS ?? 'none'}/`, import.meta.url));
const skip = !SHOTS || !fs.existsSync(path.join(APP, 'index.html'));
const T = 600_000;
const win = process.platform === 'win32';
const SIZES = [{ width: 1920, height: 1080 }, { width: 1100, height: 760 }];
const THEMES = ['dark', 'light'] as const;

describe.skipIf(skip)('look shots (W53)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  it('saves every page', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const script = path.join(tmpDir(), 'wait.mjs');
    fs.writeFileSync(script, `console.log('listening on 3000'); setInterval(() => {}, 1000);`);
    const sh = (command: string, extra: object = {}) => ({ name: shellToolName(process.platform), input: { command, ...extra } });
    const wait = `${win ? '& ' : ''}'${process.execPath}' '${script}'`;
    const answer = 'The upload retries three times now, with a short wait between tries.\n\n- `upload.mjs` holds the loop\n- the test covers a failing second try\n\n```js\nfor (let i = 0; i < 3; i++) await send(file);\n```';
    const w = await browserLoop([
      { tools: [sh(wait, { background: true })], text: 'The dev server is up.' },
      { tools: [{ name: 'Read', input: { file_path: 'upload.mjs' } }, sh('echo tests passed')], text: answer },
      { text: 'Checked: nothing changed since yesterday.' },
      // one reply each: the watcher never comes back, so the next one is the waiting chat's
      { tools: [sh(wait), sh('npm publish')], text: 'published' },
    ], { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => '' } });
    close = w.close;
    fs.writeFileSync(path.join(w.cwd, 'upload.mjs'), 'export const send = async () => {};\n');
    const books = path.join(w.cwd, '.reins', 'workflows');
    fs.mkdirSync(path.join(books, 'blocks'), { recursive: true });
    for (const f of ['upload-retry.reins.md', 'blocks/review-pass.reins.md']) fs.writeFileSync(path.join(books, f), fs.readFileSync(fileURLToPath(new URL(`../../../examples/${f}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n'));

    const api = async (method: 'GET' | 'POST', url: string, body?: unknown) => {
      const r = await request(w.srv, method, url, body === undefined ? {} : { body });
      if (r.status >= 300) throw new Error(`${method} ${url}: ${r.status} ${r.text}`);
      return r.json as { id: string };
    };
    const session = async () => (await api('POST', '/api/sessions', { cwd: w.cwd, engine: w.engine })).id;
    const ended = (id: string) => until(() => w.store.readLog(id).some((r) => r.type === 'turn_ended'), 30_000);
    const say = (id: string, text: string) => api('POST', `/api/sessions/${id}/message`, { text });

    w.store.putSetting('autoApprove', true);
    w.store.putSetting('learn.on', false);   // the review after a chat would eat a scripted reply
    const server = await session();
    await say(server, 'Start the dev server');
    await ended(server);
    const finished = await session();
    await say(finished, 'Make the upload retry');
    await ended(finished);
    await api('POST', '/api/cron', { name: 'Nightly check', schedule: 'every 24h', prompt: 'Look for changes since yesterday.', cwd: w.cwd });
    await api('POST', '/api/cron', { name: 'Weekly tidy', schedule: 'every 168h', prompt: 'Tidy the notes.', cwd: w.cwd });
    const { jobs } = await api('GET', '/api/cron') as unknown as { jobs: Array<{ id: string; name: string }> };
    await api('POST', `/api/cron/${jobs.find((j) => j.name === 'Nightly check')!.id}/run`, {});
    await new Promise((r) => setTimeout(r, 3000));
    const working = await session();
    await say(working, 'Run the watcher');
    await new Promise((r) => setTimeout(r, 2000));
    w.store.putSetting('autoApprove', false);
    const waiting = await session();
    await say(waiting, 'Publish the package');
    await until(() => w.store.readLog(waiting).some((r) => r.type === 'question'), 30_000);

    browser = await chromium.launch();
    const missed: string[] = [];
    const cut: string[] = [];
    const broken: string[] = [];
    const errors: string[] = [];
    for (const size of SIZES) {
      for (const theme of THEMES) {
        const context = await browser.newContext({ viewport: size, reducedMotion: 'reduce' });
        await context.addInitScript(`localStorage.setItem('reins-theme', '${theme}')`);
        const page: Page = await context.newPage();
        await skipWelcome(page);
        page.setDefaultTimeout(15_000);
        page.on('pageerror', (e) => errors.push(e.message));
        const tag = `${theme}-${size.width}x${size.height}`;
        const shot = async (name: string) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`) }); };
        const step = async (name: string, go: () => Promise<void>) => {
          try { await go(); await shot(name); } catch (e) { missed.push(`${name}-${tag}: ${(e as Error).message.split('\n')[0]}`); }
        };
        const home = async (hash = '') => {
          await page.goto(w.srv.url);
          await page.evaluate(`location.hash = ${JSON.stringify(hash)}`);
          await page.reload();
          await page.getByRole('navigation', { name: 'Views' }).waitFor();
        };
        const view = (name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) }).click();

        // the chat remembers its open tab, so a chat may come back on its Playbook tab
        const chat = async (id: string) => {
          await home(`s=${id}`);
          const log = page.getByRole('region', { name: 'Run log' });
          await toChat(page);
          await log.locator('.msg.user').first().waitFor();
        };
        await step('front-door', async () => { await home(); await page.getByRole('button', { name: 'Recent folders', exact: true }).click(); await page.getByRole('menuitem', { name: 'Start page' }).click(); });
        for (const [name, id] of [['chat-finished', finished], ['chat-working', working]] as const) await step(name, () => chat(id));
        // the chat that has the question, whichever of the runs it went to
        await step('chat-waiting', async () => {
          await home();
          await page.getByRole('navigation', { name: 'Chats' }).locator('button.item', { hasText: 'Needs you' }).first().click();
          await page.getByRole('button', { name: 'Allow', exact: true }).waitFor();
        });
        await step('inbox', async () => {
          await home();
          if (!await page.getByRole('button', { name: /^Inbox/ }).count()) throw new Error('there is no Inbox yet');
          await view('Inbox');
          await page.getByRole('main', { name: 'Inbox' }).waitFor();
        });
        for (const name of ['Agents', 'Running', 'Memory', 'Schedule', 'Mods']) {
          await step(name.toLowerCase(), async () => { await home(`s=${finished}`); await (name === 'Running' ? openRunning(page) : view(name)); await page.waitForTimeout(1500); });
        }
        const job = async () => { await home(`s=${finished}`); await view('Schedule'); await page.getByRole('main', { name: 'Schedule' }).locator('.ropen').first().click(); };
        await step('schedule-detail', job);
        await step('schedule-form', async () => { await job(); await page.getByRole('button', { name: 'Edit', exact: true }).click(); });
        await step('mods-detail', async () => { await home(`s=${finished}`); await view('Mods'); await page.getByRole('main', { name: 'Mods' }).locator('li.lrow .ropen').first().click(); });
        await step('settings', async () => { await home(`s=${finished}`); await view('Settings'); await page.waitForTimeout(1000); });
        for (const name of ['Safety', 'Rules', 'Memory']) {
          await step(`settings-${name.toLowerCase()}`, async () => {
            await home(`s=${finished}`);
            await openSetting(page, name);
            await page.waitForTimeout(1000);
          });
        }
        await step('usage', async () => { await home(`s=${finished}`); await openSetting(page, 'Usage'); await page.waitForTimeout(1500); });
        const book = async (tab: 'Visual' | 'Code') => {
          await home(`s=${finished}`);
          await view('Playbooks');
          await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^upload-retry$/ }) }).click();
          await page.getByRole('tab', { name: tab, exact: true }).click();
          await page.waitForTimeout(1000);
        };
        await step('playbook-visual', async () => {
          await book('Visual');
          await page.locator('.cv-start').waitFor();
          // with no block picked the canvas reaches the bottom of its box: no empty row kept for the step panel
          const blank = await page.locator('.canvaswrap').evaluate((el: any) => (el.querySelector(':scope > .bpanel') ? 0 : Math.round(el.getBoundingClientRect().bottom - el.firstElementChild.getBoundingClientRect().bottom)));
          if (blank > 4) broken.push(`${tag}: ${blank} px blank under the canvas`);
          // a block is a fixed box: text that reaches past it, or past its own box, is cut
          // the start block is left out: its model circle hangs under it on purpose
          const over = await page.locator('.canvaswrap .blk').filter({ hasNotText: /^Start/ }).evaluateAll((els: any[]) => els.filter((e) => {
            const box = e.getBoundingClientRect();
            return [...e.querySelectorAll('*')].some((n: any) => {
              if (![...n.childNodes].some((c: any) => c.nodeType === 3 && c.textContent.trim())) return false;
              const b = n.getBoundingClientRect();
              return b.height > 0 && (b.bottom > box.bottom + 1 || b.top < box.top - 1);
            });
          }).map((e) => String(e.textContent).slice(0, 40)));
          cut.push(...over.map((t) => `${tag}: ${t}`));
        });
        await step('playbook-code', () => book('Code'));
        await step('two-panes', async () => {
          await chat(finished);
          // a split needs a second chat in the pane
          await page.getByRole('navigation', { name: 'Chats' }).locator('button.item', { hasText: 'Start the dev server' }).first().click();
          await page.keyboard.press('ControlOrMeta+K');
          await page.getByRole('option', { name: /^Split right/ }).click();
          await expect.poll(() => page.locator('.pane').count()).toBe(2);
        });
        if (await page.locator('.pane').count() !== 2) broken.push(`${tag}: two-panes shows one pane`);
        await context.close();
      }
    }
    console.log(`not reached (${missed.length}):\n${missed.join('\n')}`);
    console.log(`blocks cut on the canvas (${cut.length}):\n${cut.join('\n')}`);
    console.log(`page errors: ${errors.join(' | ') || 'none'}`);
    expect(fs.readdirSync(OUT).length).toBeGreaterThan(SIZES.length * THEMES.length);
    expect(cut).toEqual([]);
    expect(broken).toEqual([]);
  }, T);
});
