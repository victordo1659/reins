// A running playbook in the app: the run bar says what the step does, Skip step leaves it, and a typed "skip" or "stop" is an order.
import { afterAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, skip, T } from './list-menus-boot.js';

const step = (name: string) => `## subagent ${name}\n> Work on ${name}.\n`;
const WF = `---\nreins: 1\nname: demo\nbudget: { turns: 20, minutes: 60 }\nalways: []\n---\n\n${['topics', 'openings', 'scripts'].map(step).join('\n')}`;
const works = (file: string) => ({ tools: [{ tool: 'Read', input: { file_path: file }, id: file }], hold: true });

describe.skipIf(skip)('steering a playbook run', () => {
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => { await close?.(); }, T);

  it('Skip step, then "just skip it", then "stop"', async () => {
    const w = await boot(async (_post, cwd) => { fs.writeFileSync(path.join(cwd, 'demo.reins.md'), WF); }, [works('topics.md'), works('openings.md'), works('scripts.md')]);
    close = w.close;
    const { page } = w;
    const bar = page.locator('.runline').first();
    const say = async (text: string) => { const box = page.getByRole('textbox', { name: /message/i }).first(); await box.fill(text); await box.press('Enter'); };
    const minutes: Array<() => void> = [];   // what the run does once a minute, so the test can let 20 of them pass
    const every = vi.spyOn(globalThis, 'setInterval');
    await w.post(`/api/sessions/${w.id}/run`, { path: 'demo.reins.md' });

    await page.getByRole('button', { name: 'Trust', exact: true }).click();
    await expect.poll(() => bar.innerText(), { timeout: 15_000 }).toContain('topics.md');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await bar.getByRole('button', { name: 'Skip step' }).click();
    await expect.poll(() => bar.innerText(), { timeout: 15_000 }).toContain('openings.md');
    await page.getByText(/You skipped .topics/).first().waitFor();

    await say('just skip it');
    if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: process.env.SHOT.replace('.png', '-1.png') }); }
    await expect.poll(() => bar.innerText(), { timeout: 15_000 }).toContain('scripts.md');
    await expect.poll(() => page.getByText('Sending', { exact: true }).count(), { timeout: 15_000 }).toBe(0);

    for (const [fn, ms] of every.mock.calls) if (ms === 60_000) minutes.push(fn as () => void);
    every.mockRestore();
    const pass = (n: number) => { for (let i = 0; i < n; i++) for (const m of minutes) m(); };
    const warning = page.getByText(/"scripts" has worked for \d+ minutes/);
    pass(20);
    await warning.first().waitFor();
    pass(5);
    expect(await warning.count()).toBe(1);

    await say('stop');
    await page.getByRole('button', { name: 'Skip this step' }).first().waitFor();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-2.png') });
    expect(w.errors).toEqual([]);
  }, T);
});
