// W33 U1: background work in the app. The chat header chip and its list with Stop, the sidebar `1 bg`, the Agents board row and its Stop,
// and the money of a `bg_ended` (the reducer). Headless Chromium against a real server with a fake model that starts a real short command in the background.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { shellToolName } from '../src/loop/tools.js';
import type { LogRow } from '../src/store.js';
import { skipWelcome, toBoard, toChat } from './browser-start.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const win = process.platform === 'win32';

describe.skipIf(skip)('background indicators in the app (W33 U1)', () => {
  let browser: Browser | undefined;
  afterEach(async () => { await cleanup(); });
  afterAll(async () => { await browser?.close(); }, T);

  /** A chat whose model starts `wait.mjs` (prints `waiting`, then idles) in the background. */
  async function boot(code = `console.log('waiting'); setInterval(() => {}, 1000);`) {
    const script = path.join(tmpDir(), 'wait.mjs');
    fs.writeFileSync(script, code);
    const w = await bootLoop([{ tools: [{ name: shellToolName(process.platform), input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}'`, background: true } }], text: 'started' }]);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1);
    return { w, id };
  }
  /** The built app, served by the page itself: `bootLoop` has no `appDir`, so only `/api` goes to the server. */
  async function open(w: LoopWorld, hash: string): Promise<Page> {
    browser ??= await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const origin = new URL(w.srv.url).origin;
    await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api'), (route) => {
      const p = new URL(route.request().url()).pathname;
      const f = path.join(APP, p === '/' ? 'index.html' : p);
      return route.fulfill({ path: fs.existsSync(f) && fs.statSync(f).isFile() ? f : INDEX });
    });
    await page.goto(w.srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(hash)}`);
    await page.reload();
    return page;
  }

  it('shows the strip above the text box, its log, the sidebar mark, and Stop ends it', async () => {
    const { w, id } = await boot();
    const page = await open(w, `s=${id}`);
    await toChat(page);
    const strip = page.getByRole('region', { name: 'Running in this chat' });
    const chip = strip.locator('.strip-open');
    await chip.waitFor();
    expect(await chip.innerText()).toMatch(/node[\s\S]*\d+\s?s$/i);   // the name and the clock; no "running", the room is for the name
    expect((await strip.boundingBox())!.y).toBeLessThan((await page.locator('.composer').boundingBox())!.y);
    await page.getByRole('navigation', { name: 'Chats' }).getByText('1 bg').waitFor();
    await chip.click();
    const log = page.getByRole('dialog', { name: /^Log of / });
    await log.getByText('waiting', { exact: true }).waitFor();
    await expect.poll(() => chip.getAttribute('title'), { timeout: W }).toContain('\nwaiting');   // the last output line
    await strip.getByRole('button', { name: /^Stop / }).click();
    const mark = strip.locator('[data-mark]');
    await mark.waitFor();   // a finished one stays a moment with its mark
    expect(await mark.getAttribute('data-mark')).toBe('idle');   // stopped by the person: no tick, no cross
    expect(await mark.locator('.strip-state').innerText()).toBe('stopped');
    await mark.waitFor({ state: 'detached' });
    expect(await log.count(), 'an open log stays after its job ended').toBe(1);
    await log.getByRole('button', { name: 'Close log' }).click();
    await strip.waitFor({ state: 'detached' });
    await page.getByRole('navigation', { name: 'Chats' }).getByText('1 bg').waitFor({ state: 'detached' });
    expect((await w.api('GET', `/api/background?session=${id}`)).json.items[0].state).toBe('ended');
    await page.context().close();
  }, T);

  // exit 0 takes the same path with the other mark; the job ends when the page has seen it running, not on a clock
  it('a job that fails by itself shows ✗', async () => {
    const flag = path.join(tmpDir(), 'go');
    const { w, id } = await boot(`import fs from 'node:fs'; setInterval(() => { if (fs.existsSync(${JSON.stringify(flag)})) process.exit(1); }, 50);`);
    const page = await open(w, `s=${id}`);
    await toChat(page);
    const strip = page.getByRole('region', { name: 'Running in this chat' });
    await strip.locator('.strip-open').waitFor();
    fs.writeFileSync(flag, '');
    const done = strip.locator('[data-mark="bad"]');
    await done.waitFor();
    expect(await done.locator('.strip-dot').innerText()).toBe('✗');
    await page.context().close();
  }, T);

  it('puts one row per live item on the Agents board and its Stop ends the item', async () => {
    const { w, id } = await boot();
    const page = await open(w, '');
    await toBoard(page);
    const row = page.locator('.ag', { hasText: 'background ·' });
    await row.waitFor();
    await row.getByText('waiting', { exact: true }).waitFor();   // the last line, polled
    await row.getByRole('button', { name: 'Stop', exact: true }).click();
    await row.waitFor({ state: 'detached' });
    expect((await w.api('GET', `/api/background?session=${id}`)).json.items[0].state).toBe('ended');
    await page.context().close();
  }, T);
});

// Loaded by a variable path: the root tsc project has no app types (@reins/server aliases), the app's own project checks these files.
const app = async (f: string): Promise<any> => import(/* @vite-ignore */ `../../app/src/${f}.js`);
const { agentRows, summary } = await app('agents');
const { initial, loadSessions, reduceAll } = await app('state');

describe('the app state for background work (W33 U1)', () => {
  const row = (seq: number, type: string, data: unknown, ts = Date.now()): LogRow => ({ seq, sessionId: 's1', ts, type, data }) as LogRow;
  const feed = (rows: LogRow[]) => reduceAll(loadSessions(initial(), [{ id: 's1', cwd: '/w', status: 'running' }]), rows, 0);

  it('keeps live items from bg_started to bg_ended, and a row for each on the board', () => {
    const st = feed([row(1, 'bg_started', { bg: 'b1', kind: 'shell', name: 'npm run dev', command: 'npm run dev', cwd: '/w', log: '/l' }), row(2, 'bg_started', { bg: 'b2', kind: 'shell', name: 'tsc -w', cwd: '/w', log: '/l2' })]);
    expect(Object.keys(st.sessions.s1!.bg!)).toEqual(['b1', 'b2']);
    const rows = agentRows(st, [], {}).filter((r: { bg?: string }) => r.bg);
    expect(rows.map((r: Record<string, string>) => [r.bg, r.name, r.state, r.role])).toEqual([['b1', 'background · npm run dev', 'running', 'sub'], ['b2', 'background · tsc -w', 'running', 'sub']]);
    const after = reduceAll(st, [row(3, 'bg_ended', { bg: 'b1', exit: 0, secs: 5 })], 0);
    expect(Object.keys(after.sessions.s1!.bg!)).toEqual(['b2']);
    expect(agentRows(after, [], {}).filter((r: { bg?: string }) => r.bg).map((r: { bg?: string }) => r.bg)).toEqual(['b2']);
  });

  it('adds the cost of a bg_ended to the chat and to spent today, and leaves the open turn alone', () => {
    const st = feed([row(1, 'engine', { type: 'tool_call', tool: 'Bash', input: {} }), row(2, 'bg_started', { bg: 'b1', kind: 'helpers', name: 'review', cwd: '/w', log: '/l' }), row(3, 'bg_ended', { bg: 'b1', secs: 3, cost: 0.25 }), row(4, 'bg_started', { bg: 'b2', kind: 'helpers', name: 'more', cwd: '/w', log: '/l' }), row(5, 'bg_ended', { bg: 'b2', secs: 3, unknown: true })]);
    const s = st.sessions.s1!;
    expect(s.cost).toBeCloseTo(0.25);
    expect(s.costUnknown).toBe(true);
    expect(s.queue).toHaveLength(1);
    expect(summary(st, Date.now()).spentToday).toBeCloseTo(0.25);
  });
});
