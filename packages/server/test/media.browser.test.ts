// W25 task J: media in the built app, in headless Chromium, against a real server, the real loop and a fake provider that records every request.
//   1. paste a PNG into the composer: the chip shows a thumbnail (a blob: src), Send, the message row shows the image, the provider got an image block.
//   2. the model reads a PNG with Read: the image shows in the tool bead, and the provider got it inside the tool result.
//   3. with the agent working, attach and send: the steer row shows the image, and the provider got it after the tool results.
// No network, a fake key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider, type FakeRequest } from './fake-provider.js';
import { PROBE } from './http-helpers.js';
import { GREEN_PNG, RED_PNG } from './media-fixtures.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 20_000;
const PROVIDER = 'mediafake';

describe.skipIf(skip)('W25 media in the chat', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let mods: Mods | undefined;
  let fake: Awaited<ReturnType<typeof startFakeProvider>> | undefined;
  let root = '';
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    mods?.dispose();
    await fake?.close();
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
  }, T);

  const asList = (c: unknown): any[] => (Array.isArray(c) ? c : []);
  /** The calls that reached the fake's Messages route, in order. */
  const calls = (): FakeRequest[] => (fake?.requests ?? []).filter((r) => r.path.endsWith('/v1/messages'));
  const lastUser = (r: FakeRequest) => (r.body.messages as any[]).filter((m) => m.role === 'user').at(-1);
  const imageBlocks = (blocks: any[]) => blocks.filter((b) => b.type === 'image');

  it('pastes an image, reads one with Read, and attaches one to a steer', async () => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-media-b-')));
    const dir = path.join(root, '.reins');
    const folder = path.join(root, 'proj');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'green.png'), GREEN_PNG());
    fs.writeFileSync(path.join(folder, 'note.txt'), 'hello\n');
    fake = await startFakeProvider();
    fs.mkdirSync(path.join(dir, 'mods', PROVIDER), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', PROVIDER, 'mod.json'), JSON.stringify({
      reins: 1, id: PROVIDER, kind: 'provider', version: '1.0.0', label: 'Media fake', protocol: 'anthropic-messages', untested: true, baseUrl: fake.url,
      auth: { style: 'bearer', keyEnv: ['MEDIA_FAKE_KEY'] }, defaultModel: 'mm', models: [{ id: 'mm', price: { input: 1, output: 2 } }],
    }, null, 2));
    const env = { MEDIA_FAKE_KEY: 'sk-media-0123456789abcdef', CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };
    mods = await startMods({ dir, env });
    const redactor = new Redactor({ home: dir, env, keyEnvNames: () => keyEnvNames(mods!) });
    store = openStore(':memory:');
    const s = store;
    srv = await startServer({
      store: s, dir, appDir: APP, mods, env, redactor, catalogDir: path.join(root, 'no-catalog'), probe: async () => PROBE,
      makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => s.hasConsent(id, origin), redactor),
    });
    const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
    const consent = await fetch(new URL(`/api/mods/${PROVIDER}/consent`, srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ origin: new URL(fake.url).origin }) });
    expect(consent.status).toBe(200);
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: auth, body: JSON.stringify({ cwd: folder, engine: PROVIDER }) });
    expect(made.status).toBe(200);
    const id = (await made.json() as { id: string }).id;

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();

    /** A paste of one file into the composer, as the clipboard hands it over. */
    // (a string: this package's tsconfig has no DOM types)
    const paste = (bytes: Buffer, name: string) => page.evaluate(`(() => {
      const file = new File([Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: 'image/png' });
      const data = new DataTransfer();
      data.items.add(file);
      document.getElementById('chat-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    const isBlob = async (img: Locator) => expect(await img.getAttribute('src')).toMatch(/^blob:/);

    // 1. paste, send at once (the upload still runs: the send waits for it), the row, and the provider's request
    fake.push({ text: 'It is red.' });
    await box.fill('what colour is this?');
    await paste(RED_PNG(), 'red.png');
    await box.press('Enter');
    const row = page.locator('.msg.user', { hasText: 'what colour is this?' });
    await row.locator('img.mimg').waitFor();
    await isBlob(row.locator('img.mimg'));
    await expect.poll(() => calls().length, { timeout: W }).toBe(1);
    const first = imageBlocks(asList(lastUser(calls()[0]!).content));
    expect(first).toHaveLength(1);
    expect(first[0].source).toMatchObject({ type: 'base64', media_type: 'image/png' });
    expect(Buffer.from(first[0].source.data, 'base64').equals(RED_PNG())).toBe(true);
    await page.getByText('It is red.').waitFor();
    await page.locator('.mchip').waitFor({ state: 'detached' }); // Send cleared the chip
    // a message sent before the session is idle again goes as a steer
    const idle = () => expect.poll(() => s.readLog(id).filter((r) => r.type === 'status').at(-1)?.data, { timeout: W }).toEqual({ status: 'idle' });
    await idle();

    // 2. the model reads a PNG: the image shows in the tool bead, and went to the provider inside the tool result
    fake.push({ toolCalls: [{ id: 'toolu_read', name: 'Read', args: JSON.stringify({ file_path: path.join(folder, 'green.png') }) }] }, { text: 'It is green.' });
    await box.fill('read green.png');
    await box.press('Enter');
    await page.getByText('It is green.').waitFor();
    await idle();
    await page.getByRole('button', { name: /^Worked for / }).first().click();   // W53: a finished turn folds its work
    const tool = page.locator('details.tool').first();
    await tool.locator('summary').click();
    await tool.locator('img.mimg').waitFor();
    await isBlob(tool.locator('img.mimg'));
    const resultCall = calls().find((c) => asList(lastUser(c).content).some((b) => b.type === 'tool_result'))!;
    const result = asList(lastUser(resultCall).content).find((b) => b.type === 'tool_result');
    expect(result.tool_use_id).toBe('toolu_read');
    const inResult = imageBlocks(asList(result.content));
    expect(inResult).toHaveLength(1);
    expect(Buffer.from(inResult[0].source.data, 'base64').equals(GREEN_PNG())).toBe(true);

    // 3. the agent works (a slow reply with a tool call); an image sent now rides on the steer and arrives after the tool results
    const before = calls().length;
    fake.push({ toolCalls: [{ id: 'toolu_note', name: 'Read', args: JSON.stringify({ file_path: path.join(folder, 'note.txt') }) }], delayMs: 500 }, { text: 'Got the steer.' });
    await box.fill('read note.txt');
    await box.press('Enter');
    await expect.poll(() => calls().length, { timeout: W }).toBe(before + 1); // the first call is in flight and its reply is slow: the agent is busy
    await paste(RED_PNG(), 'steer.png');
    await page.locator('.mchip img.mthumb').waitFor();
    // a click on the waiting picture opens it full size, and it zooms
    await page.getByRole('button', { name: 'Open steer.png full size' }).click();
    const zoomed = page.locator('.mviewer .mzoom-win img');
    await zoomed.waitFor();
    const width = async () => (await zoomed.boundingBox())!.width;
    const fit = await width();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(width, { timeout: W }).toBeGreaterThan(fit * 1.4);
    await page.getByRole('button', { name: 'Fit to the window' }).click();
    await expect.poll(async () => Math.round(await width()), { timeout: W }).toBe(Math.round(fit));
    await page.keyboard.press('Escape');
    await page.locator('.mviewer').waitFor({ state: 'detached' });
    await box.fill('and look at this');
    await box.press('Enter');
    await page.getByText('Got the steer.').waitFor();
    const steer = page.locator('.msg.user', { hasText: 'and look at this' }).filter({ has: page.locator('img.mimg') });
    await steer.locator('img.mimg').waitFor();
    await isBlob(steer.locator('img.mimg'));
    const after = calls().slice(before + 1).find((c) => asList(lastUser(c).content).some((b) => b.type === 'tool_result' && b.tool_use_id === 'toolu_note'))!;
    const blocks = asList(lastUser(after).content);
    const at = blocks.findIndex((b) => b.type === 'image');
    expect(at).toBeGreaterThan(blocks.findIndex((b) => b.type === 'tool_result'));
    expect(Buffer.from(blocks[at].source.data, 'base64').equals(RED_PNG())).toBe(true);

    // 4. the reply names a picture and a video of the folder by path (W67): both show
    await idle();
    fs.writeFileSync(path.join(folder, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.alloc(64)]));
    fake.push({ text: `Here it is.\n\n![the look](${path.join(folder, 'green.png')})\n\n![the clip](clip.mp4)` });
    await box.fill('send img');
    await box.press('Enter');
    const shown = page.locator('.md img.mimg');
    await shown.waitFor();
    await isBlob(shown);
    await page.locator('.md video.mimg').waitFor();

    // 5. formulas (W67): drawn in KaTeX's own font, with the places it gives its parts (the page's policy lets them through)
    await idle();
    fake.push({ text: 'Tạm coi hai giao diện như nhau (\\(H_0: p_A=p_B\\)), đối thuyết là khác nhau (\\(p_A\\ne p_B\\)).\n\n**3. Độ lắc của chênh lệch:**\n\n$$SE=\\sqrt{0.09\\times0.91\\times\\left(\\tfrac1{1200}+\\tfrac1{1200}\\right)}=\\sqrt{0.0001365}\\approx0.01168$$\n\n**4. Chênh mấy bước?** \\(z = 0.03/0.01168\\approx2.57\\), a price of $5 to $10.' });
    await box.fill('math');
    await box.press('Enter');
    const big = page.locator('.md .katex-display');
    await big.waitFor();
    expect(await page.locator('.md .katex').count()).toBe(4);
    expect(await page.evaluate(`(async () => { await document.fonts.ready; return [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'KaTeX_Main' && f.status === 'loaded'); })()`)).toBe(true);
    expect(await big.locator('.vlist > span').first().getAttribute('style')).toMatch(/top:/);
    // the open bracket under the root stands beside what it opens: a style of the app's own `.mopen` once pushed it to another line
    expect(await page.evaluate(`(() => { const [a, b] = ['.mopen.delimcenter', '.mclose.delimcenter'].map((s) => document.querySelector('.md .katex-display ' + s).getBoundingClientRect()); return Math.abs(a.top - b.top) < 3 && a.right < b.left; })()`)).toBe(true);
    await page.getByText('a price of $5 to $10.').waitFor();
    if (process.env.MATH_SHOT) { await page.waitForTimeout(500); await page.screenshot({ path: process.env.MATH_SHOT }); }

    // 6. links (W67): clickable in both messages, the person's with its card at once, the AI's after a press. LINK_SHOT reads the real page.
    await idle();
    const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    if (!process.env.LINK_SHOT) await page.route('**/api/link/preview*', (r) => r.fulfill({ json: { title: 'A song', site: 'YouTube' } }));
    fake.push({ text: `Here: ${video}, or [the horse page](https://en.wikipedia.org/wiki/Horse).` });
    await box.fill(`yo check ${video}`);
    await box.press('Enter');
    const said = page.locator('.msg.user', { hasText: 'yo check' });
    expect(await said.locator('.txt a').getAttribute('href')).toBe(video);
    await said.locator('.lcard', { hasText: 'YouTube' }).waitFor();
    const reply = page.locator('.msg.agent', { hasText: 'the horse page' });
    expect(await reply.locator('.md a').count()).toBe(2);
    expect(await reply.locator('.lcard').count()).toBe(0);
    await reply.getByRole('button', { name: 'Show preview of youtube.com' }).click();
    await reply.locator('.lcard').waitFor();
    if (process.env.LINK_SHOT) {
      await reply.getByRole('button', { name: 'Show preview of en.wikipedia.org' }).click();
      await reply.locator('.lcard img').nth(1).waitFor();
      await page.waitForTimeout(800);
      await page.screenshot({ path: process.env.LINK_SHOT });
    }

    expect([...new Set(errors)].slice(0, 5)).toEqual([]);
  }, T);
});
