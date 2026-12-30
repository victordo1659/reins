// W47 T6: a learned line offers "Make it a rule": a draft with the words, "Save as rule" (prompt only) and, for words with a `command`, "Save and block". Headless Chromium, real server.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { skipWelcome } from './browser-start.js';
import { browserLoop } from './browser-loop.js';
import { cleanup, request } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 180_000;
const W = 15_000;
const WITH = 'Run `npx vitest run` before you finish.';
const PLAIN = 'Use pnpm, not npm.';

describe.skipIf(skip)('a draft rule from a correction (W47 T6)', () => {
  let browser: Browser | undefined;
  let close: (() => Promise<void>) | undefined;
  let w: Awaited<ReturnType<typeof browserLoop>>;
  let id = '';
  const file = () => path.join(w.dir, 'rules.json');
  const saved = () => (JSON.parse(fs.readFileSync(file(), 'utf8')) as { rules: Array<{ words: string; do: string; folder?: string; check?: unknown }> }).rules;
  afterAll(async () => { await browser?.close(); await close?.(); await cleanup(); }, T);

  beforeAll(async () => {
    w = await browserLoop([], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(path.dirname(APP), 'no-catalog') } });
    close = w.close;
    id = (await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } })).json.id as string;
    const note = (what: string, learn: string, rule: string, scope: string) =>
      w.store.appendLog(id, { type: 'note', data: { text: `Learned a rule in ${scope === 'user' ? 'About you' : 'This project'}: "${what}" (Undo: /learned ${learn.slice(2, 6)})`, learn, rule, scope } });
    note(WITH, 'l_aaaaaaaa', WITH, 'project');
    note(PLAIN, 'l_bbbbbbbb', PLAIN, 'user');
    browser = await chromium.launch();
  }, T);

  const open = async () => {
    const page: Page = await (await browser!.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w.srv.url);
    await page.getByRole('navigation', { name: 'Views' }).waitFor();
    await page.evaluate(`location.hash = 's=${id}&v=sessions'`);
    await page.reload();
    return page;
  };

  it('words with a command offer both saves; Save and block keeps the check and the chat folder', async () => {
    const page = await open();
    const line = page.locator('.learnline', { hasText: 'npx vitest run' });
    await line.getByRole('button', { name: 'Make it a rule' }).click();
    expect(await line.getByRole('textbox', { name: 'Rule words' }).inputValue()).toBe(WITH);
    await line.getByText('Check:').waitFor();
    await line.getByRole('button', { name: 'Save as rule' }).waitFor();
    await line.getByRole('button', { name: 'Save and block' }).click();
    await line.getByText('Saved.').waitFor();
    expect(saved()).toMatchObject([{ words: WITH, do: 'block', folder: w.store.getSession(id)!.cwd, check: { command: expect.stringContaining('npx vitest run') } }]);
  }, T);

  it('words without backticks are saved already: one line with Undo, no rule button and no second line', async () => {
    w.store.appendLog(id, { type: 'memory', data: { op: 'file', by: 'learn', changes: [{ target: 'user', op: 'add', text: PLAIN }], learn: 'l_bbbbbbbb' } });
    w.store.appendLog(id, { type: 'memory', data: { op: 'file', by: 'agent', changes: [{ target: 'user', op: 'add', text: 'Saved by the agent.' }] } });
    const page = await open();
    const line = page.locator('.learnline', { hasText: 'pnpm' });
    await line.getByRole('button', { name: 'Undo' }).waitFor();
    expect(await line.getByRole('button', { name: 'Make it a rule' }).count()).toBe(0);
    await page.getByText('Saved to your profile: Saved by the agent.').waitFor();
    expect(await page.getByText(`Saved to your profile: ${PLAIN}`).count()).toBe(0);
  }, T);

  it('a failed save shows the error', async () => {
    fs.writeFileSync(file(), '{ broken');
    const page = await open();
    const line = page.locator('.learnline', { hasText: 'npx vitest run' });
    await line.getByRole('button', { name: 'Make it a rule' }).click();
    await line.getByRole('button', { name: 'Save as rule' }).click();
    await page.getByRole('alert').filter({ hasText: 'rules.json' }).waitFor();
    expect(await line.getByText('Saved.').count()).toBe(0);
  }, T);
});
