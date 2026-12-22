// W42 T10: right-click menu and Delete on the playbook list.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';

const WF = (name: string) => `---\nreins: 1\nname: ${name}\nbudget: { turns: 10, minutes: 10, usd: 1.00 }\nalways: []\n---\n\n## phase plan\n> Write a plan.\n\n## end\n`;

describe.skipIf(skip)('menus on Playbooks (W42 T10)', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('playbook Delete', async () => {
    let wf = '';
    const w = await boot(async (_post, cwd) => {
      wf = path.join(cwd, '.reins', 'workflows');
      fs.mkdirSync(wf, { recursive: true });
      fs.writeFileSync(path.join(wf, 'keep-me.reins.md'), WF('keep-me'));
      fs.writeFileSync(path.join(wf, 'drop-me.reins.md'), WF('drop-me'));
    });
    close = w.close;
    const { page, menu } = w;

    // a playbook: Open, Run, Delete…; Delete asks, names the file, and removes it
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
