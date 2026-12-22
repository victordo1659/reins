// W31 T8: the / popup with 37 skills (search, recent, collapse), the step skills picker, and the chat's "Saved skill" lines, in headless Chromium against a real server.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome, toChat } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { shaOf } from '../src/skill-undo.js';
import { cleanup, request } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const SHOTS = 'E:/bench/w31-shots';
const T = 180_000;
const W = 15_000;
const OLD = '---\nname: csv-report\ndescription: Make a CSV summary\n---\n\nOld step.\nKeep this line.\n';
const NEW = '---\nname: csv-report\ndescription: Make a CSV summary\n---\n\nNew step.\nKeep this line.\n';
const MADE = '---\nname: review-made\ndescription: Made by the review\n---\n\nA step.\n';
const PLAYBOOK = `---
reins: 1
name: pick
budget: { turns: 40, minutes: 60, usd: 3.00 }
always: []
---

## phase fix
> Fix it.

## end
`;

describe.skipIf(skip)('skills in the app (W31 T8)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  let w: Awaited<ReturnType<typeof browserLoop>>;
  let id = '';
  let patchSeq = 0;
  const skills = () => path.join(w.dir, 'skills');
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  beforeAll(async () => {
    w = await browserLoop([], {
      claudeSub: 'key',
      prep: (home) => {
        const put = (name: string, desc: string, text?: string) => {
          fs.mkdirSync(path.join(home, 'skills', name), { recursive: true });
          fs.writeFileSync(path.join(home, 'skills', name, 'SKILL.md'), text ?? `---\nname: ${name}\ndescription: ${desc}\n---\n\nDo it.\n`);
        };
        for (let n = 0; n < 34; n++) put(`skill-${String(n).padStart(2, '0')}`, `Fake skill number ${n}`);
        put('csv-report', 'Make a CSV summary', NEW);
        put('invoice-helper', 'Build billing sheets');
        put('zeta', 'Used for invoice checks');
        put('review-made', 'Made by the review', MADE);
      },
      server: { appDir: APP, catalogDir: path.join(path.dirname(APP), 'no-catalog') },
    });
    close = w.close;
    fs.mkdirSync(path.join(w.cwd, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(w.cwd, '.reins', 'workflows', 'pick.reins.md'), PLAYBOOK);
    const r = await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } });
    id = r.json.id as string;
    // the rows `reins_skill` writes: a patch the chat made (backup = the old file), and a create the review made, then the review's own line
    const backup = path.join(w.dir, 'skill-undo', 'csv-report', '1-SKILL.md');
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.writeFileSync(backup, OLD);
    patchSeq = w.store.appendLog(id, { type: 'note', data: { text: 'Saved the skill csv-report (patch).', skill: 'csv-report', action: 'patch', file: 'SKILL.md', dir: path.join(skills(), 'csv-report'), backup, sha: shaOf(NEW) } }).seq;
    w.store.appendLog(id, { type: 'note', data: { text: 'Saved the skill review-made (create).', skill: 'review-made', action: 'create', file: 'SKILL.md', dir: path.join(skills(), 'review-made'), by: 'review', sha: shaOf(MADE) } });
    w.store.appendLog(id, { type: 'note', data: { text: 'Reins reviewed this chat: saved the skill review-made (create).', review: true, saved: ['the skill review-made (create)'], knowl: 0 } });
    fs.mkdirSync(SHOTS, { recursive: true });
    browser = await chromium.launch();
  }, T);

  const open = async (view = 'sessions') => {
    const page: Page = await (await browser!.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=${view}'`);
    await page.reload();
    return { page, errors };
  };

  it('the popup finds a part of a name or a line, cuts a group at 5 with "N more", folds, and remembers the last picks', async () => {
    const { page, errors } = await open();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const popup = page.getByRole('listbox', { name: 'Commands and skills' });
    const opts = popup.getByRole('option');
    const names = async () => (await opts.allInnerTexts()).map((t) => t.split(/\s/)[0]);

    // a bare / : the Skills group shows 5 and "34 more" (39 skills: the two bundled media skills count)
    await box.fill('/');
    await popup.waitFor();
    await popup.getByRole('option', { name: /35 more/ }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'popup-37-skills.png') });

    // arrow keys walk the visible lines; Enter on "more" opens the group
    await box.fill('/skill-');
    await expect.poll(() => opts.count()).toBe(6);          // 5 items and the "29 more" line
    for (let i = 0; i < 5; i++) await box.press('ArrowDown');
    await expect.poll(() => opts.nth(5).getAttribute('aria-selected')).toBe('true');
    await box.press('Enter');
    await expect.poll(() => opts.count()).toBe(34);
    await expect.poll(() => opts.nth(5).getAttribute('aria-selected')).toBe('true');   // the cursor is on the first line that came out
    await page.screenshot({ path: path.join(SHOTS, 'popup-group-open.png') });

    // a click on the group head folds it
    await popup.locator('.dd-group', { hasText: /skills/i }).click();
    await expect.poll(() => opts.count()).toBe(0);
    await popup.locator('.dd-group.folded').waitFor();
    await popup.locator('.dd-group', { hasText: /skills/i }).click();
    await expect.poll(() => opts.count()).toBe(34);

    // any part of a name, then a part of the line; a name that starts with it comes first
    await box.fill('/report');
    await expect.poll(names).toEqual(['/csv-report', '/template-build-task']);   // the second by its line
    await box.fill('/INVOICE');
    await expect.poll(names).toEqual(['/invoice-helper', '/zeta']);

    // a pick is remembered: the next bare / lists it first under Recent
    await box.fill('/csv');
    await box.press('Enter');
    await page.locator('.chip.tag', { hasText: '/csv-report' }).waitFor();
    await page.getByRole('button', { name: 'Remove /csv-report' }).click();
    await box.fill('/');
    await popup.waitFor();
    await expect.poll(async () => (await popup.locator('.dd-group').first().innerText()).toLowerCase()).toBe('recent');
    expect((await names())[0]).toBe('/csv-report');
    expect(await page.evaluate(`localStorage.getItem('reins.recent')`)).toContain('Skills:csv-report');
    await page.screenshot({ path: path.join(SHOTS, 'popup-recent.png') });
    expect(errors).toEqual([]);
  }, T);

  it('the step inspector shows skills as chips: suggestions filter, Enter adds, x removes, and the text keeps `skills: a, b`', async () => {
    const { page, errors } = await open();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^pick$/ }) }).click();
    await page.locator('.ebar b', { hasText: 'pick.reins.md' }).waitFor();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.blk[data-id="fix"]').click();
    const inspector = page.locator('aside[aria-label="Inspector"]');
    const add = inspector.getByRole('textbox', { name: /Add to Skills/ });
    await add.click();
    await add.fill('csv');
    const list = inspector.getByRole('listbox', { name: 'Installed skills' });
    await expect.poll(async () => list.getByRole('option').allInnerTexts()).toEqual(['csv-report']);
    await page.screenshot({ path: path.join(SHOTS, 'step-picker.png') });
    await add.press('Enter');
    await inspector.getByRole('listitem').filter({ hasText: 'csv-report' }).waitFor();
    await add.fill('zet');
    await add.press('Enter');
    await expect.poll(() => inspector.getByRole('listitem').count()).toBe(2);
    const code = async () => { await page.getByRole('tab', { name: 'Code', exact: true }).click(); const t = await page.getByRole('textbox', { name: 'Playbook text' }).inputValue(); await page.getByRole('tab', { name: 'Visual', exact: true }).click(); await page.locator('.cv-start').waitFor(); return t; };
    expect(await code()).toMatch(/skills: csv-report, zeta/);
    // W53: the playbook list sits inside the frame, so at 1280 the inspector can lie over the selected block; it is already open then
    if (!(await inspector.isVisible())) await page.locator('.blk[data-id="fix"]').click();
    await inspector.getByRole('button', { name: 'Remove csv-report' }).click();
    await expect.poll(() => inspector.getByRole('listitem').count()).toBe(1);
    expect(await code()).toMatch(/skills: zeta\b/);
    expect(errors).toEqual([]);
  }, T);

  it('the chat shows a save as one line with Open, See changes and Undo; the review is one quiet line with the same buttons', async () => {
    const { page, errors } = await open();
    await toChat(page);   // the editor the last test left open comes back with the page: go to the chat
    const line = page.locator('.skline', { hasText: 'Fixed skill csv-report (SKILL.md)' });
    await line.waitFor();
    await page.locator('.sx-review', { hasText: 'Reins reviewed this chat' }).waitFor();
    // the review's save is inside its line, not a second line of its own
    expect(await page.locator('.skline', { hasText: 'Saved skill review-made' }).count()).toBe(1);
    await page.screenshot({ path: path.join(SHOTS, 'chat-save-lines.png') });

    await line.getByRole('button', { name: 'See changes' }).click();
    await line.locator('.dl.add', { hasText: 'New step.' }).waitFor();
    await line.locator('.dl.del', { hasText: 'Old step.' }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, 'chat-save-changes.png') });
    await line.getByRole('button', { name: 'See changes' }).click();

    await line.getByRole('button', { name: 'Open' }).click();
    await line.locator('.cv-text', { hasText: 'New step.' }).waitFor();
    await line.getByRole('button', { name: 'Open' }).click();

    // a change by hand after the save: Undo says no, in words, and the file is left alone
    const file = path.join(skills(), 'csv-report', 'SKILL.md');
    fs.writeFileSync(file, `${NEW}edited by hand\n`);
    await line.getByRole('button', { name: 'Undo' }).click();
    await line.getByRole('alert').filter({ hasText: 'changed after the save' }).waitFor();
    expect(fs.readFileSync(file, 'utf8')).toBe(`${NEW}edited by hand\n`);
    fs.writeFileSync(file, NEW);

    await line.getByRole('button', { name: 'Undo' }).click();
    await line.getByText('(undone)').waitFor();
    expect(fs.readFileSync(file, 'utf8')).toBe(OLD);
    expect(w.store.readLog(id).some((r) => (r.data as { undid?: number } | null)?.undid === patchSeq)).toBe(true);

    // the review's save: its Undo removes the skill it made
    const made = page.locator('.skline', { hasText: 'Saved skill review-made' });
    await made.getByRole('button', { name: 'Undo' }).click();
    await made.getByText('(undone)').waitFor();
    expect(fs.existsSync(path.join(skills(), 'review-made'))).toBe(false);
    expect(errors.filter((e) => !/409/.test(e))).toEqual([]);   // the refused Undo above is a 409, as asked
  }, T);
});







