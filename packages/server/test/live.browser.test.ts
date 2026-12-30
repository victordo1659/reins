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

const T = 120_000;
const W = 15_000;
const many = (n: number, t: LoopTurn): LoopTurn[] => Array.from({ length: n }, () => t);
// The plan phase thinks, then answers; the build phase answers; H is a plan phase that runs a command, which asks the user (a held tool question).
const P: LoopTurn = { on: 'Plan it.', think: 'Thinking about the plan.', text: 'ONE', delayMs: 60 };
const B: LoopTurn = { on: 'Build it.', text: 'ONE', delayMs: 60 };
const H: LoopTurn = { on: 'Plan it.', tools: [{ name: shellToolName(process.platform), input: { command: 'node -e 0' } }], delayMs: 60 };

// One reply that costs $0.06 on Opus ($4 and $20 per million tokens: 10,000 in, 1,000 out).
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

  it('watches a workflow run from Code, Chat and Visual', async () => {
    const folders: string[] = [];   // the chooser answers the chat's own folder, once it is known
    const w = await browserLoop([
      P, B, H, ...many(4, P), ...many(4, B),
      { on: 'ping', text: 'ONE', usage: USAGE },   // the model switch's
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

    await page.locator('.statusbar [data-status="idle"]').waitFor();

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

    // L2. Run from Visual stays here; the run line says a question is open, Go to the question opens Chat on the card. Held tool and gate questions are the Chat cards.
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
    // L4. Follow: moving the camera turns it off, pressing it brings the running block back
    const block = page.locator('.blk[data-id="plan"]');
    const box = async () => ({ b: (await block.boundingBox())!, v: (await page.locator('.sx-view').boundingBox())! });
    const inside = async () => { const { b, v } = await box(); return b.x >= v.x && b.y >= v.y && b.x + b.width <= v.x + v.width && b.y + b.height <= v.y + v.height; };
    const apart = async () => { const { b, v } = await box(); return b.x + b.width < v.x || b.y + b.height < v.y || b.x > v.x + v.width || b.y > v.y + v.height; };
    // a drag on a point of bare surface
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
    await pan(80, 0);
    await expect.poll(() => pin.getAttribute('aria-pressed')).toBe('false');
    for (let i = 0; i < 8 && !(await apart()); i++) await pan(-250, -150);
    expect(await apart()).toBe(true);
    await pin.click();
    expect(await pin.getAttribute('aria-pressed')).toBe('true');
    await expect.poll(inside).toBe(true);
    // Approve on the canvas card answers the question there
    await onCanvas('tool').getByRole('button', { name: 'Allow', exact: true }).click();
    await onCanvas('gate').getByRole('button', { name: 'Approve', exact: true }).click();
    await chip('gate-2', 'waiting').waitFor();
    // a slow send, and Enter twice: one card goes (one steer path, the composer's)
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
    expect(errors).toEqual([]);
  }, T);
});
