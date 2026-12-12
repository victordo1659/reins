import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { afterEach, expect, it } from 'vitest';
import { browserLoop } from './browser-loop.js';
import { skipWelcome } from './browser-start.js';
import { askedQuestion, cleanup, request, tmpDir } from './http-helpers.js';

const appDir = fileURLToPath(new URL('../../app/dist/', import.meta.url));
type Player = { videoWidth: number; muted: boolean; play(): Promise<void>; currentTime: number };
afterEach(cleanup);

it.skipIf(!fs.existsSync(path.join(appDir, 'index.html')) && !process.env.CI)('shows the job revision and asks again after a stale approval in the built app', async () => {
  const { srv, store, cwd, engine, close } = await browserLoop([{ text: 'Scene ok.' }, { text: 'Sound ok.' }], { claudeSub: 'key', server: { appDir, catalogDir: path.join(tmpDir(), 'no-catalog') } });
  const browser = await chromium.launch({ headless: true });
  try {
    const api = (url: string, body: unknown) => request(srv, 'POST', url, { body });
    const put = (name: string, text: string) => fs.writeFileSync(path.join(cwd, name), text);
    const started = path.join(cwd, 'starts.txt');
    put('rules.json', JSON.stringify([
      { id: 'scare', instruction: 'Show the rule when the scare happens', appliesTo: ['Scene', 'Sound'], check: { file: 'cue.txt', fields: ['card', 'hit'] } },
      { id: 'lighting', instruction: 'Match the reference lighting', appliesTo: ['Scene'] },
    ]));
    put('cue.txt', '{"card":267,"hit":297}');
    const clip = process.env.REINS_JOB_RULES_CLIP;
    const preview = clip ? 'preview.mp4' : 'preview.png';
    fs.writeFileSync(path.join(cwd, preview), clip ? fs.readFileSync(clip) : Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZygAAAAASUVORK5CYII=', 'base64'));
    put('start.cjs', "require('node:fs').appendFileSync('starts.txt', 'start\\n')");
    put('flow.reins.md', `---\nreins: 1\nname: job rules\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## subagent Scene\nmode: read-only\nrules: rules.json\n> Place the card.\n\n## subagent Sound\nmode: read-only\nrules: rules.json\n> Place the hit.\n\n## job-rules\nid: render\nrules: rules.json\ninputs: cue.txt, start.cjs\npreview: ${preview}\naction: node start.cjs\n`);
    const session = await api('/api/sessions', { cwd, engine });
    expect(session.status).toBe(200);
    const id = session.json.id as string;
    expect((await api(`/api/sessions/${id}/run`, { path: path.join(cwd, 'flow.reins.md') })).status).toBe(200);
    const trust = await askedQuestion(store, id, 'trust');
    expect((await api(`/api/sessions/${id}/answer`, { questionId: trust.id, answer: 'y' })).status).toBe(200);
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await skipWelcome(page);
    await page.goto(`${srv.url}&s=${encodeURIComponent(id)}`);
    const gate = page.getByRole('region', { name: /^gate question/ });
    const resume = page.getByRole('region', { name: /^resume question/ });
    await resume.getByText(/Failed: card at frame 267, hit at frame 297/).waitFor({ timeout: 8_000 });
    expect(await page.locator('.startp').count()).toBe(0);   // a chat with a run is not a new chat: no start suggestions over it
    for (const step of ["Scene", "Sound"]) await page.getByText(step, { exact: true }).first().click();
    // Each worker got only the rules that name it, and the feed says which.
    await page.getByText(/Subagent Scene .*Rules sent \(scare, lighting\)$/).waitFor({ timeout: 8_000 });
    await page.getByText(/Subagent Sound .*Rules sent \(scare\)$/).waitFor({ timeout: 8_000 });
    if (process.env.REINS_JOB_RULES_FEED_SHOT) await page.screenshot({ path: process.env.REINS_JOB_RULES_FEED_SHOT });
    expect(fs.existsSync(started)).toBe(false);
    put('cue.txt', '{"card":267,"hit":267}');
    await resume.getByRole('button', { name: 'Resume', exact: true }).click();
    const first = await askedQuestion(store, id, 'gate');
    await gate.getByText(/Show the rule when the scare happens/).waitFor({ timeout: 8_000 });
    if (clip) {
      const video = gate.locator('video');
      await expect.poll(() => video.evaluate((el) => (el as unknown as Player).videoWidth), { timeout: 8_000 }).toBeGreaterThan(1);
      await video.evaluate(async (el) => { const player = el as unknown as Player; player.muted = true; await player.play(); });
      await expect.poll(() => video.evaluate((el) => (el as unknown as Player).currentTime)).toBeGreaterThan(0);
      expect((await video.boundingBox())!.height).toBeGreaterThan(300);   // big on the card, not a thumbnail
      await gate.getByRole('button', { name: 'Open preview.mp4 full size' }).click();
      const viewer = page.getByRole('dialog', { name: 'preview.mp4' });
      await viewer.locator('video').waitFor();
      expect((await viewer.locator('video').boundingBox())!.height).toBeGreaterThan(900);
      if (process.env.REINS_JOB_RULES_VIEWER_SHOT) await page.screenshot({ path: process.env.REINS_JOB_RULES_VIEWER_SHOT });
      await page.keyboard.press('Escape');
      await viewer.waitFor({ state: 'hidden' });
    } else {
      await gate.getByRole('img', { name: preview }).waitFor({ timeout: 8_000 });
    }
    expect(await gate.innerText()).toContain('Passed: card and hit at frame 267');
    expect(await gate.innerText()).toContain('Needs review');
    const technical = gate.getByText('Technical details', { exact: true });
    expect(await gate.locator('.qdetail').isVisible()).toBe(false);
    await technical.click();
    expect(await gate.locator('.qdetail').innerText()).toMatch(/cue\.txt=\w+.*revision=[a-f0-9]{64}/);
    await technical.click();
    if (process.env.REINS_JOB_RULES_SHOT) await gate.screenshot({ path: process.env.REINS_JOB_RULES_SHOT });
    put('cue.txt', '{"card":297,"hit":297}');
    await gate.getByRole('button', { name: 'Approve', exact: true }).click();
    const fresh = page.locator(`section.gate[data-qid]:not([data-qid="${first.id}"])`);
    await fresh.waitFor({ timeout: 15_000 });
    expect(fs.existsSync(started)).toBe(false);
    expect(await fresh.locator('.qdetail').innerText()).not.toBe(first.detail);
    await fresh.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect.poll(() => fs.existsSync(started) && fs.readFileSync(started, 'utf8'), { timeout: 15_000 }).toBe('start\n');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await close();
  }
}, 60_000);
