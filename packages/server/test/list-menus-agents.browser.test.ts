// W42 T10: right-click menus on the Agents board and its list of parallel runs.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';
import { tmpDir } from './http-helpers.js';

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

    // 2. a parallel run in the side list: Forget run… asks, then the run leaves the list
    const run = page.getByRole('complementary', { name: 'Agents' }).getByRole('button', { name: /Migrate 4 packages/ });
    await run.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Forget run…', exact: true }).click();
    await menu.getByText('Forget the run "Migrate 4 packages"? Its chats stay.').waitFor();
    await menu.getByRole('menuitem', { name: 'Forget', exact: true }).click();
    await run.waitFor({ state: 'detached' });
    expect(w.errors).toEqual([]);
  }, T);
});
