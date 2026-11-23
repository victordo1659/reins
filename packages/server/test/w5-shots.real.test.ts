// W5 V1d: screenshots of the front door, start panel, job card, restore, plain tool words, chat draft, model picker, settings and memory for the
// orchestrator to look at. Off unless REINS_SHOTS=1 (and the app is built). Saves spike/tmp/w5-shots/<name>.png (1280x800) from the built app against
// real servers, a real temp project, real git and the real loop over the fake Messages server. Every state is reached by clicks; the waits are selectors and expect.poll.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { startMods } from '../src/engines.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { fakeLoop } from './fake-loop.js';
import { startFakeProvider } from './fake-provider.js';
import type { LoopTurn } from './helpers.js';
import { PROBE, tmpDir, request, cleanup, idleMachine } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/catalog/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w5-shots');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 300_000;
const W = 15_000;
const VIEW = { width: 1280, height: 800 };
// A turn whose one tool asks the user first (a write under the default policy), then answers.
const WRITES = (file: string): LoopTurn => ({ tools: [{ name: 'Write', input: { file_path: file, content: 'x\n' } }], text: 'done' });
const PLAIN: LoopTurn[] = Array.from({ length: 12 }, () => ({}));
const CREATES = '.fake-notes';
const NO_AI = { ...PROBE, installed: false, loggedIn: false, problems: ['Not logged in to Claude. Log in: Settings > Providers, or reins login.'] };
const SHOTS = [
  '01-front-door', '02-front-door-recent-no-ai', '03-start-panel', '03b-start-panel-check-saved', '04-composer-template-chip', '05-tool-question-short',
  '06-tool-question-long', '07-tool-group', '08-job-card-passed', '09-job-card-skipped', '10-restore-preview', '11-restored', '12-changes-job-picker',
  '13-chat-draft', '14-model-picker', '15-settings-keys-add-provider', '16-activity-bar-rail', '17-settings-restore-points', '18-memory-folder-question',
  '19-agents-changes-link', '19b-agents-changes-open', '20-front-door-api-key-providers', '20b-settings-add-provider-open', '15b-settings-add-provider-closed',
  '21-settings-order', '21b-settings-memory-advanced-closed', '21c-settings-memory-advanced-open',
];

describe.skipIf(skip)('W5 shots', () => {
  const closers: Array<() => Promise<unknown> | unknown> = [];
  let browser: Browser | undefined;
  afterAll(async () => {
    for (const f of closers.splice(0).reverse()) { try { await f(); } catch { /* closing */ } }
    await browser?.close();
    await cleanup();
  }, T);

  /** A page that records console errors and 4xx answers, and `shoot(name)`. */
  async function pageOf() {
    browser ??= await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const shoot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
    const gotoChat = async (srv: Server, id: string) => {
      if (page.url() === 'about:blank') await page.goto(srv.url);   // the token rides in the first address only
      await page.getByRole('navigation', { name: 'Views' }).waitFor();
      await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
      await page.reload();
      await page.getByRole('textbox', { name: 'Message' }).waitFor();
    };
    return { page, errors, bad, shoot, gotoChat };
  }
  /** A server whose sessions run the real loop on the fake Messages server (`loop.fake`); `turns` are queued on it. */
  const fakeServer = async (turns: LoopTurn[], o: { memory?: ReturnType<typeof fakeMemory>; probe?: typeof PROBE } = {}) => {
    const store: Store = openStore(':memory:');
    const home = tmpDir();
    const loop = await fakeLoop({ dir: home, store, env: process.env, turns });
    const srv: Server = await startServer({
      store, dir: home, appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => o.probe ?? PROBE, machine: idleMachine,
      ...(o.memory ? { memory: o.memory.factory } : {}), mods: loop.mods, makeEngine: loop.makeEngine,
    });
    closers.push(async () => { await srv.close(); await loop.close(); store.close(); });
    return { store, srv, loop };
  };
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'pipe' });
  const idle = (page: Page) => page.locator('.statusbar [data-status="idle"]').waitFor();
  /** Show the options of a native select as a list for the picture (a closed select cannot be photographed open), then put it back. */
  const listed = async (select: Locator, shoot: () => Promise<unknown>) => {
    const el = (await select.elementHandle())!;   // with a size it is a listbox, so the role locator would not find it again
    await el.evaluate((e) => { (e as unknown as { size: number }).size = (e as unknown as { options: { length: number } }).options.length; });
    await shoot();
    await el.evaluate((e) => (e as unknown as { removeAttribute(n: string): void }).removeAttribute('size'));
  };

  it('front door on a fresh home, then with recent folders and no AI ready', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const a = await fakeServer([]);
    const p = await pageOf();
    await p.page.goto(a.srv.url);
    const door = p.page.getByRole('main', { name: 'Front door' });
    await door.getByRole('button', { name: 'Open a project folder' }).waitFor();
    await p.shoot('01-front-door');

    const b = await fakeServer([], { probe: NO_AI });
    const base = tmpDir();
    const folders = ['shop-api', 'blog-site', 'notes-app'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
    for (const cwd of [...folders, folders[0]!]) expect((await request(b.srv, 'POST', '/api/sessions', { body: { cwd } })).status).toBe(200);
    const q = await pageOf();
    await q.page.goto(b.srv.url);
    await q.page.evaluate('location.hash = "v=start"');
    await q.page.reload();
    const recent = q.page.getByRole('region', { name: 'Recent folders' });
    await recent.getByRole('button').first().waitFor();
    expect(await recent.getByRole('button').count()).toBe(3);
    await q.page.getByRole('status').getByRole('button', { name: 'Open Settings' }).waitFor();
    await q.shoot('02-front-door-recent-no-ai');
    expect(p.errors.concat(q.errors)).toEqual([]);
  }, T);

  it('front door and Settings with API-key-only providers', async () => {
    const fake = await startFakeProvider();
    closers.push(() => fake.close());
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-shots-keys-')));
    const dir = path.join(root, '.reins');
    const catalogDir = path.join(root, 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    for (const id of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
      fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), fs.readFileSync(path.join(FIXTURES, id, 'mod.json'), 'utf8').replaceAll('__PORT__', new URL(fake.url).port));
    }
    const mods: Mods = await startMods({ dir, env: {} });
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir, appDir: APP, mods, env: {}, catalogDir, probe: async (id) => (id === 'claude-sub' ? NO_AI : PROBE), machine: idleMachine,
      makeEngine: () => { throw new Error('this shot starts no engine'); },
    });
    closers.push(async () => { await srv.close(); store.close(); mods.dispose(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    const installed = await request(srv, 'POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect(installed.status).toBe(200);
    const p = await pageOf();
    await p.page.goto(srv.url);
    const door = p.page.getByRole('main', { name: 'Front door' });
    await door.getByRole('button', { name: 'Open a project folder' }).waitFor();
    await p.page.waitForLoadState('networkidle');
    console.log(`API-key door: ${await door.innerText()}`);
    await p.shoot('20-front-door-api-key-providers');
    // the same home in Settings: Add a provider opened beside the keys line
    await p.page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = p.page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    const add = main.locator('details', { has: p.page.locator('summary', { hasText: 'Add a provider' }) });
    await add.scrollIntoViewIfNeeded();
    await p.shoot('15b-settings-add-provider-closed');
    await add.locator('summary').click();
    await add.getByRole('region', { name: 'Add a provider' }).waitFor();
    await add.scrollIntoViewIfNeeded();
    await p.shoot('20b-settings-add-provider-open');
    expect(p.errors).toEqual([]);
  }, T);

  it('tool questions and the tool group in plain words', async () => {
    const base = tmpDir();
    const folderOf = (file: number) => {
      const seg = Math.floor((file - base.length - '/src/upload.mjs'.length - 3) / 2);
      const dir = path.join(base, 'd'.repeat(seg), 'e'.repeat(seg));
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    };
    const deep = folderOf(215);
    const shortDir = tmpDir();
    const w = await fakeServer([WRITES(path.join(shortDir, 'src', 'upload.mjs')), WRITES(path.join(deep, 'src', 'upload.mjs'))]);
    const idA = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: shortDir } })).json.id as string;
    const idB = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: deep } })).json.id as string;
    const p = await pageOf();
    const { page } = p;
    const box = page.getByRole('textbox', { name: 'Message' });
    const tool = page.getByRole('region', { name: 'tool question' });
    await p.gotoChat(w.srv, idA);
    await box.fill('change upload');
    await box.press('Enter');
    await tool.waitFor();
    await page.getByRole('button', { name: 'Allow', exact: true }).waitFor();
    await p.shoot('05-tool-question-short');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle(page);
    const fold = page.locator('details.toolrun');
    await fold.locator('> summary').click();
    const inner = fold.locator('details.tool');
    await inner.first().waitFor();
    for (let i = 0; i < await inner.count(); i++) await inner.nth(i).locator('> summary').click();
    await p.shoot('07-tool-group');
    await p.gotoChat(w.srv, idB);
    await box.fill('change upload');
    await box.press('Enter');
    await tool.waitFor();
    await tool.locator('details.qdetails[open]').waitFor();
    await p.shoot('06-tool-question-long');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle(page);
    expect(p.errors).toEqual([]);
  }, T);

  it('start panel, job cards, restore, changes, chat draft, model picker, settings, memory and the board', async () => {
    // a project in a real git repo with a test script; ignored.log is ignored and was there before the first job
    const write = (file_path: string, content: string) => ({ name: 'Write', input: { file_path, content } });
    const turns: LoopTurn[] = [
      { on: 'fix the discount', tools: [write('cart.js', 'export const total = (a) => a * 0.9;\n'), write('cart.test.js', 'test\n'), write('.gitignore', '')], text: 'done' },
      { on: 'tweak it', tools: [write('tweak.txt', 'x\n')], text: 'done' },
      { on: 'change the check', tools: [write('package.json', JSON.stringify({ name: 'blog', scripts: { test: 'node -e 1' } }))], text: 'done' },
      ...PLAIN,
    ];
    const dir = tmpDir();
    const disk = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : undefined);
    const files: Record<string, string> = { 'package.json': JSON.stringify({ name: 'shop', scripts: { test: 'node -e 0' } }), 'cart.js': 'export const total = (a) => a;\n', '.gitignore': 'ignored.log\n', 'ignored.log': 'kept\n' };
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), t);
    git(dir, 'init', '-q');
    git(dir, 'add', 'package.json', 'cart.js', '.gitignore');
    git(dir, 'commit', '-q', '-m', 'start');
    const mem = fakeMemory({ creates: CREATES, store: (cwd) => `store-of-${cwd}` });
    const w = await fakeServer(turns, { memory: mem });
    const id = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: dir, autoApprove: true } })).json.id as string;
    const p = await pageOf();
    const { page } = p;
    const box = page.getByRole('textbox', { name: 'Message' });
    const cards = page.getByRole('region', { name: 'Job card' });
    const panel = page.locator('.startp');
    const model = page.getByRole('combobox', { name: 'Model', exact: true });

    // 03, 03b, 04, 14: a new chat's panel with a found check, the check saved, a template chosen; the model picker
    await p.gotoChat(w.srv, id);
    await panel.getByText('Check after each job: npm test (package.json has a test script)', { exact: true }).waitFor();
    await panel.getByText(`Memory keeps notes in a new folder ${CREATES}. Git ignores it.`, { exact: true }).waitFor();
    await p.shoot('03-start-panel');
    await panel.getByRole('button', { name: 'Use it' }).click();
    await panel.getByRole('button', { name: 'Change' }).waitFor();
    await expect.poll(() => panel.getByRole('button', { name: 'Fix failing tests', exact: true }).isDisabled()).toBe(false);
    await p.shoot('03b-start-panel-check-saved');
    await model.waitFor();
    await listed(model, () => p.shoot('14-model-picker'));
    await panel.getByRole('button', { name: 'Fix failing tests', exact: true }).click();
    await page.locator('.chip.tag', { hasText: 'Template: Fix failing tests' }).waitFor();
    await box.focus();
    await p.shoot('04-composer-template-chip');

    // 08, 12: the first job passes its check; See changes lists the job and the whole folder
    await box.fill('fix the discount');
    await box.press('Enter');
    await cards.first().waitFor();
    await idle(page);
    await cards.first().getByText(/^Check passed: npm test/).waitFor();
    await cards.first().scrollIntoViewIfNeeded();
    expect(await page.locator('[data-state="stopped"]').count()).toBe(0);   // the run finished by its condition: no step reads stopped
    await p.shoot('08-job-card-passed');
    await cards.first().getByRole('button', { name: 'See changes' }).click();
    const changes = page.getByRole('main', { name: 'Changes' });
    const show = changes.getByRole('combobox', { name: 'Show' });
    await show.waitFor();
    await changes.getByRole('navigation', { name: 'Changed files' }).getByRole('button', { name: /cart\.js/ }).click();
    await changes.locator('.jobdiff').getByText('+export const total', { exact: false }).waitFor();
    console.log(`Show picker options: ${JSON.stringify(await show.locator('option').allInnerTexts())}`);
    await listed(show, () => p.shoot('12-changes-job-picker'));
    await changes.getByRole('button', { name: 'Back' }).click();
    await cards.first().waitFor();

    // 19: the board while the job's files are still there; the finished chat's row has its Changes link, and it opens that view
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Agents', exact: true }).click();
    const board = page.getByRole('main', { name: 'Agents' });
    await board.waitFor();
    const link = board.getByRole('button', { name: /^Changes of/ });
    await link.first().waitFor();
    await p.shoot('19-agents-changes-link');
    await link.first().click();
    const boardChanges = page.getByRole('main', { name: 'Changes' });
    await boardChanges.getByRole('navigation', { name: 'Changed files' }).getByRole('button').first().waitFor();
    console.log(`Agents Changes view has a job picker: ${await boardChanges.getByRole('combobox', { name: 'Show' }).count() > 0}`);
    await p.shoot('19b-agents-changes-open');
    await p.gotoChat(w.srv, id);

    // 10, 11: a second job, then Restore of the first: the preview lists its files, the kept file and the later job
    await box.fill('tweak it');
    await box.press('Enter');
    await cards.nth(1).waitFor();
    await idle(page);
    await cards.first().getByRole('button', { name: 'Restore', exact: true }).click();
    const preview = page.getByRole('region', { name: 'Restore preview' });
    await preview.waitFor();
    await preview.locator('ul.rp-files li').first().waitFor();
    await preview.scrollIntoViewIfNeeded();
    await p.shoot('10-restore-preview');
    await preview.getByRole('button', { name: 'Put files back' }).click();
    await preview.waitFor({ state: 'detached' });
    await cards.first().getByText(/^Restored \d\d:\d\d/).waitFor();
    expect(disk('cart.js')).toBe(files['cart.js']);
    expect(disk('ignored.log')).toBe('kept\n');
    await cards.first().scrollIntoViewIfNeeded();
    await p.shoot('11-restored');

    // 13: Keep the second job and save the chat as a playbook (W6-U: the editor opens over the Playbooks rail)
    await cards.nth(1).getByRole('button', { name: 'Keep', exact: true }).click();
    await cards.nth(1).getByText(/^Kept \d\d:\d\d/).waitFor();
    await cards.nth(1).getByRole('button', { name: 'Save as playbook', exact: true }).click();
    await page.getByRole('heading', { name: /^Draft playbook/ }).waitFor();
    await page.getByRole('list', { name: 'Steps' }).getByRole('listitem').first().waitFor();
    console.log(`Chat draft heading: ${await page.getByRole('heading', { name: /^Draft playbook/ }).innerText()}`);
    await p.shoot('13-chat-draft');

    // 18: Memory page of the chat's folder, the folder question still open (nobody answered it)
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    expect(await page.getByRole('tablist').count()).toBe(0);   // W6-U: the page has no tabs
    await page.getByRole('button', { name: 'Keep notes here' }).waitFor();
    await p.shoot('18-memory-folder-question');

    // 15, 17: Settings, the keys line and Add a provider (closed), then Restore points
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const main = page.getByRole('main', { name: 'Settings' });
    await main.waitFor();
    const list = main.getByRole('navigation', { name: 'Settings sections' });
    const go = (name: string) => list.getByRole('button', { name, exact: true }).click();
    const keys = main.getByText(/^Keys you type here are saved in /);
    await main.locator('details.sdetails > summary').click();
    await keys.waitFor();
    // 21: the order of Settings: the section list, then Memory with its numbers in a closed More group
    expect(await list.getByRole('button').allInnerTexts()).toEqual(['Providers', 'Safety', 'Memory', 'Add-ons']);
    await main.evaluate('(e) => { e.scrollTop = 0; }');
    await p.shoot('21-settings-order');
    await go('Memory');
    const memory = main.getByRole('region', { name: 'Memory' });
    await memory.waitFor();
    await memory.scrollIntoViewIfNeeded();
    expect(await memory.locator('details.smore').getAttribute('open')).toBeNull();
    await p.shoot('21b-settings-memory-advanced-closed');
    await memory.locator('details.smore > summary').click();
    await memory.getByRole('spinbutton', { name: 'Tokens per reply', exact: true }).waitFor();
    await memory.scrollIntoViewIfNeeded();
    await p.shoot('21c-settings-memory-advanced-open');
    await go('Providers');
    await main.locator('details.sdetails > summary').click();
    await keys.scrollIntoViewIfNeeded();
    await p.shoot('15-settings-keys-add-provider');
    await go('Safety');
    const restore = main.getByRole('region', { name: 'Safety' });
    await restore.waitFor();
    await restore.scrollIntoViewIfNeeded();
    await p.shoot('17-settings-restore-points');

    // 16: the activity bar and the rail, with the chat open again
    await p.gotoChat(w.srv, id);
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    await p.shoot('16-activity-bar-rail');

    // 09: a project whose check pin moves during the job: the card says the check was skipped and offers Run it
    const other = tmpDir();
    fs.writeFileSync(path.join(other, 'package.json'), JSON.stringify({ name: 'blog', scripts: { test: 'node -e 0' } }));
    const id2 = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: other, autoApprove: true } })).json.id as string;
    expect((await request(w.srv, 'PUT', '/api/check', { body: { cwd: other, command: 'npm test' } })).status).toBe(200);
    await p.gotoChat(w.srv, id2);
    await box.fill('change the check');
    await box.press('Enter');
    await cards.first().waitFor();
    await idle(page);
    await cards.first().getByRole('button', { name: 'Run it' }).waitFor();
    await cards.first().scrollIntoViewIfNeeded();
    await p.shoot('09-job-card-skipped');

    // nothing may fail: no 4xx answer and no console error (the Memory page with the folder question open asks for nothing the server refuses)
    expect(p.bad).toEqual([]);
    expect(p.errors).toEqual([]);
    for (const s of SHOTS) expect(fs.existsSync(path.join(OUT, `${s}.png`))).toBe(true);
  }, T);
});
