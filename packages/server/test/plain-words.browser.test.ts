// W5 V1c (spec 13.3, 8.1, 8.2): a tool question says what the tool would do in plain words with the JSON under Details, a long command opens Details by itself,
// and a tool group lists plain lines. Headless Chromium, the built app, a real server and the fake engine.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup } from './helpers.js';
import { PROBE, tmpDir, request, cleanup, idleMachine } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const SHOTS = path.resolve(fileURLToPath(new URL('../../../spike/tmp/w5-v1c/', import.meta.url)));
const APPROVAL = { fixture: 'claude-2.1.281-approval-allow-hold.jsonl', approve: true };
const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const T = 180_000;
const W = 15_000;

describe.skipIf(skip)('plain words for tools (W5 8.1, 8.2)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let base = '';
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
    if (base) fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, T);

  it('the question headline is plain and the JSON is under Details; a long path opens Details by itself; the tool group lists plain lines', async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const fake = fakeSetup([APPROVAL, TURNS]);   // each chat has its own fake process, so each chat's first turn is the approval turn
    base = fake.base;
    // project folders whose paths make the recorded Edit's file over 120 characters (the words cut it) and over 200 (the prompt line is long, Details opens)
    const folderOf = (file: number) => {
      const seg = Math.floor((file - base.length - '/src/upload.mjs'.length - 3) / 2);
      const dir = path.join(base, 'd'.repeat(seg), 'e'.repeat(seg));
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    };
    const mid = folderOf(150);
    const deep = folderOf(215);
    expect(path.join(mid, 'src', 'upload.mjs').length).toBeGreaterThan(120);
    expect(path.join(deep, 'src', 'upload.mjs').length).toBeGreaterThan(200);
    expect(path.join(deep, 'src', 'upload.mjs').length).toBeLessThan(255);   // Windows refuses a path of 260
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const idA = (await request(srv, 'POST', '/api/sessions', { body: { cwd: fake.dir } })).json.id as string;
    const idM = (await request(srv, 'POST', '/api/sessions', { body: { cwd: mid } })).json.id as string;
    const idB = (await request(srv, 'POST', '/api/sessions', { body: { cwd: deep } })).json.id as string;
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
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
    await box.fill('change upload');
    await box.press('Enter');
    await tool.waitFor();
    const file = path.join(fake.dir, 'src', 'upload.mjs');   // the recorded Edit names src/upload.mjs under the chat's folder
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
    expect(summary).toMatch(/^Ran 2 tools: Reads a text file and returns its lines numbered from 1, Change the file/);
    await fold.locator('> summary').click();
    const edit = fold.locator('details.tool', { has: page.locator('summary b', { hasText: /^Edit$/ }) });
    await edit.waitFor();
    expect(await edit.locator('summary .sx-plain').innerText()).toBe(`Change the file ${file}`);
    const read = fold.locator('details.tool', { has: page.locator('summary b', { hasText: /^Read$/ }) });
    expect(await read.locator('summary .sx-plain').innerText()).toBe(`Reads a text file and returns its lines numbered from 1: ${file}`);   // no table line for Read: the loop tool's first sentence, then the detail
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
    await box.fill('change upload');
    await box.press('Enter');
    await tool.waitFor();
    expect(await tool.locator('.qprompt').first().innerText()).toMatch(/^Change the file .+ \(\d+ more characters, see Details\)$/);
    await shot('04-mid-path');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle();

    // 3b. a path over 200 characters: the headline ends with "(N more characters, see Details)" and Details is open by itself
    await open(idB);
    await box.fill('change upload');
    await box.press('Enter');
    await tool.waitFor();
    const long = await tool.locator('.qprompt').first().innerText();
    expect(long).toMatch(/^Change the file .+ \(\d+ more characters, see Details\)$/);
    expect(await opened(tool.locator('details.qdetails'))).toBe(true);
    expect(JSON.parse(await tool.locator('pre.qdetail').innerText()).file_path).toBe(path.join(deep, 'src', 'upload.mjs'));
    await shot('05-long-opens-details');
    await tool.getByRole('button', { name: 'Allow', exact: true }).click();
    await idle();

    expect(errors).toEqual([]);
    expect(bad).toEqual([]);
  }, T);
});
