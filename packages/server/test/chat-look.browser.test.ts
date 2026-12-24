// W50 T5: the chat reads at a glance. One recorded plain turn (no engine): the four kinds, the tool rows, the stop head and the row count.
// The live half (working line, composer, Stop) is composer-look. Screenshots go to docs/plan/w50-shots (name prefix: CHAT_LOOK_SHOTS, default after-).
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toChat } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const SHOTS = fileURLToPath(new URL('../../../docs/plan/w50-shots/', import.meta.url));
const PREFIX = process.env.CHAT_LOOK_SHOTS ?? 'after';
const shot = async (page: Page, name: string) => { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${PREFIX}-${name}.png`) }); };

describe.skipIf(skip)('chat look (W50)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    vi.useRealTimers();
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('a recorded turn reads at a glance', async () => {
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) });
    expect(r.ok).toBe(true);
    const id = ((await r.json()) as { id: string }).id;

    // appendLog stamps Date.now(), so the clock is set per row: the turn's time is real (8 s from the message to its end row)
    const t0 = Date.now() - 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    const add = (at: number, type: string, data: unknown) => { vi.setSystemTime(t0 + at * 1000); store!.appendLog(id, { type, data }); };
    const eng = (at: number, data: unknown) => add(at, 'engine', data);
    add(0, 'message', { role: 'user', text: 'fix the failing tests' });
    add(2, 'memory', { op: 'recall', items: ['a', 'b', 'c', 'd'], tokens: 60 });   // a loose row between the message and the engine (W50 review B1)
    eng(2.5, { type: 'thinking', text: 'I should read the test first.', tokens: 40 });
    add(3, 'note', { text: 'Taking a restore point of the folder first.', wait: true });
    const calls: Array<[string, Record<string, unknown>, (boolean | 'stopped')?]> = [
      ['Read', { path: 'src/cart.ts' }],
      ['Grep', { pattern: 'discount\\(.*\\)' }],
      ['Bash', { command: 'git log --oneline -5' }],
      ['Edit', { file_path: 'src/cart.ts' }],
      ['PowerShell', { command: 'npm test' }, true],
      ['WebFetch', { url: 'https://example.com' }, 'stopped'],   // cut by Stop (W50 F1 B4)
    ];
    let at = 3.5;
    calls.forEach(([tool, input, bad], i) => {
      const cid = `c${i}`;
      eng(at, { type: 'tool_call', id: cid, tool, input, plain: `${tool} line` });
      if (tool === 'Bash') { add(at + 0.1, 'question', { id: 'q1', kind: 'tool', prompt: 'Wants to run git log', callId: cid }); add(at + 0.1, 'answer', { questionId: 'q1', answer: 'y', by: 'auto' }); }
      if (tool === 'Edit') { add(at + 0.1, 'question', { id: 'q2', kind: 'tool', prompt: 'Wants to edit src/cart.ts', callId: cid }); add(at + 0.4, 'answer', { questionId: 'q2', answer: 'y' }); }
      eng(at + 0.6, { type: 'tool_result', id: cid, tool, output: bad ? '1 failing' : 'ok', ...(bad ? { error: true } : {}), ...(bad === 'stopped' ? { stopped: true } : {}) });
      at += 0.8;
    });
    add(7.2, 'note', { text: 'The hook fmt added a line.' });
    eng(7.5, { type: 'text', text: 'One test fails: the discount is applied twice.' });
    add(7.8, 'card_queued', { card: '', kind: 'stop' });
    add(8, 'turn_ended', { text: 'One test fails: the discount is applied twice.', cost: 0.01, stopped: true });
    add(8, 'status', { status: 'idle' });
    add(9, 'turn_ended', { text: '', by: 'review', unknown: true });
    eng(9.1, { type: 'tool_call', id: 'rv1', tool: 'Read', input: { path: 'x' }, step: 'review' });   // the background review's own rows (W50 F1 B1)
    eng(9.2, { type: 'tool_result', id: 'rv1', tool: 'Read', output: 'ok', step: 'review' });
    eng(9.3, { type: 'text', text: 'Nothing to save.', step: 'review' });
    vi.useRealTimers();

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: { width: 900, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await toChat(page);
    const log = page.getByRole('region', { name: 'Run log' });
    await log.locator('.msg.user').waitFor();
    // W53: the reasoning, the read and the search before the command are one row; your message sits on the right
    const pack = log.locator('.sx-pack');
    expect(await pack.locator(':scope > summary').innerText()).toMatch(/^Worked: 1 read, 1 search/);
    expect(await pack.locator('.row.tool').count()).toBe(0);   // W63: the rows of a closed line are not in the page; the click below draws them
    const [bubble, column] = [(await log.locator('.msg.user').boundingBox())!, (await log.locator('.sx-rein').boundingBox())!];
    expect(bubble.width).toBeLessThanOrEqual(column.width * 0.8 + 1);
    expect(bubble.x + bubble.width).toBeCloseTo(column.x + column.width, 0);
    await pack.locator(':scope > summary').click();

    const text = async () => await log.innerText();
    const rows = async () => await log.evaluate((el: any) => {
      const vis = (n: any) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      return [...el.querySelectorAll('.sx-rein li')].filter(vis).length + [...el.querySelectorAll('.sx-bead')].filter(vis).length;
    });
    const paint = (sel: string) => log.locator(sel).first().evaluate((el: any) => { const s = el.ownerDocument.defaultView.getComputedStyle(el); return `${s.color}|${s.borderLeftColor}|${s.borderLeftWidth}`; });
    const after = await rows();
    console.log(`rows before/after: ${PREFIX === 'before' ? after : '?'}/${PREFIX === 'before' ? '?' : after}`);
    await shot(page, 'feed');
    await page.setViewportSize({ width: 520, height: 800 });
    await page.waitForTimeout(200);
    await shot(page, 'feed-narrow');

    const feed = await text();
    expect.soft(feed).not.toMatch(/Ran \d/);
    expect.soft(feed).not.toContain('Taking a restore point');
    expect.soft(feed).not.toContain('<1 s');
    expect.soft(feed.toLowerCase()).not.toContain('nothing to save');
    expect.soft(await log.locator('.sx-nowbar button').count()).toBe(0);
    expect.soft(await log.locator('.row.tool .sx-asked').count()).toBe(1);
    expect.soft(await log.locator('.row.tool .sx-asked').innerText()).toContain('you allowed it');
    expect.soft((feed.match(/you allowed it/g) ?? []).length).toBe(1);

    // four kinds, plainly different
    expect.soft(await log.locator('.msg.agent').count()).toBe(1);
    expect.soft(await log.locator('.row.think').count()).toBe(1);
    expect.soft(await log.locator('.row.tool').count()).toBe(6);
    expect.soft(await log.locator('.sx-reins').count()).toBe(1);
    const agent = await paint('.msg.agent');
    for (const sel of ['.row.think', '.row.tool', '.sx-reins']) expect.soft(await paint(sel), sel).not.toBe(agent);

    // tool states
    const tools = log.locator('.row.tool');
    expect.soft(await tools.nth(4).getAttribute('data-state')).toBe('failed');
    expect.soft(await tools.nth(4).innerText()).toContain('✗ failed');
    for (let i = 0; i < 4; i++) expect.soft(await tools.nth(i).innerText(), `row ${i}`).toContain('✓');
    expect.soft(await tools.nth(5).getAttribute('data-state')).toBe('stopped');
    expect.soft(await tools.nth(5).innerText()).toContain('stopped ·');
    expect.soft((feed.match(/failed/g) ?? []).length, 'only the real failure says failed').toBe(1);
    expect.soft(await log.locator('.chip', { hasText: /^Stop$/ }).count(), 'a Stop chip in the feed').toBe(0);
    expect.soft(await tools.nth(5).evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).borderLeftColor)).not.toBe(await tools.nth(4).evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).borderLeftColor));
    // icons: each row has one, Read and Bash differ
    const ico = async (i: number) => await tools.nth(i).locator('summary .ico').first().evaluate((el: any) => el.innerHTML);
    for (let i = 0; i < 6; i++) expect.soft((await ico(i)).length, `icon ${i}`).toBeGreaterThan(0);
    expect.soft(await ico(0)).not.toBe(await ico(2));
    // the turn head
    expect.soft(await log.locator('.sx-turn').first().innerText()).toMatch(/stopped · 8 s/);
    // the head's first letters are not pushed out of the box (it once read "ne" for "Done")
    const [state, head] = [log.locator('.sx-kstate').first(), log.locator('.sx-khead').first()];
    expect.soft((await state.boundingBox())!.x).toBeGreaterThanOrEqual((await head.boundingBox())!.x);

    // narrow (the viewport was set above): one line per tool row, cut with an ellipsis
    for (let i = 0; i < 6; i++) {
      const sum = tools.nth(i).locator('summary');
      expect.soft((await sum.boundingBox())!.height, `summary ${i}`).toBeLessThanOrEqual(32);
      const cut = await sum.locator('*').evaluateAll((els: any[]) => els.some((e) => e.ownerDocument.defaultView.getComputedStyle(e).textOverflow === 'ellipsis'));
      expect.soft(cut, `ellipsis ${i}`).toBe(true);
    }
    expect(errors).toEqual([]);
  }, T);
});
