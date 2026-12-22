// W50 T5: the chat reads at a glance. Test A seeds one recorded plain turn (no engine) and checks the four kinds, the tool rows, the stop head and the row count.
// Test B sends a real message to the fake provider and checks the working line, the composer and Stop. Screenshots go to docs/plan/w50-shots (name prefix: CHAT_LOOK_SHOTS, default after-).
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { browserLoop } from './browser-loop.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome, toBoard } from './browser-start.js';
import { shellToolName } from '../src/loop/tools.js';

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
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    vi.useRealTimers();
    await browser?.close();
    await srv?.close();
    store?.close();
    await close?.();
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
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    const log = page.getByRole('region', { name: 'Run log' });
    await log.locator('.msg.user').waitFor();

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

    // narrow (the viewport was set above): one line per tool row, cut with an ellipsis
    for (let i = 0; i < 6; i++) {
      const sum = tools.nth(i).locator('summary');
      expect.soft((await sum.boundingBox())!.height, `summary ${i}`).toBeLessThanOrEqual(32);
      const cut = await sum.locator('*').evaluateAll((els: any[]) => els.some((e) => e.ownerDocument.defaultView.getComputedStyle(e).textOverflow === 'ellipsis'));
      expect.soft(cut, `ellipsis ${i}`).toBe(true);
    }
    expect(errors).toEqual([]);
  }, T);

  it('send to Stop: one working line, a short composer, a true stop', async () => {
    let folder = '';
    const w = await browserLoop([], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folder } });
    close = w.close;
    // one Bash call, then a text reply that hangs: the working line must not repeat the command (W50 review 5)
    w.fake.push({ toolCalls: [{ id: 'toolu_0', name: shellToolName(process.platform), args: JSON.stringify({ command: 'echo wl-marker-7' }) }] }, { text: 'DONE', hangMs: 4000 });
    folder = w.cwd;
    browser ??= await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 520, height: 800 } })).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await page.goto(w.srv.url);
    await toBoard(page);
    await page.keyboard.press('ControlOrMeta+O');
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    const idleH = (await page.locator('.composer').boundingBox())!.height;
    await box.fill('hello there');
    await box.press('Enter');
    await page.locator('.msg.user', { hasText: 'hello there' }).first().waitFor({ timeout: 300 });
    await shot(page, 'start');

    // every 100 ms until idle: exactly one working line, and it is the last item of the feed
    const bad: string[] = [];
    const t0 = Date.now();
    let stopped = false;
    let shotRunning = false;
    while (Date.now() - t0 < 20_000) {
      const s = await page.evaluate(() => {
        const rein = (globalThis as any).document.querySelector('.sx-rein');
        const lines = (globalThis as any).document.querySelectorAll('.sx-working');
        const last = rein?.lastElementChild;
        return { text: lines[0]?.textContent ?? '', ended: [...(globalThis as any).document.querySelectorAll('.sx-turn')].some((n: any) => n.textContent.includes('stopped')), kstate: [...(globalThis as any).document.querySelectorAll('.sx-turn .sx-kstate')].some((n: any) => n.getBoundingClientRect().width > 0), idle: !!(globalThis as any).document.querySelector('.statusbar [data-status="idle"]'), n: lines.length, last: !!last && (last === lines[0] || last.contains(lines[0] ?? null)) };
      });
      const elapsed = Date.now() - t0;
      if (elapsed > 300 && s.idle) break;
      if (!s.idle) {
        // after Stop is pressed the turn ends and the line goes; the status bar says idle a moment later
        // W50 F1 N7: from Stop to the real end (the head says stopped) the working line stays
        if (stopped) { if (!s.ended && s.n !== 1) bad.push(`${elapsed} ms: after Stop the working line is gone before the turn ended`); await page.waitForTimeout(100); continue; }
        if (s.n !== 1) bad.push(`${elapsed} ms: ${s.n} working lines`);
        else if (!s.last) bad.push(`${elapsed} ms: the working line is not last`);
        if (s.text.includes('wl-marker-7')) bad.push(`${elapsed} ms: the working line repeats the command`);
        if (s.kstate) bad.push(`${elapsed} ms: the turn head shows its running words`);
        if (!shotRunning) {
          shotRunning = true;
          expect.soft(await page.locator('.cnote').count()).toBe(0);
          expect.soft(await box.getAttribute('placeholder')).toBe('Steer the agent: it reads this at its next step');
          const kids = await page.locator('.cfoot > *').evaluateAll((els: any[]) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
          for (const h of kids) expect.soft(h).toBeLessThanOrEqual(32);
          // W53: two chip rows of --ctl-sm (32) and the bigger type make it 156
          expect.soft(idleH, 'idle composer height at 520 px').toBeLessThanOrEqual(156);
          expect.soft((await page.locator('.composer').boundingBox())!.height, 'busy composer height at 520 px').toBeLessThanOrEqual(156);
          console.log('cfoot child heights: ' + kids.join(','));
          console.log(`composer height idle/busy at 520 px: ${Math.round(idleH)}/${Math.round((await page.locator('.composer').boundingBox())!.height)}`);
          await shot(page, 'running');
          await page.emulateMedia({ reducedMotion: 'reduce' });
          expect.soft(await page.locator('.sx-wtext').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).animationName), 'reduced motion').toBe('none');
          await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        if (!stopped && elapsed > 2000) { stopped = true; await page.getByRole('button', { name: 'Stop' }).click(); }
      }
      await page.waitForTimeout(100);
    }
    expect.soft(bad).toEqual([]);
    expect(stopped).toBe(true);
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await page.waitForTimeout(2000);
    const rein = await page.locator('.sx-rein').innerText();
    const head = await page.locator('.sx-turn').first().innerText();
    await shot(page, 'stopped');
    expect.soft(head).toContain('stopped');
    const secs = Number(/stopped · (\d+) s/.exec(head)?.[1] ?? 0);
    expect.soft(secs).toBeGreaterThanOrEqual(2);
    expect.soft(rein).not.toContain('done');
    expect.soft(rein.toLowerCase()).not.toContain('nothing to save');
    expect.soft(rein).not.toContain('<1 s');
    expect.soft(await page.locator('.sx-feed .chip', { hasText: /^Stop$/ }).count(), 'a Stop chip in the feed').toBe(0);
    expect.soft(rein).not.toContain('failed');
  }, T);
});
