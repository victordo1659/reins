// W42 T10: right-click menus on the Agents board and its list of parallel runs.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';
import { tmpDir } from './http-helpers.js';
import { choose } from './browser-start.js';

describe.skipIf(skip)('menus on Agents (W42 T10)', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('a board row menu, and Forget run', async () => {
    const w = await boot(async (post) => {
      const base = tmpDir();
      fs.mkdirSync(path.join(base, 'repo'));
      const dirs = ['core', 'app'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
      await post('/api/parallel', { title: 'Migrate 4 packages', repo: path.join(base, 'repo'), tasks: dirs.map((dir, i) => ({ name: ['core', 'app'][i], dir })) });
    });
    close = w.close;
    const { page, menu } = w;

    // 1. the board: a row's menu has Open chat and Archive
    await w.views('Agents');
    const row = page.locator('.ag', { hasText: 'Alpha chat' });
    await row.waitFor();
    await row.click({ button: 'right' });
    for (const n of ['Open chat', 'Archive', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await page.keyboard.press('Escape');

    // 2. a picked parallel run has a Forget run button: it asks, then the run leaves the dropdown
    const board = page.getByRole('main', { name: 'Agents' });
    const runPick = board.getByRole('combobox', { name: 'Parallel run' });
    await choose(runPick, 'Migrate 4 packages · 0 of 2 done');
    const forget = board.getByRole('button', { name: 'Forget run…' });
    const asked: string[] = [];
    page.once('dialog', (d) => { asked.push(d.message()); void d.dismiss(); });
    await forget.click();
    expect(asked).toEqual(['Forget the run "Migrate 4 packages"? Its chats stay.']);
    expect(await forget.count()).toBe(1);   // kept
    page.once('dialog', (d) => void d.accept());
    await forget.click();
    await runPick.waitFor({ state: 'detached' });
    await row.waitFor();   // the filter is back to all
    expect(w.errors).toEqual([]);
  }, T);
});
