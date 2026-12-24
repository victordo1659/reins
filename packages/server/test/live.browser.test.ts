// The live-run e2e: the built app in headless Chromium against a real server, the real loop on the fake Messages server (the shipped Claude
// provider's models and prices). Every assertion waits on a held state (a gate waiting), never on a timed turn.
// A reply is tagged with the phase text it answers (`on`), so a phase gets its reply whatever order the runs happen in; the queue holds a few of each.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { choose, chosen, optionTexts, skipWelcome, toChat, toPlaybook } from './browser-start.js';
import { shellToolName } from '../src/loop/tools.js';
import type { Server } from '../src/server.js';
import type { Store } from '../src/store.js';
import { browserLoop } from './browser-loop.js';
import type { LoopTurn } from './helpers.js';
import { tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;

const T = 300_000;   // the whole e2e takes about 110 s on a Windows laptop; 120 s failed by timing alone
const W = 15_000;
const many = (n: number, t: LoopTurn): LoopTurn[] => Array.from({ length: n }, () => t);
// The plan phase thinks, then answers; the build phase answers; H is a plan phase that runs a command, which asks the user (a held tool question).
const P: LoopTurn = { on: 'Plan it.', think: 'Thinking about the plan.', text: 'ONE', delayMs: 60 };
const B: LoopTurn = { on: 'Build it.', text: 'ONE', delayMs: 60 };
const H: LoopTurn = { on: 'Plan it.', tools: [{ name: shellToolName(process.platform), input: { command: 'node -e 0' } }], delayMs: 60 };
// One reply that costs $0.06 on Opus ($4 and $20 per million tokens: 10,000 in, 1,000 out), $0.0015 on Haiku.
const USAGE = { input_tokens: 10_000, output_tokens: 1_000 };

const LIVE = (cmd: string) => `---
reins: 1
name: live
budget: { turns: 40, minutes: 30, usd: 4.00 }
always: []
---

## phase plan
> Plan it.

## run \`${cmd}\`

## gate
until: you approve

## phase build
> Build it.

## gate
until: you approve
`;

// the line of each step's heading in LIVE, 1-based: the Code view's gutter marks it with the step's state
const LINE = { plan: 8, 'run-1': 11, 'gate-1': 13, build: 16, 'gate-2': 19 } as const;

describe.skipIf(skip)('live run e2e', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  let close: (() => Promise<void>) | undefined;
  afterAll(async () => {
    await browser?.close();
    await close?.();
    await cleanup();
  }, T);

  it('watches a workflow run from every tab', async () => {
    const folderB = tmpDir();
    const folders = [folderB];   // the chooser answers folder A (the chat's own folder, once it is known) and then this one
    const w = await browserLoop([
      P, B, P, B, H, ...many(4, P), ...many(4, B),
      { on: 'You are a background reviewer', text: 'ONE' },   // the review after the synthetic chat's turn; its prompt quotes the chat, so it goes ahead of the ping replies
      { on: 'ping', text: 'ONE' }, { on: 'ping', text: 'ONE', usage: USAGE },     // the synthetic chat's, then the model switch's
      { on: 'Do it.', text: 'ONE' }, { on: 'Do it.', text: 'ONE', usage: USAGE }, // the `other` playbook, then the `models` one (over its $0.01 slice)
      { on: 'Look around.', text: 'RESEARCH', usage: USAGE }, { on: 'Use it.', text: 'ONE' },
    ], { claudeSub: 'key', server: { appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), pickFolder: async () => folders.shift() ?? null } }); // no catalog: a fresh home would show the first-run chooser instead of the app
    close = w.close;
    store = w.store;
    store.putSetting('learn.on', false);   // this test counts the chat's own requests to the fake provider; learning is checked in learn-e2e
    srv = w.srv;
    const folderA = w.cwd;
    folders.unshift(folderA);
    fs.mkdirSync(path.join(folderA, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(folderA, '.reins', 'workflows', 'live.reins.md'), LIVE('node --version'));
    fs.writeFileSync(path.join(folderA, '.reins', 'workflows', 'live2.reins.md'), LIVE('node -v').replace('name: live\n', 'name: live2\n'));
    fs.writeFileSync(path.join(folderA, '.reins', 'workflows', 'decl.reins.md'), LIVE('node -p 1').replace('name: live\n', 'name: decl\n'));
    fs.writeFileSync(path.join(folderA, '.reins', 'workflows', 'models.reins.md'),
      '---\nreins: 1\nname: models\nbudget: { turns: 10, minutes: 30, usd: 4.00 }\nalways: []\n---\n\n## model claude-opus-5-5\nusd: 0.01\n\n## phase one\n> Do it.\n\n## phase two\n> Again.\n');
    fs.writeFileSync(path.join(folderA, '.reins', 'workflows', 'sub.reins.md'),
      '---\nreins: 1\nname: sub\nbudget: { turns: 10, minutes: 30, usd: 4.00 }\nalways: []\n---\n\n## subagent research\nmodel: claude-haiku-5-5\nusd: 0.50\n> Look around.\n\n## phase use\n> Use it.\n');
    fs.mkdirSync(path.join(folderB, '.reins', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(folderB, '.reins', 'workflows', 'other.reins.md'), '---\nreins: 1\nname: other\nbudget: { turns: 40, minutes: 30, usd: 4.00 }\nalways: []\n---\n\n## phase solo\n> Do it.\n\n## gate\nuntil: you approve\n');
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    const rail = page.getByRole('navigation', { name: 'Chats' });
    // The Playbook is one tab with Visual and Code inside it (Text is Code, Blocks is Visual); its list of playbooks is the sidebar's Playbooks view.
    const playbooks = () => page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    const pbView = (name: 'Visual' | 'Code') => ({
      click: async () => { await toPlaybook(page); await page.getByRole('tab', { name, exact: true }).click(); },
      getAttribute: (a: string) => page.getByRole('tab', { name, exact: true }).getAttribute(a),
    });
    // the chat shows while its title bar offers "Playbook"
    const chatView = { click: () => toChat(page), getAttribute: async (_a: string) => String((await page.locator('header.titlebar').getByRole('button', { name: 'Playbook', exact: true }).count()) > 0) };
    const tab = (name: 'Chat' | 'Text' | 'Blocks') => (name === 'Chat' ? chatView : pbView(name === 'Text' ? 'Code' : 'Visual'));
    const card = (kind: string) => page.getByRole('region', { name: `${kind} question` });
    // Run is in the title bar on both tabs ("Run live"); the run line (Chat and Playbook) sends you to the open question
    const runBtn = (name?: string) => page.getByRole('button', name ? { name: `Run ${name}`, exact: true } : { name: /^Run\b/ }); // with a name: wait for the title bar to say that playbook
    const runline = page.locator('.runline');
    const toQuestion = async () => { await runline.getByRole('button', { name: 'Go to the question', exact: true }).click(); };
    const textChip = (id: keyof typeof LINE, state: string) => page.locator('.gutter .ln').nth(LINE[id] - 1).and(page.locator(`[data-state="${state}"]`));
    const openLive = async () => {
      await tab('Text').click();
      await page.locator('.ebar b', { hasText: 'live.reins.md' }).waitFor();
    };

    // L0. Run from the Text tab: Chat comes up, the trust and gate questions, marks on the Text list, a reload, the second gate, the receipt
    await page.goto(srv.url);
    await rail.waitFor();
    await page.keyboard.press('ControlOrMeta+O');
    await rail.getByText(path.basename(folderA)).waitFor();
    await tab('Text').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^live$/ }) }).click();
    await page.locator('.ebar b', { hasText: 'live.reins.md' }).waitFor();
    await runBtn().click();
    await page.locator('header.titlebar').getByRole('button', { name: 'Playbook', exact: true }).waitFor();
    const trust = card('trust');
    await trust.waitFor();
    await trust.getByRole('button', { name: 'Trust', exact: true }).click();
    await card('gate').waitFor();
    // L0+ctx. The first turn's context is in the header
    await page.locator('.statusbar').getByText(/^Chat (at least )?\d+% full$/).waitFor();

    // LC. The run line in Chat: it names the step (the card says it waits; plain text, the feed keeps the one live region); "Go to the question" focuses the card in the log
    await runline.locator('.what b', { hasText: 'gate-1' }).waitFor();
    expect(await page.locator('main.chat [role="status"]').count()).toBe(1);
    await toQuestion();
    await expect.poll(() => page.evaluate('!!(document.activeElement && document.activeElement.closest(".log [data-qid]"))'), { timeout: W }).toBe(true);

    await openLive();
    await textChip('plan', 'done').waitFor();
    await textChip('run-1', 'done').waitFor();
    await textChip('gate-1', 'waiting').waitFor();

    await page.reload();
    await rail.waitFor();
    if ((await tab('Text').getAttribute('aria-selected')) !== 'true') await tab('Text').click();
    await page.locator('.ebar b', { hasText: 'live.reins.md' }).waitFor();
    await textChip('plan', 'done').waitFor();
    await textChip('run-1', 'done').waitFor();
    await textChip('gate-1', 'waiting').waitFor();

    await tab('Chat').click();
    // held at gate-1: its knot holds the open question, so it is forced open and its toggle says why it does nothing
    const gate1 = page.getByRole('region', { name: 'Run log' }).getByRole('button', { name: /^Step wait until \(gate-1\)/ });
    expect(await gate1.getAttribute('aria-disabled')).toBe('true');
    await gate1.click({ force: true });
    expect(await gate1.getAttribute('aria-expanded')).toBe('true');
    await card('gate').waitFor();
    await card('gate').getByRole('button', { name: 'Approve' }).click();
    await tab('Text').click();
    await textChip('gate-2', 'waiting').waitFor();
    await tab('Chat').click();
    await card('gate').getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('region', { name: 'Receipt for live' }).waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();

    // L1. The Reins feed: a region of knots, collapsed when done; names are unique; Blocks ↗ and Show in Chat go both ways
    const log = page.getByRole('region', { name: 'Run log' });
    await log.waitFor();
    const knot = (name: RegExp) => log.getByRole('button', { name });
    const planKnot = knot(/^Step plan · done/);
    // `has` is relative to the li: a locator that starts at `log` would match nothing inside it
    const planLi = log.locator('li.sx-knot', { has: page.getByRole('button', { name: /^Step plan · done/ }) });
    const expanded = (k: Locator) => k.getAttribute('aria-expanded');
    await expect.poll(() => expanded(planKnot), { timeout: W }).toBe('false');
    expect(await planKnot.getAttribute('aria-controls')).toBeNull();
    expect(await planLi.locator('.msg.agent').count()).toBe(0);
    await planKnot.click();
    await expect.poll(() => expanded(planKnot), { timeout: W }).toBe('true');
    const track = await planKnot.getAttribute('aria-controls');
    expect(await page.locator(`ol[id="${track}"]`).count()).toBe(1);
    await planLi.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    await planKnot.click();
    await expect.poll(() => expanded(planKnot), { timeout: W }).toBe('false');
    for (const name of [/^Step wait until \(gate-1\) · done/, /^Step wait until \(gate-2\) · done/, /^Step run command \(run-1\) · done/]) {
      expect(await knot(name).count()).toBe(1);
    }
    // every knot open: no raw JSON in any line
    const strand = log.locator('li.sx-strand');
    for (const t of await strand.locator('.sx-kbtn').all()) if ((await expanded(t)) === 'false') await t.click();
    expect(await strand.locator('.sx-kbtn[aria-expanded="false"]').count()).toBe(0);
    // generic.tsx pretty-prints (`{\n  "step": ...`) into a <pre>, closed or not: the text of every one of them holds no key
    expect(await log.locator('.row.muted pre').filter({ hasText: /"step"\s*:/ }).count()).toBe(0);
    // DOM order, not geometry: a skipped (content-visibility) track changes size as it renders, so two boxes read at different times can disagree
    const lastKnot = await strand.locator('li.sx-knot').last().elementHandle();
    const receipt = await log.getByRole('region', { name: 'Receipt for live' }).elementHandle();
    expect(await page.evaluate(([k, r]) => ((k as { compareDocumentPosition(o: unknown): number }).compareDocumentPosition(r) & 4) !== 0 /* DOCUMENT_POSITION_FOLLOWING */, [lastKnot, receipt])).toBe(true);
    // Blocks ↗: the Blocks tab selects the block and gives it the focus
    await log.getByRole('button', { name: 'Show plan in Playbook' }).click();
    await expect.poll(() => tab('Blocks').getAttribute('aria-selected'), { timeout: W }).toBe('true');
    await page.locator('.blk[data-id="plan"].sx-sel').waitFor(); // aria-current is only for the running node; the reveal selects the node
    await expect.poll(() => page.evaluate('document.activeElement && document.activeElement.dataset.id'), { timeout: W }).toBe('plan');
    // Show in Chat: the block's menu opens that step's knot and focuses its toggle
    await page.getByRole('button', { name: 'Fit view' }).click(); // the nodes lie side by side now: the whole graph into the view
    await page.locator('.blk[data-id="build"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show in Chat' }).click();
    await expect.poll(() => tab('Chat').getAttribute('aria-selected'), { timeout: W }).toBe('true');
    const buildKnot = knot(/^Step build/);
    await buildKnot.waitFor();
    await expect.poll(() => page.evaluate('document.activeElement && document.activeElement.classList.contains("sx-kbtn") && document.activeElement.closest("li").dataset.knot'), { timeout: W })
      .toBe(await buildKnot.locator('xpath=ancestor::li[1]').getAttribute('data-knot'));
    expect(await expanded(buildKnot)).toBe('true');
    await buildKnot.scrollIntoViewIfNeeded();   // the start panel loads a moment after the tab opens and shrinks the feed, which keeps its end in view (the knot sits within 40 px of it)
    const logBox = await log.boundingBox();
    const buildBox = await buildKnot.boundingBox();
    expect(buildBox!.y).toBeGreaterThanOrEqual(logBox!.y);
    expect(buildBox!.y + buildBox!.height).toBeLessThanOrEqual(logBox!.y + logBox!.height);

    // L6. The plan turn thought: one line for the whole burst, a count and never text, and no "working…" bead beside it
    const l0 = log.locator(`li.sx-strand[data-run="${await strand.getAttribute('data-run')}"]`);
    const l0Plan = l0.locator('li.sx-knot', { has: page.getByRole('button', { name: /^Step plan · done/ }) });
    if ((await expanded(l0Plan.getByRole('button', { name: /^Step plan/ }))) === 'false') await l0Plan.getByRole('button', { name: /^Step plan/ }).click();
    await l0Plan.locator('.msg.agent', { hasText: 'ONE' }).waitFor();
    expect(await l0Plan.locator('.row.think').count()).toBe(1);
    expect(await l0Plan.locator('.row.think').textContent()).toContain('Thinking about the plan.'); // the loop sends the reasoning text: it is shown. textContent: a skipped (content-visibility) track has no innerText
    expect(await l0Plan.locator('.sx-working').count()).toBe(0);

    // L1b: correctness on a scrollable replay; the 500-row measurements run manually in spike/verify/live/perf.mjs.
    expect(await log.locator('.sx-nowbar [role="status"]').count()).toBe(1);
    const c = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folderB, engine: w.engine }) }).then(async (r) => { expect(r.ok).toBe(true); return r.json(); }) as { id: string };
    const initialSeq = store!.readLog(c.id).at(-1)?.seq ?? 0;
    const add = (type: string, data: unknown, runId?: string) => store!.appendLog(c.id, { type, data, ...(runId ? { runId } : {}) });
    for (let turn = 0; turn < 6; turn++) {
      add('message', { text: `Synthetic turn ${turn}` });
      for (let j = 0; j < 8; j++) add('engine', { type: 'text', text: `Turn ${turn} line ${j}` });
      add('engine', { type: 'tool_call', tool: 'Read', input: { path: 'sample.txt' } });
      add('engine', { type: 'tool_result', tool: 'Read', output: 'output\n'.repeat(80) });
      add('engine', { type: 'tool_call', tool: 'Edit', input: { path: 'sample.txt' } });
      add('engine', { type: 'refusal', reason: 'read-only' });
      for (let j = 0; j < 7; j++) add('engine', { type: 'text', text: `Turn ${turn} tail ${j}` });
      add('turn_ended', { cost: 0.01 });
    }
    add('message', { text: 'Last synthetic turn' });
    add('engine', { type: 'tool_call', tool: 'Read', input: { path: 'last.txt' } });
    add('engine', { type: 'tool_result', tool: 'Read', output: 'last output\n'.repeat(80) });
    const last = add('engine', { type: 'text', text: 'LAST-130' });
    expect(last.seq - initialSeq).toBe(130);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    await tab('Chat').click();
    await log.locator(`[data-seq="${last.seq}"]`, { hasText: 'LAST-130' }).waitFor();
    const bottom = () => log.evaluate((el: any) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2);
    await expect.poll(bottom).toBe(true);
    expect(await log.evaluate((el: any) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await log.locator('.sx-track').first().evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).contentVisibility)).toBe('auto');
    const lastTool = log.locator('.sx-turn').last().locator('details.tool');
    expect(await lastTool.locator('pre').count()).toBe(0);
    // not click(): Playwright may first scroll the row into view itself, and a scroll up leaves live
    await lastTool.locator('summary').dispatchEvent('click');
    await lastTool.locator('pre.result').waitFor();
    await expect.poll(bottom).toBe(true);
    await log.evaluate((el: any) => { el.scrollTop = 0; });
    await expect.poll(() => log.evaluate((el: any) => el.scrollTop)).toBe(0);
    expect(await page.getByRole('button', { name: 'Jump to live ↓' }).count()).toBe(0);
    await page.getByRole('textbox', { name: 'Message' }).fill('ping');
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    await page.getByRole('button', { name: 'Jump to live ↓' }).waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await log.focus();
    await page.keyboard.press('End');
    await expect.poll(bottom).toBe(true);
    await expect.poll(() => page.getByRole('button', { name: 'Jump to live ↓' }).count()).toBe(0);
    expect(await log.locator('.sx-nowbar [role="status"]').innerText()).toBe('');

    // A held synthetic running knot proves live motion, reduced motion, and silent rows do not multiply working beads.
    add('run_started', { workflow: 'motion', steps: [{ id: 'working', kind: 'phase', title: 'working' }] }, 'motion');
    add('step_started', { step: 'working', parents: [] }, 'motion');
    add('engine', { type: 'tool_call', tool: 'Read', input: { path: 'held.txt' } }, 'motion');
    for (let i = 0; i < 2; i++) add('engine', { type: 'hook', event: 'token' }, 'motion');
    await page.reload();
    const running = log.locator('.sx-knot[data-running="true"]');
    await running.locator('.sx-working').waitFor();
    expect(await running.locator('.sx-working').count()).toBe(1);
    expect(await running.locator('.sx-new').count()).toBe(0);
    expect(await running.locator('.sx-spin').count()).toBe(1);
    expect(await running.locator('.sx-seg').evaluate((el: any) => el.getAnimations({ subtree: true }).map((a: any) => a.animationName))).toContain('sx-flow');
    expect(await log.locator('.sx-working .horse .strip').evaluate((el: any) => el.getAnimations().map((a: any) => a.animationName))).toContain('h-strip');   // W33: the horse on the working line took the place of the knot's wave
    expect(await running.locator('.sx-spin').evaluate((el: any) => el.getAnimations().map((a: any) => a.animationName))).toContain('sx-spin');
    await expect.poll(() => running.evaluate((el: any) => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => running.evaluate((el: any) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // the thinking count is in the visible run line, never in the live region (it changes at every burst)
    add('engine', { type: 'thinking', tokens: 321 }, 'motion');
    await page.reload();
    await page.locator('.runline').getByText('thinking… ~321 tokens').waitFor();
    expect(await log.locator('.sx-nowbar [role="status"]').innerText()).toBe('Now: working · running');

    await rail.locator('.group', { has: page.locator('header', { hasText: path.basename(folderA) }) }).locator('button.item').click();
    await openLive();
    await runBtn().click();
    const firstGate = log.locator('li.sx-knot', { has: page.getByRole('button', { name: /^Step wait until \(gate-1\)/ }) }).last();
    await firstGate.getByRole('region', { name: 'gate question' }).waitFor();
    expect(await log.locator('.sx-nowbar [role="status"]').innerText()).toBe('Waiting for your answer');
    expect(await log.locator('.sx-nowbar').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).position)).toBe('sticky');
    await firstGate.locator('.sx-kbtn').click({ force: true });
    expect(await firstGate.locator('.sx-kbtn').getAttribute('aria-expanded')).toBe('true');
    expect(await firstGate.locator('.sx-seg').evaluate((el: any) => el.getAnimations().length)).toBe(0);
    await page.getByRole('textbox', { name: 'Message' }).fill('hold on');
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    await firstGate.locator('.sx-new', { hasText: 'Steer hold on · queued' }).waitFor();
    const qid = await firstGate.locator('[data-qid]').getAttribute('data-qid');
    await firstGate.getByRole('button', { name: 'Approve' }).click();
    const secondGate = log.locator('li.sx-knot', { has: page.getByRole('button', { name: /^Step wait until \(gate-2\)/ }) }).last();
    await secondGate.locator(`[data-qid]:not([data-qid="${qid}"])`).waitFor();
    await secondGate.getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => log.locator('.sx-nowbar [role="status"]').innerText()).toBe('');
    await firstGate.locator('.sx-kbtn').click();
    expect(await firstGate.locator('.sx-new').count()).toBe(0);
    // L2. Run from Visual stays here; the run line says a question is open, Go to the question opens Chat on the card. Held tool and gate questions are the Chat cards.
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await tab('Blocks').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^live2$/ }) }).click();
    await runBtn('live2').click();
    await expect.poll(() => tab('Blocks').getAttribute('aria-selected')).toBe('true');
    const chip = (id: string, state: string) => page.locator(`.blk[data-id="${id}"] .sstate[aria-label^="${state}"]`).first();
    await runline.getByText('Waiting for you · trust question').waitFor();
    // from Visual, the card has the focus (the Composer's focus on mount does not win)
    await toQuestion();
    await card('trust').waitFor();
    await expect.poll(() => page.evaluate('!!document.activeElement?.closest(".log [data-qid]")'), { timeout: W }).toBe(true);
    await card('trust').getByRole('button', { name: 'Trust', exact: true }).click();
    await card('tool').waitFor();
    await tab('Blocks').click();
    await chip('plan', 'running').waitFor();
    await runline.getByRole('status').getByText('Waiting for you · tool question', { exact: false }).waitFor();
    expect(await runBtn().count()).toBe(0); // hidden while a run is going, not disabled
    // B5. Held on a tool question, the running block is amber and its log holds the card; the effects are on the cue and stop under reduced motion
    const cue = page.locator('.blk[data-id="plan"]');
    const onCanvas = (kind: string) => page.locator('.sx-livelog').getByRole('region', { name: `${kind} question` });
    await onCanvas('tool').waitFor();
    await cue.and(page.locator('[data-state="active"]')).waitFor();
    expect(await cue.locator('.sx-livebadge').innerText()).toBe('Needs you');
    const moving = () => cue.evaluate((el: any) => el.getAnimations({ subtree: true }).length);
    expect(await moving()).toBeGreaterThan(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await moving()).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // a press on the card is the card's: it does not stop Follow; a wheel over it does not zoom; the view never scrolls
    const pin = page.getByRole('button', { name: 'Follow', exact: true });
    if ((await pin.getAttribute('aria-pressed')) !== 'true') await pin.click();
    const zoom = page.locator('.sx-zoom output');
    const percent = await zoom.innerText();
    await onCanvas('tool').getByRole('button').first().dispatchEvent('pointerdown');
    expect(await pin.getAttribute('aria-pressed')).toBe('true');
    const at = (await page.locator('.sx-livelog').boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.wheel(0, -300);
    expect(await zoom.innerText()).toBe(percent);
    expect(await page.locator('.sx-view').evaluate((el: any) => [el.scrollLeft, el.scrollTop])).toEqual([0, 0]);
    await tab('Text').click();
    await page.locator('.gutter .ln[data-state="active"], .gutter .ln[data-state="waiting"]').first().waitFor();
    await tab('Blocks').click();
    // LC2. Still held on the tool question: Stop on the run line is the stop card, and the run's card then asks Resume or Stop; its Stop ends the run.
    // The run starts again; the held command's turn is used up, so it goes straight to its gate.
    await tab('Chat').click();
    await runline.getByRole('button', { name: 'Stop', exact: true }).click();
    const resumeQ = card('resume');
    await resumeQ.waitFor();
    await resumeQ.getByRole('button', { name: 'Stop', exact: true }).click();
    await log.locator('.sx-hwords', { hasText: 'Stopped' }).waitFor();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    expect(await runline.count()).toBe(0);
    await tab('Blocks').click();
    await tab('Blocks').click();
    await runBtn().click();
    // allow every tool question until the gate shows; a card that goes away between the look and the click is not an error
    await runline.getByRole('button', { name: 'Go to the question', exact: true }).waitFor();
    await toQuestion();
    await expect.poll(async () => {
      if (await card('gate').isVisible()) return true;
      const allow = card('tool').getByRole('button', { name: 'Allow', exact: true });
      if (await allow.isVisible()) await allow.click({ timeout: 2000 }).catch(() => undefined);
      return false;
    }, { timeout: 30_000 }).toBe(true);
    await tab('Text').click();
    await runline.getByRole('status').getByText('Waiting for you', { exact: false }).waitFor(); // the Code tab has the run line too
    await tab('Blocks').click();
    await page.reload();
    await runline.getByText('Waiting for you · gate question').waitFor();
    await chip('gate-1', 'waiting').waitFor();
    expect(await page.locator('.blk[data-id="gate-1"][data-state="waiting"]').count()).toBe(1); // the state, on the node itself
    // B5. The effects never reach measure: five samples over 2.5 s of a held run, the wires stay where they are
    const sample = () => page.evaluate("JSON.stringify([...document.querySelectorAll('path.cv-wire')].map((p) => p.getAttribute('d')))") as Promise<string>;
    const first = await sample();
    const badges = new Set<string>();
    for (let i = 0; i < 5; i++) {
      expect(await sample()).toBe(first);
      badges.add(await page.locator('.blk[data-id="gate-1"] .sx-livebadge').innerText());
      await page.waitForTimeout(500);
    }
    expect([...badges]).toEqual(['Needs you']); // a held question is not a clock; the clock itself is liveLog.test.ts
    // LB. One status and one Stop on screen: the gate card has its own Stop, so the run line shows none
    expect(await page.locator('main.chat [role="status"]').count()).toBe(1);
    expect(await runline.getByRole('button', { name: 'Stop', exact: true }).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Stop', exact: true }).count()).toBe(1); // the gate card on the canvas
    expect(await onCanvas('gate').getByRole('button', { name: 'Stop', exact: true }).count()).toBe(1);
    await toQuestion();
    await card('gate').waitFor();
    expect(await page.getByRole('button', { name: 'Stop', exact: true }).count()).toBe(1);
    await card('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    await tab('Blocks').click();
    await chip('gate-2', 'waiting').waitFor();
    // B5. Follow brings the block and its card into view; Approve on the canvas card answers the question there, and the view did not scroll
    const follower = page.getByRole('button', { name: 'Follow', exact: true });
    if ((await follower.getAttribute('aria-pressed')) !== 'true') await follower.click();
    await expect.poll(() => onCanvas('gate').evaluate((el: any) => { const r = el.getBoundingClientRect(), v = el.ownerDocument.querySelector('.sx-view').getBoundingClientRect(); return r.top >= v.top && r.bottom <= v.bottom; })).toBe(true);
    const zoomBar = await page.locator('.sx-zoom').boundingBox();
    await onCanvas('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    expect((await page.locator('.sx-zoom').boundingBox())!.y).toBe(zoomBar!.y); // the Follow button goes with the run, so only the height of the bar's place is compared
    expect(await page.locator('.sx-view').evaluate((el: any) => [el.scrollLeft, el.scrollTop])).toEqual([0, 0]);
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Done ·', { exact: false }).waitFor(); // ended words, in the toolbar
    await tab('Text').click();
    const editor = page.getByRole('textbox', { name: 'Playbook text' });
    await editor.fill(`${await editor.inputValue()} `);
    await tab('Blocks').click();
    expect(await runBtn().count()).toBe(0); // unsaved: Run is hidden, not disabled
    await tab('Text').click();
    await editor.press('ControlOrMeta+S');
    const note = (re: RegExp) => page.locator('.note[role="status"]', { hasText: re });
    await note(/^Saved\.$/).waitFor();

    // L3. Steer from the composer, a save during a run says it applies next time, Stop on the card, Dismiss in the toolbar.
    await tab('Blocks').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^live$/ }) }).click();
    await runBtn('live').click();
    await chip('gate-1', 'waiting').waitFor();
    await tab('Text').click();
    await editor.fill(`${await editor.inputValue()}\n`);
    await editor.press('ControlOrMeta+S');
    await note(/applies to the next run/).waitFor();
    // a slow reply, and Enter twice: one card goes (one steer path, the composer's)
    let posted = 0;
    await page.route('**/api/sessions/*/message', async (r) => { posted++; await new Promise((ok) => setTimeout(ok, 500)); await r.continue(); });
    await tab('Chat').click();
    const message = page.getByRole('textbox', { name: 'Message' });
    await message.fill('use pnpm');
    await message.press('Enter');
    await message.press('Enter');
    await expect.poll(() => message.inputValue()).toBe('');
    expect(posted).toBe(1);
    await page.unroute('**/api/sessions/*/message');
    await log.getByText('Steer use pnpm', { exact: false }).waitFor();
    await message.fill('End with PINEAPPLE.');
    await message.press('Enter');
    // the feed says where each card is: queued until the gate is answered, then delivered
    const bead = (text: string) => log.locator('.sx-new', { hasText: `Steer ${text}` });
    await bead('use pnpm').getByText('queued').waitFor();
    await bead('End with PINEAPPLE.').getByText('queued').waitFor();
    await card('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    await tab('Blocks').click();
    await chip('gate-2', 'waiting').waitFor();
    await tab('Chat').click();
    await bead('use pnpm').getByText('queued').waitFor({ state: 'detached' });
    await bead('End with PINEAPPLE.').getByText('queued').waitFor({ state: 'detached' });
    await card('gate').getByRole('button', { name: 'Stop', exact: true }).click(); // the gate card has its own Stop
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Stopped at `gate-2`', { exact: false }).waitFor();
    await expect.poll(() => page.locator('.blk[data-id="gate-2"][data-ended="stopped"]').count()).toBe(1);
    await page.locator('.ebar').getByRole('button', { name: 'Dismiss', exact: true }).click();
    expect(await page.locator('.blk .sstate').count()).toBe(0);
    expect(await page.locator('.ebar .sx-ended-words').count()).toBe(0);
    await tab('Chat').click();
    await tab('Blocks').click();
    expect(await page.locator('.blk .sstate').count()).toBe(0);
    expect(await page.locator('.ebar .sx-ended-words').count()).toBe(0);
    // a dismissed run offers no Show in Chat: the block ran in it, but the file no longer shows that run
    await page.locator('.blk[data-id="plan"]').click({ button: 'right' });
    await page.getByRole('menu').waitFor();
    expect(await page.getByRole('menuitem', { name: 'Show in Chat' }).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Show in Chat' }).count()).toBe(0);
    await page.keyboard.press('Escape');

    // L4. Follow keeps the running block in view until the user moves the camera; pressing Follow brings it back.
    const view = page.locator('.sx-view');
    const block = (id: string) => page.locator(`.blk[data-id="${id}"]`);
    const inside = async (id: string) => {
      const b = await block(id).boundingBox(), v = await view.boundingBox();
      return !!b && !!v && b.x >= v.x && b.y >= v.y && b.x + b.width <= v.x + v.width && b.y + b.height <= v.y + v.height;
    };
    const apart = async (id: string) => {
      const b = await block(id).boundingBox(), v = await view.boundingBox();
      return !!b && !!v && (b.x + b.width < v.x || b.y + b.height < v.y || b.x > v.x + v.width || b.y > v.y + v.height);
    };
    // a point of bare surface (the view itself is the element there), then a drag from it
    const pan = async (dx: number, dy: number) => {
      const s = await page.evaluate(`(() => {
        const v = document.querySelector('.sx-view'), r = v.getBoundingClientRect();
        for (let y = r.top + 60; y < r.bottom - 8; y += 20) for (let x = r.right - 30; x > r.left + 30; x -= 20) if (document.elementFromPoint(x, y) === v) return { x, y };
        return null;
      })()`) as { x: number; y: number } | null;
      expect(s).not.toBeNull();
      await page.mouse.move(s!.x, s!.y);
      await page.mouse.down();
      await page.mouse.move(Math.max(5, s!.x + dx), Math.max(5, s!.y + dy), { steps: 6 });
      await page.mouse.up();
    };
    // blocks are 430 px wide now: a third step makes one wider than the view, and a block that does not fit cannot be `inside`
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
    for (let i = 0; i < 6 && !(await apart('plan')); i++) await pan(-250, -150);
    expect(await apart('plan')).toBe(true);
    expect(await note(/Stopped following/).count()).toBe(0); // no run is going: moving the camera is not "stopping Follow"
    await runBtn().click();
    const follow = page.getByRole('button', { name: 'Follow', exact: true });
    await follow.waitFor();
    await expect.poll(() => inside('plan')).toBe(true);
    expect(await follow.getAttribute('aria-pressed')).toBe('true');
    // pressing Follow while it is pressed turns it off: the press in the zoom bar is not a camera move that undoes the click
    await follow.click();
    expect(await follow.getAttribute('aria-pressed')).toBe('false');
    await follow.click();
    expect(await follow.getAttribute('aria-pressed')).toBe('true');
    await pan(80, 0);
    await expect.poll(() => follow.getAttribute('aria-pressed')).toBe('false');
    expect(await note(/Stopped following/).count()).toBe(0);   // the Follow button says it, no note
    // a reload starts following again (Follow is a page choice, not a stored one); a press in the view stops it once more
    await page.reload();
    await expect.poll(() => follow.getAttribute('aria-pressed')).toBe('true');
    await pan(80, 0);
    await expect.poll(() => follow.getAttribute('aria-pressed')).toBe('false');
    for (let i = 0; i < 8 && !(await apart('gate-1')); i++) await pan(-250, -250); // the next stop stands outside the view
    expect(await apart('gate-1')).toBe(true);
    // answer on Chat until the gate shows; Follow stays a page choice, so it stays off
    await toQuestion();
    await expect.poll(async () => {
      if (await card('gate').isVisible()) return true;
      const allow = card('tool').getByRole('button', { name: 'Allow', exact: true });
      if (await allow.isVisible()) await allow.click({ timeout: 2000 }).catch(() => undefined);
      return false;
    }, { timeout: 30_000 }).toBe(true);
    await tab('Blocks').click();
    await chip('gate-1', 'waiting').waitFor();
    // Follow off: the running block was not brought along (the log under the running block came and went, so the blocks below it moved: it may stand partly in view). Follow on again brings it.
    expect(await inside('gate-1')).toBe(false);
    await follow.click();
    expect(await follow.getAttribute('aria-pressed')).toBe('true');
    await expect.poll(() => inside('gate-1')).toBe(true);
    await toQuestion();
    await card('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    await tab('Blocks').click();
    await chip('gate-2', 'waiting').waitFor();
    await toQuestion();
    await card('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Done ·', { exact: false }).waitFor();

    // L5. Two sessions at once: B waits on a gate while A sits finished. Neither shows the other's run; the page title counts the waiting one.
    const sid = () => page.evaluate(`new URLSearchParams(location.hash.slice(1)).get('s')`) as Promise<string>;
    const goA = async () => { await rail.locator('.group', { has: page.locator('header', { hasText: path.basename(folderA) }) }).locator('button.item').click(); };
    const idA = await sid();
    await page.keyboard.press('ControlOrMeta+O');
    await expect.poll(sid).not.toBe(idA);
    const idB = await sid();
    await tab('Blocks').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^other$/ }) }).click();
    await runBtn('other').click();
    await toQuestion();
    await card('trust').getByRole('button', { name: 'Trust', exact: true }).click();
    await card('gate').waitFor();
    await tab('Blocks').click();
    await chip('gate-1', 'waiting').waitFor();
    await expect.poll(() => page.title()).toBe('(1) waiting · Reins');
    // A, finished: its own run, none of B's
    await goA();
    expect(await sid()).toBe(idA);
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Done ·', { exact: false }).waitFor();
    await chip('plan', 'done').waitFor();
    expect(await runline.count()).toBe(0); // B's question is B's: A shows no run line
    expect(await card('gate').count()).toBe(0);
    expect(await page.locator('.blk[data-id="solo"]').count()).toBe(0);
    expect(await page.title()).toBe('(1) waiting · Reins'); // B's, seen from A
    await tab('Chat').click();
    await log.waitFor();
    expect(await knot(/solo/).count()).toBe(0);
    expect(await log.getByRole('button', { name: 'Approve' }).count()).toBe(0);
    expect(await log.locator('.sx-nowbar [role="status"]').innerText()).toBe('');
    // B, waiting: its own run, none of A's
    await rail.locator('button.item', { hasText: 'Needs you' }).click();
    expect(await sid()).toBe(idB);
    await tab('Chat').click();
    await knot(/^Step solo · done/).waitFor();
    expect(await knot(/^Step plan/).count()).toBe(0);
    await expect.poll(() => log.locator('.sx-nowbar [role="status"]').innerText()).toBe('Waiting for your answer');
    expect(await log.getByRole('button', { name: 'Approve' }).count()).toBe(1);
    // live regions: the feed's Now line is the only one in the log, no row announces itself, and a knot's name holds its visible text
    await knot(/^Step solo · done/).click(); // open, so its rows are mounted and the check below can fail
    await log.locator('.msg.agent').first().waitFor();
    expect(await log.locator('[aria-live], [role="alert"], [role="log"]').count()).toBe(0);
    expect(await log.locator('[role="status"]').count()).toBe(1);
    const kbtns = await log.locator('.sx-kbtn').all();
    expect(kbtns.length).toBe(2);
    for (const k of kbtns) {
      const name = ((await k.getAttribute('aria-label')) ?? '').toLowerCase();
      for (const word of (await k.innerText()).toLowerCase().split(/[\s·]+/).filter((x) => /^[a-z]{3,}$/.test(x))) expect(name, `knot name "${name}" lacks "${word}"`).toContain(word);
    }
    await tab('Blocks').click();
    await runline.getByText('Waiting for you', { exact: false }).waitFor();
    expect(await runline.getByRole('status').innerText()).not.toContain('Done');
    await chip('solo', 'done').waitFor();
    expect(await page.locator('.blk[data-id="plan"]').count()).toBe(0);
    expect(await page.locator('.runline [aria-live], .runline [role="alert"], .ebar [aria-live], .ebar [role="alert"]').count()).toBe(0);
    expect(await page.locator('.runline [role="status"], .ebar [role="status"]').count()).toBe(1); // one live region on the surface
    // reload with B waiting: the title comes back from the replay
    await page.reload();
    await expect.poll(() => page.title()).toBe('(1) waiting · Reins');
    expect(await sid()).toBe(idB);
    if ((await tab('Blocks').getAttribute('aria-selected')) !== 'true') await tab('Blocks').click();
    await runline.getByText('Waiting for you · gate question').waitFor();
    await page.locator('.blk[data-id="solo"]').click();
    await expect.poll(() => page.locator('.blk[data-id="solo"].sx-sel').count()).toBe(1);
    // Stop in B: B's title and words change, A's do not (the gate card has its own Stop)
    await toQuestion();
    await card('gate').getByRole('button', { name: 'Stop', exact: true }).click();
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Stopped at `gate-1`', { exact: false }).waitFor();
    await expect.poll(() => page.title()).toBe('Reins');
    await goA();
    expect(await sid()).toBe(idA);
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('Done ·', { exact: false }).waitFor();
    expect(await page.locator('.ebar [role="status"]').innerText()).not.toContain('Stopped');

    // L7. A refused start says so in the toolbar (it outlives the trip to Chat to answer), and Dismiss takes the words away with the run.
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^decl$/ }) }).click();
    await runBtn('decl').click();
    await toQuestion();
    await card('trust').getByRole('button', { name: "Don't trust", exact: true }).click();
    await tab('Blocks').click();
    await page.locator('.ebar [role="status"]').getByText('The run did not start: The playbook is not trusted, so it did not run.', { exact: false }).waitFor();
    await page.locator('.ebar').getByRole('button', { name: 'Dismiss', exact: true }).click();
    expect(await page.locator('.ebar .sx-ended-words').count()).toBe(0);

    // LA. Switch the model while idle: the note, a reload keeps it, the next process resumes on it, its cost is its own share.
    // The estimate depends on list prices; this step tests the switch, not the limit.
    store!.putSetting('switchApprovalUsd', 100);
    await tab('Chat').click(); // the pickers are in the composer
    const model = page.getByRole('combobox', { name: 'Model', exact: true });
    expect(await chosen(model)).toBe('claude-sub:claude-sonnet-5-5');
    expect(await model.getAttribute('title')).toContain('per million tokens');
    expect(await optionTexts(model)).toEqual(['Opus 5.5 . $4.00 / M input', 'Sonnet 5.5 . $2.00 / M input', 'Haiku 5.5 . $0.10 / M input . lowest price', 'Fable 5.1 . $10.00 / M input . highest price', 'Fake Model 1', 'Fake Model 2', 'Other model...']); // the fake server's live list follows the catalog
    await choose(model, 'claude-sub:claude-opus-5-5');
    await tab('Chat').click();
    await page.getByText('Model set to Opus 5.5 from the next reply.', { exact: false }).waitFor();
    await page.reload();
    await rail.waitFor();
    await expect.poll(() => chosen(model)).toBe('claude-sub:claude-opus-5-5');
    const costOf = async () => Number((await page.getByLabel('Chat cost').innerText()).replace(/^<?\$/, ''));
    // after the reload the app replays the chat's rows, and the cost climbs while it does: read c0 once it holds still
    let c0 = -1;
    await expect.poll(async () => { const was = c0; c0 = await costOf(); await page.waitForTimeout(300); return c0 > 0 && c0 === was && (await costOf()) === c0; }, { timeout: W }).toBe(true);
    if ((await tab('Chat').getAttribute('aria-selected')) !== 'true') await tab('Chat').click();
    await page.getByRole('textbox', { name: 'Message' }).fill('ping');
    await page.keyboard.press('Enter');
    await expect.poll(costOf, { timeout: W }).toBeGreaterThan(c0);
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    expect((await costOf()) - c0).toBeCloseTo(0.06, 2);  // the reply's usage at the Opus price (the status bar shows 3 decimals since W41)
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).at(-1)!.body.model).toBe('claude-opus-5-5');   // the next reply is on the switched model

    // LS. A switch over a limit asks with a card: the title and the select wait, Keep leaves the model, Switch applies it.
    store!.putSetting('switchApprovalTokens', 1000);
    await choose(model, 'claude-sub:claude-sonnet-5-5');
    const sq = page.getByRole('region', { name: 'switch question', exact: true });
    await sq.locator('.qprompt').waitFor();
    expect(await sq.locator('.qprompt').innerText()).toContain('Switch to Sonnet 5.5?');
    expect(await sq.locator('.qdetail').innerText()).toMatch(
      /^The whole conversation, [\d,]+ tokens, goes to Sonnet 5\.5 as input\. Estimate: about \$[\d.]+ \(an estimate from the provider's price table\)\.\nAsked because the context is at or over the 1,000-token switch limit\.$/);
    await expect.poll(() => page.title()).toBe('(1) waiting · Reins');
    expect(await model.isDisabled()).toBe(true);
    expect(await model.getAttribute('title')).toBe('Answer the switch question first.');
    await sq.getByRole('button', { name: 'Keep the current model', exact: true }).click();
    await expect.poll(() => sq.count()).toBe(0);
    expect(await chosen(model)).toBe('claude-sub:claude-opus-5-5');
    await expect.poll(() => page.title()).toBe('Reins');
    await choose(model, 'claude-sub:claude-sonnet-5-5');
    await sq.getByRole('button', { name: 'Switch', exact: true }).click();
    await page.getByText('Model set to Sonnet 5.5 from the next reply.', { exact: false }).waitFor();
    await expect.poll(() => chosen(model)).toBe('claude-sub:claude-sonnet-5-5');
    store!.putSetting('switchApprovalTokens', 200_000);

    // LP. Compress: on a chat this short the loop keeps it all (loop-compact.test.ts covers a real compression); the feed says so and nothing is sent.
    const bar = page.locator('.statusbar');
    const sentBefore = w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).length;
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Compress context' }).click();
    await page.getByText('Nothing to compress yet: the conversation is short.', { exact: false }).waitFor();
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).length).toBe(sentBefore);
    await bar.locator('[data-status="idle"]').waitFor();

    // LM. A workflow's model block: the switch card inside the run says which block asked; Switch resumes the same session on that model;
    // the 0.01 slice is used up by the first reply (the queue's `Do it.` reply with the Opus usage costs $0.06), so the usd card asks; Stop ends with the per-model receipt.
    store!.putSetting('switchApprovalTokens', 1000);
    await page.locator('.statusbar [data-status="idle"]').waitFor();
    await tab('Blocks').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^models$/ }) }).click();
    await runBtn('models').click();
    await toQuestion();
    await card('trust').getByRole('button', { name: 'Trust', exact: true }).click();
    const modelQ = card('switch');
    await modelQ.waitFor();
    expect(await modelQ.locator('.qdetail').innerText()).toMatch(/Asked by the playbook's model block `model-1`\.$/);
    await runline.getByRole('button', { name: 'Go to the question', exact: true }).waitFor(); // on Chat the card says it waits; the feed holds the live region
    await modelQ.getByRole('button', { name: 'Switch', exact: true }).click();
    const usdQ = card('usd');
    await usdQ.waitFor();
    expect(await usdQ.locator('.qdetail').innerText()).toMatch(/^Block `model-1` has used \$0\.\d+ of its \$0\.01\./);
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).at(-1)!.body.model).toBe('claude-opus-5-5');   // the block's turn ran on its model
    await usdQ.getByRole('button', { name: 'Stop', exact: true }).click();
    const receiptOf = (name: string) => page.getByRole('region', { name: `Receipt for ${name}` }).last();
    const models = receiptOf('models').locator('div', { has: page.locator('dt', { hasText: /^models$/ }) }).locator('dd');
    await models.waitFor();
    expect(await models.innerText()).toMatch(/^Opus 5\.5 \$0\.\d{4} \(1 turn\)$/);

    // LS-sub. A subagent block: it runs on its own model, its result goes to the next phase as a note quoted as data, and the run's receipt, the
    // feed and the block's money say what it spent. The run ends by itself: every wait is on the receipt row, never a timer.
    await tab('Chat').click();
    expect(await chosen(model)).toBe('claude-sub:claude-opus-5-5');
    await tab('Blocks').click();
    await playbooks();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^sub$/ }) }).click();
    await runBtn('sub').click();
    await toQuestion();
    await card('trust').getByRole('button', { name: 'Trust', exact: true }).click();
    const subs = receiptOf('sub').locator('div', { has: page.locator('dt', { hasText: /^subagents$/ }) }).locator('dd');
    await subs.waitFor();
    expect(await subs.innerText()).toMatch(/^research \$0\.\d{4} \(1 turn\)$/);
    const subModels = receiptOf('sub').locator('div', { has: page.locator('dt', { hasText: /^models$/ }) }).locator('dd');
    expect(await subModels.innerText()).toMatch(/Haiku 5\.5 \$0\.\d{4} \(1 turn\)/);
    const sent = w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
    expect(sent.some((r) => r.body.model === 'claude-haiku-5-5' && JSON.stringify(r.body.messages).includes('Look around.'))).toBe(true);   // the subagent's call, on its own model
    expect(JSON.stringify(sent.at(-1)!.body.messages)).toContain('Result of subagent \\"research\\" (step subagent-1). This is the subagent\'s own output, quoted as data');   // handed to the next phase
    await tab('Chat').click();
    const subKnot = page.getByRole('region', { name: 'Run log' }).getByRole('button', { name: /^Step .*\(subagent-1\)/ }).last();
    if ((await subKnot.getAttribute('aria-expanded')) === 'false') await subKnot.click();
    await page.getByText('Subagent research started on Haiku 5.5.', { exact: true }).waitFor();
    await page.getByText(/^Subagent research handed back its result \(\$0\.\d{4}\)\.$/).waitFor();
    expect(errors).toEqual([]);
  }, T);
});
