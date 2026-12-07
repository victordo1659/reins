// W5 V1c (spec 13.3, 8.1, 8.2): a tool question says what the tool would do in plain words with the JSON under Details, a long command opens Details by itself,
// and a tool group lists plain lines. Headless Chromium, the built app, a real server and the real loop on the fake Messages server.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import type { Server } from '../src/server.js';
import { browserLoop } from './browser-loop.js';
import type { LoopTurn } from './helpers.js';
import { tmpDir, request, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1c/', import.meta.url)));
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('plain words for tools (W5 8.1, 8.2)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('the question headline is plain and the JSON is under Details; a long path opens Details by itself; the tool group lists plain lines', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    // The loop asks before a write only outside the project folder, so each chat reads a file in its own folder, then edits one elsewhere (the question).
    // The edited files sit in folders whose paths are over 120 characters (the words cut it) and over 200 (the prompt line is long, Details opens).
    const base = tmpDir();
    const folderOf = (file: number) => {
      const seg = Math.floor((file - base.length - '/src/upload.mjs'.length - 3) / 2);
      const dir = path.join(base, 'd'.repeat(seg), 'e'.repeat(seg));
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'upload.mjs'), 'one\n');
      return dir;
    };
    const short = tmpDir();
    fs.mkdirSync(path.join(short, 'src'));
    fs.writeFileSync(path.join(short, 'src', 'upload.mjs'), 'one\n');
    const mid = folderOf(150);
    const deep = folderOf(215);
    expect(path.join(mid, 'src', 'upload.mjs').length).toBeGreaterThan(120);
    expect(path.join(deep, 'src', 'upload.mjs').length).toBeGreaterThan(200);
    expect(path.join(deep, 'src', 'upload.mjs').length).toBeLessThan(255);   // Windows refuses a path of 260
    const projects = [tmpDir(), tmpDir(), tmpDir()];
    const notes = projects.map((p) => path.join(p, 'notes.txt'));
    for (const n of notes) fs.writeFileSync(n, 'notes\n');
    const edited = [short, mid, deep].map((d) => path.join(d, 'src', 'upload.mjs'));
    const w = await browserLoop(projects.map((_, i): LoopTurn => ({
      on: `change upload ${'AMB'[i]}`,
      // two Reads first: the "Taking a restore point" note (shown when the point takes over 1 s, as on a slow disk) lands before the Edit and would split a Read + Edit pair
      tools: [{ name: 'Read', input: { file_path: notes[i] } }, { name: 'Read', input: { file_path: notes[i] } }, { name: 'Edit', input: { file_path: edited[i], old_string: 'one', new_string: 'two' } }],
    })), { server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog') } });
    close = w.close;
    srv = w.srv;
    const idA = (await request(srv, 'POST', '/api/sessions', { body: { cwd: projects[0] } })).json.id as string;
    const idM = (await request(srv, 'POST', '/api/sessions', { body: { cwd: projects[1] } })).json.id as string;
    const idB = (await request(srv, 'POST', '/api/sessions', { body: { cwd: projects[2] } })).json.id as string;
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const shot = (n: string) => page.screenshot({ path: path.join(SHOTS, `plain-words-${n}.png`) });
    const open = async (id: string) => {
      if (page.url() === 'about:blank') await page.goto(srv!.url);   // the token rides in the first address only
      await page.getByRole('navigation', { name: 'Views' }).waitFor();
      await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
      await page.reload();
      await page.getByRole('textbox', { name: 'Message' }).waitFor();
    };
    const box = page.getByRole('textbox', { name: 'Message' });
    const idle = () => page.locator('.statusbar [data-status="idle"]').waitFor();
    const tool = page.getByRole('region', { name: 'tool question' });
    const opened = (details: ReturnType<Page['locator']>) => details.getAttribute('open').then((v) => v !== null);

    // 1. a short path: the headline says what the edit would do, the JSON is behind Details, closed
    await open(idA);
    await box.fill('change upload A');
    await box.press('Enter');
    await tool.waitFor();
    const file = edited[0]!;   // the Edit names src/upload.mjs in a folder other than the chat's
    expect(await tool.locator('.qprompt').first().innerText()).toBe(`Change the file ${file}`);
    const details = tool.locator('details.qdetails');
    expect(await opened(details)).toBe(false);
    await shot('01-plain-question');
    await details.locator('summary').click();
    expect(await opened(details)).toBe(true);
    expect(await tool.innerText()).not.toContain('Allow Edit');   // no terminal prompt and no key hint above the JSON
    expect(await tool.innerText()).not.toContain('[y / n');
    expect(await details.locator('.qprompt').count()).toBe(0);
    expect(JSON.parse(await details.locator('pre.qdetail').innerText()).file_path).toBe(file);
    await shot('02-details-open');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle();

    // 2. the tool group: two tools in a row are one fold; its summary counts them and names the plain lines; each tool keeps its name beside its plain line, JSON behind Details
    const fold = page.locator('details.toolrun');
    await fold.waitFor();
    const summary = await fold.locator('> summary').innerText();
    expect(summary).toMatch(/^Ran 2 tools: Read the file .*, Change the file/);
    await fold.locator('> summary').click();
    const edit = fold.locator('details.tool', { has: page.locator('summary b', { hasText: /^Edit$/ }) });
    await edit.waitFor();
    expect(await edit.locator('summary .sx-plain').innerText()).toBe(`Change the file ${file}`);
    const read = fold.locator('details.tool', { has: page.locator('summary b', { hasText: /^Read$/ }) });
    expect(await read.locator('summary .sx-plain').innerText()).toBe(`Read the file ${notes[0]}`);   // no table line for Read: the loop tool's own plain words
    await edit.locator('summary').click();
    const inner = edit.locator('details.sx-detail');
    expect(await opened(inner)).toBe(false);
    await inner.locator('summary').click();
    expect(JSON.parse(await inner.locator('pre').innerText()).file_path).toBe(file);
    await shot('03-tool-group');
    // the summary line is the sentence before its first colon (spec 8.2); say what it shows
    console.log(`tool group summary: ${summary}`);

    // 3a. a path of 121 to 200 characters: the words are cut and say "see Details" (looked at in the screenshot: Details stays closed, as `long` follows the 200 character rule)
    await open(idM);
    await box.fill('change upload M');
    await box.press('Enter');
    await tool.waitFor();
    expect(await tool.locator('.qprompt').first().innerText()).toMatch(/^Change the file .+ \(\d+ more characters, see Details\)$/);
    await shot('04-mid-path');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle();

    // 3b. a path over 200 characters: the headline ends with "(N more characters, see Details)" and Details is open by itself
    await open(idB);
    await box.fill('change upload B');
    await box.press('Enter');
    await tool.waitFor();
    const long = await tool.locator('.qprompt').first().innerText();
    expect(long).toMatch(/^Change the file .+ \(\d+ more characters, see Details\)$/);
    expect(await opened(tool.locator('details.qdetails'))).toBe(true);
    expect(JSON.parse(await tool.locator('pre.qdetail').innerText()).file_path).toBe(edited[2]);
    await shot('05-long-opens-details');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle();

    expect(errors).toEqual([]);
    expect(bad).toEqual([]);
  }, T);
});
