// W3 D2: the Memory page by keyboard, in the built app in headless Chromium against a real server with the fake memory backend.
// One server and one browser boot. The debounce of the search runs on the page clock, so nothing here waits on the wall clock.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { choose, chosen, optionTexts, skipWelcome } from './browser-start.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { MemoryFactory } from '../src/mods/types.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const CONFIRM = 'Hide this from recall? It stays in history and you can show it again.';
const OTHER = '---\nreins: 1\nname: other\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase look\n> Look at it.\n';

describe.skipIf(skip)('W3 D2 the Memory page by keyboard', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('lists, searches, edits, hides, reads a global row, speaks the states, and leaves the unsaved Code edit alone', async () => {
    const folderA = tmpDir();
    const folderB = tmpDir();
    const dir = path.join(folderA, '.reins', 'workflows');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('./fixtures/retired.reins.md', import.meta.url)), path.join(dir, 'retired.reins.md'));
    fs.writeFileSync(path.join(dir, 'other.reins.md'), OTHER);
    // The fake as a real backend behaves: an edit changes the note, a hidden note leaves the list unless asked for.
    const f = fakeMemory();
    const READY = { ...f.health };
    let flip = false;   // a start turns a stopped backend into a ready one, as a real one does
    const gone = new Set<string>();
    const factory: MemoryFactory = (host) => {
      const b = f.factory(host);
      const { edit, hide, list, start } = b;
      b.start = async (s, signal) => { if (flip) f.health = READY; return start(s, signal); };
      b.edit = async (s, id, patch) => { await edit(s, id, patch); Object.assign(f.items.find((i) => i.id === id)!, patch); };
      b.hide = async (s, id, hidden) => { await hide(s, id, hidden); if (hidden) gone.add(id); else gone.delete(id); };
      b.list = async (s, q) => (await list(s, q)).filter((i) => q.hidden || !gone.has(i.id));
      return b;
    };
    const called = (fn: string) => f.calls.filter((c) => c.fn === fn);
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
      memory: factory,
    });
    const make = async (cwd: string) => {
      const r = await fetch(new URL('/api/sessions', srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, engine: 'claude-sub' }) });
      expect(r.ok).toBe(true);
      return (await r.json() as { id: string }).id;
    };
    const idA = await make(folderA);
    await make(folderB);
    f.items.push(
      { id: 'n_1', kind: 'alpha', title: 'Alpha note', text: 'Alpha text', own: true, byReins: true, status: 'active', updated: '2026-11-03', session: idA, runId: 'ab12cd34' },
      { id: 'n_2', kind: 'beta', title: 'Gamma note', text: 'Gamma text', own: true },
      { id: 'n_3', kind: 'beta', title: 'Beta note', text: 'Beta text', own: false, store: 'global' },
    );
    f.actions = [{ id: 'restart', label: 'Restart' }];

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page: Page = await context.newPage();
    await skipWelcome(page);
    await page.clock.install();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const puts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/workflow')) puts.push(r.url()); });

    // Enter on a focused control, as a keyboard user does
    const press = async (l: Locator) => { await l.focus(); await page.keyboard.press('Enter'); };
    // the Views bar only: the section list of Settings has a Memory button too
    const views = page.getByRole('navigation', { name: 'Views' });
    const memoryButton = views.getByRole('button', { name: 'Memory', exact: true });
    const list = page.getByRole('list', { name: 'Notes' });
    const option = (title: string) => list.getByRole('listitem').filter({ hasText: title });
    const rowButton = (title: string) => option(title).first().getByRole('button');
    const heading = page.getByRole('heading', { name: 'Memory', exact: true, level: 1 });
    const backButton = page.getByRole('main', { name: 'Memory' }).getByRole('button', { name: 'Back', exact: true });
    const search = page.getByRole('searchbox', { name: 'Search notes' });
    const folder = page.getByRole('combobox', { name: 'Folder' });
    const detail = (title: string) => page.getByRole('region', { name: title });
    const open = async (title: string) => { await press(rowButton(title)); await detail(title).waitFor(); };

    // 1. the Memory button opens the page; the folder list is the two session folders
    await page.goto(srv.url);
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    // the page never reads the Settings fine print: it asks for the view without it (set up before the page loads)
    const viewAsked = page.waitForRequest((r) => r.method() === 'GET' && new URL(r.url()).pathname === '/api/memory');
    // no provider is ready here, so the welcome opens once the lists load, sometimes just after the board shows: if it opens between press()'s
    // focus and its key, it takes the focus and the key lands in its search box. Press again then (the locator handler closes it on the focus)
    await expect.poll(async () => { if (!(await heading.count())) await press(memoryButton); return heading.count(); }, { timeout: W, interval: 2000 }).toBe(1);
    expect(new URL((await viewAsked).url()).searchParams.get('lines')).toBe('0');
    await heading.waitFor();
    // 1.0. the side is in the address: Back returns to the Agents board inside the app, Forward to Memory, and a reload stays on the side
    expect(page.url()).toContain('v=memory');
    expect(page.url()).not.toContain('token');
    await page.goBack();
    await page.getByRole('main', { name: 'Agents' }).waitFor();
    expect(page.url()).toContain(srv.url.split('#')[0]!);
    await page.goForward();
    await heading.waitFor();
    await page.reload();
    await heading.waitFor();
    // W6-U: the page is the notes view: no tab list, the one page line, the tidy line row with its button
    await page.getByText('Notes the memory program keeps for this project. Reins recalls them when they are relevant.', { exact: true }).waitFor();
    expect(await page.getByRole('tablist').count()).toBe(0);
    expect(await page.getByRole('tab').count()).toBe(0);
    await page.getByRole('main', { name: 'Memory' }).getByRole('button', { name: 'Tidy now', exact: true }).waitFor();
    // Learning moved to Settings; What Reins learned stays
    await page.getByRole('region', { name: 'What Reins learned' }).waitFor();
    expect(await page.getByText('Learn from my corrections').count()).toBe(0);
    const same =(a: string[], b: string[]) => expect(a.map((p) => path.resolve(p).toLowerCase()).sort()).toEqual(b.map((p) => path.resolve(p).toLowerCase()).sort());
    same(await optionTexts(folder), [folderA, folderB]);
    await option('Alpha note').waitFor();
    expect(await list.getByRole('listitem').count()).toBe(3);
    // the kind word is the memory program's own: the page only says what it is
    expect(await list.getByRole('listitem').first().locator('.memp-kind').getAttribute('title')).toBe('Kind of note');
    // "Written by" is one compact choice, not stacked radios
    const by = page.getByRole('group', { name: 'Written by' });
    expect(await page.getByRole('radio').count()).toBe(0);
    expect(await by.getByRole('button', { name: 'Reins', exact: true }).getAttribute('aria-pressed')).toBe('false');
    await press(by.getByRole('button', { name: 'Reins', exact: true }));
    await expect.poll(() => by.getByRole('button', { name: 'Reins', exact: true }).getAttribute('aria-pressed')).toBe('true');
    await expect.poll(() => called('list').some((c) => (c.args[1] as { byReins?: boolean }).byReins === true)).toBe(true);
    await press(by.getByRole('button', { name: 'Anyone', exact: true }));
    await expect.poll(() => by.getByRole('button', { name: 'Anyone', exact: true }).getAttribute('aria-pressed')).toBe('true');
    await option('Alpha note').waitFor();

    // 2. search (250 ms debounce on the page clock), open by Enter, edit, save
    await search.fill('alpha');
    await page.clock.runFor(300);
    await expect.poll(() => called('list').some((c) => (c.args[1] as { text?: string }).text === 'alpha')).toBe(true);
    // W4 D1: a note with usage rows says so; the same line is absent where there is no usage row (the note of another store has none)
    const at = new Date(2026, 10, 2, 14, 10).getTime();   // local time, as the page prints it
    store!.touchUsage('fake-store', [{ id: 'n_1', title: 'Alpha note' }], at - 1000, 'seen');
    for (let i = 0; i < 4; i++) store!.touchUsage('fake-store', [{ id: 'n_1', title: 'Alpha note' }], at, 'used');
    store!.markUsage('fake-store', 'n_1', true);
    await rowButton('Alpha note').focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => page.evaluate("document.activeElement?.textContent ?? ''")).toContain('Gamma note');
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => page.evaluate("document.activeElement?.textContent ?? ''")).toContain('Alpha note');
    // a note opens in place of the list, with Back; Back returns the focus to its row
    await open('Alpha note');
    expect(await list.count()).toBe(0);
    await expect.poll(() => backButton.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'))).toBe(true);
    await page.keyboard.press('Enter');
    await expect.poll(() => rowButton('Alpha note').evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'))).toBe(true);
    await open('Alpha note');
    await expect.poll(() => detail('Alpha note').innerText()).toContain('active');
    await detail('Alpha note').getByText(/^Recalled 4 times, last \d{4}-\d{2}-\d{2} \d{2}:\d{2}\. Useful 1, not useful 0\.$/).waitFor();
    expect(await detail('Alpha note').getByText('Recalled 4 times, last 2026-11-02 14:10. Useful 1, not useful 0.', { exact: true }).count()).toBe(1);
    // focus follows the work: Edit moves into the form, Cancel and Save come back to the Edit button
    const focused = (l: Locator) => l.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(':focus'));
    const editButton = page.getByRole('button', { name: 'Edit', exact: true });
    await press(editButton);
    await expect.poll(() => focused(page.getByRole('textbox', { name: 'Title' }))).toBe(true);
    await press(page.getByRole('button', { name: 'Cancel', exact: true }));
    await expect.poll(() => focused(editButton)).toBe(true);
    await press(editButton);
    await page.getByRole('textbox', { name: 'Title' }).fill('Alpha renamed');
    await press(page.getByRole('button', { name: 'Save', exact: true }));
    await page.getByText('Saved.', { exact: true }).waitFor();
    await detail('Alpha renamed').waitFor();
    await expect.poll(() => focused(editButton)).toBe(true);
    expect(called('edit').at(-1)!.args.slice(1)).toMatchObject(['n_1', { title: 'Alpha renamed' }]);

    // 3. hide asks, then the note says Hidden and offers Show again; Show again restores it
    await press(page.getByRole('button', { name: 'Hide', exact: true }));
    await page.getByText(CONFIRM, { exact: true }).waitFor();
    await press(page.getByRole('group', { name: 'Hide this note' }).getByRole('button', { name: 'Cancel', exact: true }));
    await expect.poll(() => focused(page.getByRole('button', { name: 'Hide', exact: true }))).toBe(true);
    await press(page.getByRole('button', { name: 'Hide', exact: true }));
    await press(page.getByRole('group', { name: 'Hide this note' }).getByRole('button', { name: 'Hide', exact: true }));
    const hiddenTag = detail('Alpha renamed').getByText('Hidden', { exact: true });
    await hiddenTag.waitFor();
    await expect.poll(() => focused(page.getByRole('button', { name: 'Show again', exact: true }))).toBe(true);
    expect(called('hide').at(-1)!.args.slice(1)).toEqual(['n_1', true]);
    await press(page.getByRole('button', { name: 'Show again', exact: true }));
    await expect.poll(() => hiddenTag.count()).toBe(0);
    expect(called('hide').at(-1)!.args.slice(1)).toEqual(['n_1', false]);
    // hide once more, then ask for hidden notes too: the note stays and is still said to be hidden (it is in that list only)
    await press(page.getByRole('button', { name: 'Hide', exact: true }));
    await press(page.getByRole('group', { name: 'Hide this note' }).getByRole('button', { name: 'Hide', exact: true }));
    await hiddenTag.waitFor();
    await press(backButton);
    await option('Alpha renamed').getByText('Hidden', { exact: true }).waitFor();
    await expect.poll(() => focused(rowButton('Alpha renamed'))).toBe(true);
    const lists = called('list').length;
    await page.getByRole('checkbox', { name: 'Hidden too' }).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => called('list').length).toBe(lists + 2);   // the list with hidden notes, and the one without: the difference is what is hidden
    expect(called('list').slice(lists).map((c) => (c.args[1] as { hidden?: boolean }).hidden === true).sort()).toEqual([false, true]);
    await option('Alpha renamed').getByText('Hidden', { exact: true }).waitFor();
    expect(await option('Gamma note').getByText('Hidden', { exact: true }).count()).toBe(0);
    await page.getByRole('checkbox', { name: 'Hidden too' }).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => option('Alpha renamed').count()).toBe(0);
    // 3b. a hidden note that is open is still said to be hidden after a reload
    await page.getByRole('checkbox', { name: 'Hidden too' }).focus();
    await page.keyboard.press('Space');
    await option('Alpha renamed').waitFor();
    await open('Alpha renamed');
    f.items.push({ id: 'n_4', kind: 'beta', title: 'Long note', text: 'z'.repeat(9000), own: true });
    await page.reload();
    await hiddenTag.waitFor();
    expect(await page.getByRole('button', { name: 'Show again', exact: true }).count()).toBe(1);
    await press(backButton);
    // 3c. a note the page shows only the start of has no Edit, and the words say why
    await open('Long note');
    await page.getByText(/^This note is too long to edit here/).waitFor();
    expect(await editButton.count()).toBe(0);
    f.items.pop();
    await press(backButton);

    // 4. a note of another store: its store is said, read only, and the detail has no Edit or Hide
    expect(await option('Beta note').innerText()).toContain('global (read only)');
    await open('Beta note');
    expect(await detail('Beta note').getByText(/Recalled/).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Edit', exact: true }).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Hide', exact: true }).count()).toBe(0);

    // 4b. a stopped backend (idle, or not yet warmed) is started by the page's own read; the page polls and ends on the list
    flip = true;
    f.health = { state: 'stopped', can: [], kinds: [], statuses: [] };
    const starts = called('start').length;
    await press(backButton);
    await choose(folder, folderB);
    await page.locator('.memp-state').getByText('Starting memory...', { exact: true }).waitFor();
    await expect.poll(() => called('start').length).toBeGreaterThan(starts);
    await page.clock.runFor(1000);
    await option('Gamma note').waitFor();
    expect(await page.getByText('Memory is not available.').count()).toBe(0);
    flip = false;
    await choose(folder, folderA);

    // 5. the states: starting (polls once a second), unsupported (words, Restart, Settings), off
    f.health = { state: 'starting', can: [], kinds: [], statuses: [] };
    await choose(folder, folderB);
    await page.locator('.memp-state').getByText('Starting memory...', { exact: true }).waitFor();
    f.health = { state: 'unsupported', words: 'Memory needs a git folder.', can: [], kinds: [], statuses: [] };
    await page.clock.runFor(1000);
    await page.locator('.memp-state').getByText('Memory needs a git folder.', { exact: true }).waitFor();
    await heading.waitFor();
    expect(await page.locator('.memp-state').getByRole('button', { name: 'Restart', exact: true }).count()).toBe(1);
    await press(page.getByRole('button', { name: 'Restart', exact: true }));
    await expect.poll(() => called('act').some((c) => c.args[0] === 'restart')).toBe(true);
    await press(page.locator('.memp-state').getByRole('button', { name: 'Settings', exact: true }));
    await expect.poll(() => views.getByRole('button', { name: 'Settings', exact: true }).getAttribute('aria-pressed')).toBe('true');
    await page.getByRole('main', { name: 'Settings' }).locator('section.mset[aria-label="Memory"]').waitFor();
    await press(memoryButton);
    await page.getByText('Memory needs a git folder.', { exact: true }).waitFor();
    await fetch(new URL('/api/memory/settings', srv.url), { method: 'PUT', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'memory.on', value: false }) });
    const now = await chosen(folder);   // the page was left and opened again: a change of folder reads the view anew
    await choose(folder, [folderA, folderB].find((p) => p !== now)!);
    await page.getByText('Memory is off. Turn it on in Settings.', { exact: true }).waitFor();
    expect(await page.getByRole('tablist').count()).toBe(0);
    await fetch(new URL('/api/memory/settings', srv.url), { method: 'PUT', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'memory.on', value: true }) });
    f.health = { state: 'ready', can: ['pack', 'recall', 'write', 'edit', 'hide', 'feedback', 'history'], kinds: ['alpha', 'beta'], statuses: ['active', 'archived'] };

    // 6. an old playbook opens with no recall node, says why, and leaving it writes nothing
    await page.getByRole('navigation', { name: 'Chats' }).locator(`section.group:has-text("${path.basename(folderA)}") button.item`).first().click();
    const flow = async (name: string) => {
      await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
      await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${name}$`) }) }).click();
      await page.locator('.ebar b', { hasText: `${name}.reins.md` }).waitFor();
    };
    await flow('retired');
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.locator('.blk[data-id]').first().waitFor();
    expect(await page.locator('.blk[data-id^="recall"]').count()).toBe(0);
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    await expect.poll(() => page.getByRole('list', { name: 'Diagnostics' }).innerText()).toContain('Recall is retired');
    await flow('other');
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.blk[data-id="look"]').waitFor();
    expect(puts).toEqual([]);

    // 7. an unsaved edit in Code: Memory asks first; dismissing keeps the Chat pane side and the typed text; accepting opens the page
    await flow('retired');
    await page.getByRole('tab', { name: 'Code', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.focus();
    await editor.evaluate((e: any) => e.setSelectionRange(e.value.length, e.value.length));   // the caret to the end; Control+End does nothing on a Mac
    await page.keyboard.type('Z');
    const typed = await editor.inputValue();
    expect(typed.endsWith('Z')).toBe(true);
    const asked: string[] = [];
    page.once('dialog', (d) => { asked.push(d.message()); void d.dismiss(); });
    await press(memoryButton);
    await expect.poll(() => asked).toEqual(['Discard unsaved changes?']);
    expect(await heading.count()).toBe(0);
    expect(await editor.inputValue()).toBe(typed);
    page.once('dialog', (d) => { asked.push(d.message()); void d.accept(); });
    await press(memoryButton);
    await heading.waitFor();
    expect(asked).toEqual(['Discard unsaved changes?', 'Discard unsaved changes?']);
    // a note that names its session opens that session: the Chat, with the Sessions rail
    gone.clear();   // the note was hidden in step 3
    for (const i of f.items) delete i.hidden;   // the fake keeps the hidden flag itself since W6 A5: show it again here too
    await choose(folder, folderB);
    await choose(folder, folderA);
    // both folders show the same rows here, so nothing says when the new list is in: a row can be replaced between the focus and the key. Press again then
    await expect.poll(async () => {
      if (!(await detail('Alpha renamed').count())) { await rowButton('Alpha renamed').focus({ timeout: 2000 }); await page.keyboard.press('Enter'); }
      return detail('Alpha renamed').count();
    }, { timeout: W, interval: 1000 }).toBe(1);
    await press(page.getByRole('button', { name: 'Open chat', exact: true }));
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    expect(await heading.count()).toBe(0);
    expect(puts).toEqual([]);
    expect(errors).toEqual([]);
  }, T);
});
