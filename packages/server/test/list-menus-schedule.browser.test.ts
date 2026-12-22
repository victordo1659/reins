// W42 T10: right-click menus and Delete on the Schedule jobs.
import { describe, it, expect, afterAll } from 'vitest';
import { boot, skip, T } from './list-menus-boot.js';

describe.skipIf(skip)('menus on Schedule (W42 T10)', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('job Delete', async () => {
    const w = await boot(async (post, cwd) => {
      await post('/api/cron', { name: 'Nightly check', schedule: 'every 2h', prompt: 'look around', cwd });
      await post('/api/cron', { name: 'Weekly sweep', schedule: 'every 24h', prompt: 'sweep', cwd });
    });
    close = w.close;
    const { page, menu } = w;

    // a job: Run now, Pause, Edit, Delete…; Delete asks, then the job leaves Schedule
    await w.views('Schedule');
    const job = (n: string) => page.locator('main .lrow', { hasText: n });
    await job('Nightly check').waitFor();
    await job('Nightly check').click({ button: 'right' });
    for (const n of ['Run now', 'Pause', 'Edit', 'Delete…']) expect(await menu.getByRole('menuitem', { name: n, exact: true }).count()).toBe(1);
    await menu.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await job('Nightly check').waitFor({ state: 'detached' });
    expect(await job('Weekly sweep').count()).toBe(1);
    await page.getByRole('button', { name: 'Weekly sweep', exact: true }).click();
    await page.getByRole('main').getByRole('button', { name: 'Remove', exact: true }).waitFor();   // the button stays for a mouse, on the job's page
    expect(w.errors).toEqual([]);
  }, T);
});
