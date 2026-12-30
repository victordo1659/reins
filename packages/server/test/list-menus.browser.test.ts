// W42 T10: right-click menus on the Agents board (and its list of parallel runs) and on the playbook list.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';
import { tmpDir } from './http-helpers.js';
import { choose } from './browser-start.js';

const WF = (name: string) => `---\nreins: 1\nname: ${name}\nbudget: { turns: 10, minutes: 10, usd: 1.00 }\nalways: []\n---\n\n## phase plan\n> Write a plan.\n\n## end\n`;

describe.skipIf(skip)('menus on Agents and Playbooks (W42 T10)', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('a board row menu, Forget run, and playbook Delete', async () => {
    let wf = '';
    const w = await boot(async (post, cwd) => {
      const base = tmpDir();
      fs.mkdirSync(path.join(base, 'repo'));
      const dirs = ['core', 'app'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
      await post('/api/parallel', { title: 'Migrate 4 packages', repo: path.join(base, 'repo'), tasks: dirs.map((dir, i) => ({ name: ['core', 'app'][i], dir })) });
      wf = path.join(cwd, '.reins', 'workflows');
      fs.mkdirSync(wf, { recursive: true });
      fs.writeFileSync(path.join(wf, 'keep-me.reins.md'), WF('keep-me'));
      fs.writeFileSync(path.join(wf, 'drop-me.reins.md'), WF('drop-me'));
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

    // 3. a playbook: Open, Run, Delete…; Delete asks, names the file, and removes it
    await w.views('Playbooks');
    const item = (n: string) => page.locator('.wflist .item', { hasText: n });
    await item('drop-me').waitFor();
    await item('drop-me').click({ button: 'right' });
    for (const n of ['Open', 'Run', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByText('Delete the playbook "drop-me"? Its file drop-me.reins.md is removed from the folder. This cannot be undone.').waitFor();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await item('drop-me').waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(wf, 'drop-me.reins.md'))).toBe(false);
    expect(fs.existsSync(path.join(wf, 'keep-me.reins.md'))).toBe(true);
    expect(await item('keep-me').count()).toBe(1);
    expect(w.errors).toEqual([]);
  }, T);
});
