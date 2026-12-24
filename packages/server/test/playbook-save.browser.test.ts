// The Save button of the Playbook tab: it saves the field edit that is still on its way, and it does not write over a file that changed on disk without asking.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';
import { until } from './helpers.js';

const WF = '---\nreins: 1\nname: demo\nbudget: { turns: 10, minutes: 10, usd: 1.00 }\nalways: []\n---\n\n## phase plan\n> Write a plan.\n';

describe.skipIf(skip)('saving a playbook', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('Save takes the last field edit with it, and asks before it overwrites a changed file', async () => {
    let file = '';
    const w = await boot(async (_post, cwd) => {
      file = path.join(cwd, '.reins', 'workflows', 'demo.reins.md');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, WF);
    });
    close = w.close;
    const { page } = w;
    const disk = () => fs.readFileSync(file, 'utf8');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const row = page.locator('.wflist .item', { hasText: 'demo' });
    const field = (name: string) => page.getByRole('region', { name: 'Budget' }).getByLabel(name, { exact: true });

    await w.views('Playbooks');
    await row.click();
    await page.locator('.cv-start').click();
    await field('Turns').fill('20');
    await field('Turns').press('Enter');
    await expect.poll(() => save.isEnabled(), { timeout: 15_000 }).toBe(true);
    // The edit goes to the server and back; a slow answer makes sure Save is pressed before it lands.
    await page.route('**/preview', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
    await field('Minutes').fill('33');
    await save.click();
    await until(() => disk() !== WF, 15_000);
    expect(disk()).toContain('budget: { turns: 20, minutes: 33, usd: 1.00 }');
    await page.unroute('**/preview');

    // Someone else writes the file while it is open here.
    const theirs = WF.replace('Write a plan.', 'Their plan.');
    const change = async (turns: string) => { await field('Turns').fill(turns); await field('Turns').press('Enter'); await expect.poll(() => save.isEnabled(), { timeout: 15_000 }).toBe(true); };
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    fs.writeFileSync(file, theirs);
    await change('21');
    const asked: string[] = [];
    let yes = false;
    page.on('dialog', (d) => { asked.push(d.message()); void (yes ? d.accept() : d.dismiss()); });
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Not saved' }).waitFor();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('changed on disk');
    expect(disk()).toBe(theirs);

    yes = true;
    await save.click();
    await until(() => disk() !== theirs, 15_000);
    expect(disk()).toContain('turns: 21');

    // Or take the version on disk: a refused save lets the open row be opened again.
    fs.writeFileSync(file, theirs);
    await change('22');
    yes = false;
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Not saved' }).waitFor();
    yes = true;
    await row.click();
    await expect.poll(() => field('Turns').inputValue(), { timeout: 15_000 }).toBe('10');
    expect(disk()).toBe(theirs);
    expect(w.errors).toEqual([]);
  }, T);
});
