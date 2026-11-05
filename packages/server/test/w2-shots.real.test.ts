// W2 A7: screenshots of the canvas next to the mockup v4, for the orchestrator to look at. Off unless REINS_SHOTS=1.
// Saves spike/tmp/w2-shots/w2a1/<state>-app.png and <state>-mockup.png (1280x800). No engine starts: runs are seeded in the log.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { testEngine } from './test-engine.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = path.join(ROOT, 'spike', 'tmp', 'w2-shots', 'w2a1');
const MOCKUP = pathToFileURL(path.join(ROOT, 'docs', 'plan', 'blocks-remake-mockup-v4.html')).href;
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 180_000;
const W = 15_000;
const VIEW = { width: 1280, height: 800 };

const START_ONLY = `---
reins: 1
name: start-only
task: "an empty playbook"
budget: { turns: 10, minutes: 10 }
always: []
---
`;

// the step ids and kinds of examples/bug-fix.reins.md, in file order (the canvas shows run state only when they match the file)
const BUG_STEPS = [['reproduce', 'phase'], ['gate-1', 'gate'], ['repeat-1', 'repeat'], ['fix', 'phase'], ['run-1', 'run'], ['if-1', 'if'], ['gate-2', 'gate'], ['say-1', 'say']]
  .map(([id, kind]) => ({ id, kind }));

// state, playbook file (under the repo), the mockup's example
const PAIRS: Array<[string, string, string]> = [
  ['01-start-only', '', 'Blank'],
  ['02-bug-fix', 'examples/bug-fix.reins.md', 'Fix a bug'],
  ['03-fork', 'packages/server/test/fixtures/flow.reins.md', 'Research and write'],
  ['04-loop-back', 'examples/upload-retry.reins.md', 'Fix a bug'],
];

const nameOf = (text: string) => /^name:\s*(\S+)/m.exec(text)![1]!;

describe.skipIf(skip)('W2a1 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the app and the mockup for six states', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const folder = tmpDir();
    const wf = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(wf, { recursive: true });
    const names = new Map<string, string>();
    for (const [state, file] of PAIRS) {
      const text = file ? fs.readFileSync(path.join(ROOT, ...file.split('/')), 'utf8') : START_ONLY;
      names.set(state, nameOf(text));
      fs.writeFileSync(path.join(wf, `${nameOf(text)}.reins.md`), text);
    }
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-code' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    const add = (type: string, data: unknown, runId: string) => store!.appendLog(c.id, { type, data, runId });

    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    const open = async (name: string) => {
      const rail = page.getByRole('button', { name: 'Playbooks', exact: true });
      const list = page.locator('.wflist');
      await rail.or(list).first().waitFor();
      if (!(await list.isVisible())) await rail.click();
      await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${name}$`) }) }).click();
      await page.locator('.ebar b', { hasText: `${name}.reins.md` }).waitFor();
      await page.getByRole('tab', { name: 'Visual', exact: true }).click();
      await page.locator('.sx-world .cv-start').waitFor();
      await page.waitForTimeout(900); // the pop-in, then Fit
    };
    const shoot = (state: string) => page.screenshot({ path: path.join(OUT, `${state}-app.png`) });

    for (const [state] of PAIRS) {
      await open(names.get(state)!);
      await shoot(state);
      if (state === '02-bug-fix') {   // a node selected: its model wire is at full strength
        await page.locator('.sx-world .blk[data-id="reproduce"]').click();
        await page.waitForTimeout(300);
        await shoot('02-selected');
        await page.keyboard.press('Escape');
      }
    }

    // 05: the first three steps are over and `fix` is running
    const bug = nameOf(fs.readFileSync(path.join(ROOT, 'examples', 'bug-fix.reins.md'), 'utf8'));
    add('run_started', { workflow: bug, steps: BUG_STEPS }, 'run-a');
    for (const step of ['reproduce', 'gate-1', 'repeat-1']) { add('step_started', { step, parents: [] }, 'run-a'); add('turn_ended', { step, cost: 0.0123, model: 'claude-haiku-5-5' }, 'run-a'); }
    add('step_started', { step: 'fix', parents: [] }, 'run-a');
    await page.reload();
    await open(bug);
    await shoot('05-running');

    // 06: a new run waits at its first gate
    add('run_started', { workflow: bug, steps: BUG_STEPS }, 'run-b');
    add('step_started', { step: 'reproduce', parents: [] }, 'run-b');
    add('turn_ended', { step: 'reproduce', cost: 0.0123, model: 'claude-haiku-5-5' }, 'run-b');
    add('step_started', { step: 'gate-1', parents: [] }, 'run-b');
    add('gate_paused', { step: 'gate-1' }, 'run-b');
    add('question', { id: 'q-gate', kind: 'gate', prompt: 'Keep the reproduction?' }, 'run-b');
    await page.reload();
    await open(bug);
    await shoot('06-gate');

    // 07 and 08: Fit on two playbooks (the routing of the long wires; the open camera is the other shots)
    await page.getByRole('button', { name: 'Fit view' }).click();
    await page.waitForTimeout(400);
    await shoot('07-fit-bug-fix');
    // the same playbook at 100 %, panned to its right end, where the long wires are
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await page.locator('.sx-view').focus();
    for (let i = 0; i < 26; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    await shoot('07-right-end-bug-fix');
    await open(nameOf(fs.readFileSync(path.join(ROOT, 'examples', 'upload-retry.reins.md'), 'utf8')));
    await page.getByRole('button', { name: 'Fit view' }).click();
    await page.waitForTimeout(400);
    await shoot('08-fit-upload-retry');

    // the mockup, same viewport; 05 and 06 are the mockup's own run in the same example
    const mock = await (await browser.newContext({ viewport: VIEW })).newPage();
    for (const [state, , example] of PAIRS) {
      await mock.goto(`${MOCKUP}#${encodeURIComponent(example)}`);
      await mock.reload();
      await mock.waitForTimeout(900);
      await mock.screenshot({ path: path.join(OUT, `${state}-mockup.png`) });
    }
    await mock.goto(`${MOCKUP}#${encodeURIComponent('Fix a bug')}`);
    await mock.reload();
    await mock.waitForTimeout(600);
    await mock.locator('#run').click();
    await mock.waitForTimeout(1800);
    await mock.screenshot({ path: path.join(OUT, '05-running-mockup.png') });
    await mock.waitForTimeout(4000);
    await mock.screenshot({ path: path.join(OUT, '06-gate-mockup.png') });

    expect(errors).toEqual([]);
    for (const s of ['01-start-only', '02-bug-fix', '03-fork', '04-loop-back', '05-running', '06-gate']) {
      for (const k of ['app', 'mockup']) expect(fs.existsSync(path.join(OUT, `${s}-${k}.png`))).toBe(true);
    }
  }, T);
});


// W2a2 (B6): the add menu, the inspector on Start and on a Check, and a refused wire. Saves spike/tmp/w2-shots/w2a2/<state>-app.png and -mockup.png.
// The mockup has no refused wire, so 11-refused-note-mockup.png is the mockup's Check inspector, as a place to stand.
const OUT2 = path.join(ROOT, 'spike', 'tmp', 'w2-shots', 'w2a2');

describe.skipIf(skip)('W2a2 shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the app and the mockup for four states', async () => {
    fs.mkdirSync(OUT2, { recursive: true });
    const folder = tmpDir();
    const wf = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(path.join(wf, 'blocks'), { recursive: true });
    const lf = (...file: string[]) => fs.readFileSync(path.join(ROOT, ...file), 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(path.join(wf, 'start-only.reins.md'), START_ONLY);
    fs.writeFileSync(path.join(wf, 'bug-fix.reins.md'), lf('examples', 'bug-fix.reins.md'));
    fs.writeFileSync(path.join(wf, 'upload-retry.reins.md'), lf('examples', 'upload-retry.reins.md'));
    fs.writeFileSync(path.join(wf, 'blocks', 'review-pass.reins.md'), lf('examples', 'blocks', 'review-pass.reins.md'));
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-code' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    const open = async (name: string) => {
      const rail = page.getByRole('button', { name: 'Playbooks', exact: true });
      const list = page.locator('.wflist');
      await rail.or(list).first().waitFor();
      if (!(await list.isVisible())) await rail.click();
      await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: new RegExp(`^${name}$`) }) }).click();
      await page.locator('.ebar b', { hasText: `${name}.reins.md` }).waitFor();
      await page.getByRole('tab', { name: 'Visual', exact: true }).click();
      await page.locator('.sx-world .cv-start').waitFor();
      await page.waitForTimeout(900);
    };
    const shoot = (state: string) => page.screenshot({ path: path.join(OUT2, `${state}-app.png`) });

    await open('start-only');
    await page.locator('.cv-start .cv-plus[data-port="out"]').click();
    await page.locator('.cv-add').waitFor();
    await page.waitForTimeout(400);
    await shoot('08-add-menu');
    await page.keyboard.press('Escape');

    await open('bug-fix');
    await page.locator('.cv-start').click();
    await page.locator('aside[aria-label="Inspector"]').waitFor();
    await page.waitForTimeout(400);
    await shoot('09-inspector-start');
    await page.getByRole('button', { name: 'Fit view' }).click();   // the open inspector narrows the canvas
    await page.waitForTimeout(500);
    await page.locator('.sx-world .blk[data-id="gate-1"]').click();
    await page.locator('aside[aria-label="Inspector"] h3', { hasText: 'gate-1' }).waitFor();
    await page.waitForTimeout(400);
    await shoot('10-inspector-check');

    // the verify step's fail port already goes to `implement`: a drag to another node is refused in words
    await open('upload-retry');
    await page.getByRole('button', { name: 'Fit view' }).click();
    await page.waitForTimeout(500);
    const verify = (await page.locator('.blk[data-family="verify"]').first().getAttribute('data-id'))!;
    const port = (await page.locator(`.blk[data-id="${verify}"] .cv-port[data-port="fail"]`).boundingBox())!;
    const target = (await page.locator('.blk[data-id="playbook-1"]').boundingBox())!;
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.locator('.note[role="status"]', { hasText: 'already has a wire' }).waitFor();
    await page.waitForTimeout(300);
    await shoot('11-refused-note');

    // the mockup, same viewport
    const mock = await (await browser.newContext({ viewport: VIEW })).newPage();
    const go = async (example: string) => { await mock.goto(`${MOCKUP}#${encodeURIComponent(example)}`); await mock.reload(); await mock.waitForTimeout(900); };
    const mockShot = (state: string) => mock.screenshot({ path: path.join(OUT2, `${state}-mockup.png`) });
    await go('Blank');
    await mock.locator('#world .plus').first().click();
    await mock.locator('#menu').waitFor();
    await mock.waitForTimeout(300);
    await mockShot('08-add-menu');
    await go('Fix a bug');
    await mock.locator('#world .node.start').click();
    await mock.locator('#insp:not([hidden])').waitFor();
    await mock.waitForTimeout(300);
    await mockShot('09-inspector-start');
    await mock.locator('#world .node.check').first().click();
    await mock.waitForTimeout(300);
    await mockShot('10-inspector-check');
    await mockShot('11-refused-note');

    expect(errors).toEqual([]);
    for (const s of ['08-add-menu', '09-inspector-start', '10-inspector-check', '11-refused-note']) {
      for (const k of ['app', 'mockup']) expect(fs.existsSync(path.join(OUT2, `${s}-${k}.png`))).toBe(true);
    }
  }, T);
});


// W2b (C4): the node window, the time chips and the fork's wall time on a fake run. Saves spike/tmp/w2-shots/w2b/<state>-app.png and -mockup.png.
// The mockup has no time chips, so its pair is its own running state, as a place to stand.
const OUT3 = path.join(ROOT, 'spike', 'tmp', 'w2-shots', 'w2b');

const TIMED = `---
reins: 1
name: timed
budget: { turns: 20, minutes: 10, usd: 2.00 }
always: []
---

## phase one
> First.

## fork
id: f
next: a
next: b
next: c

## phase merge
> Put the three together.

## end

${['a', 'b', 'c'].map((k) => `## phase ${k}\nid: ${k}\n> BRANCH-${k}\n\n## end\n`).join('\n')}`;

describe.skipIf(skip)('W2b shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the app and the mockup for three states', async () => {
    fs.mkdirSync(OUT3, { recursive: true });
    const folder = tmpDir();
    const wf = path.join(folder, '.reins', 'workflows');
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(path.join(wf, 'timed.reins.md'), TIMED);
    const eng = testEngine([{ hold: true }, {}, {}, {}, {}]);
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      // the first step is held; each branch takes 4 s at once, so the fork can be shot while they run
      makeEngine: (o) => {
        const e = eng.makeEngine(o);
        return { ...e, open: async (opts) => { const s = await e.open(opts); return { ...s, turn: async (text) => { if (text.includes('BRANCH-')) await new Promise((r) => setTimeout(r, 4000)); return s.turn(text); } }; } };
      },
    });
    const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-code' }) });
    expect(made.ok).toBe(true);
    const c = await made.json() as { id: string };
    browser = await chromium.launch();
    const page: Page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.setDefaultTimeout(W);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shoot = (state: string) => page.screenshot({ path: path.join(OUT3, `${state}-app.png`) });
    const ended = (type: string) => store!.readLog(c.id).some((r) => r.type === type);

    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${c.id}`)}`);
    await page.reload();
    await page.getByRole('button', { name: 'Playbooks', exact: true }).click();
    await page.locator('.wflist button', { has: page.locator('.sx-wfname', { hasText: /^timed$/ }) }).click();
    await page.locator('.ebar b', { hasText: 'timed.reins.md' }).waitFor();
    await page.getByRole('button', { name: /^Run\b/ }).click();
    await page.getByRole('tab', { name: 'Chat' }).click();
    const trust = page.getByRole('region', { name: 'trust question' });
    await trust.waitFor();
    await trust.getByRole('button', { name: 'Trust', exact: true }).click();
    await page.getByRole('tab', { name: 'Playbook', exact: true }).click();
    await page.getByRole('tab', { name: 'Visual', exact: true }).click();
    await page.locator('.cv-start').waitFor();
    await page.getByRole('button', { name: 'Fit view' }).click();

    // 12: the first step is held; its window is open beside the canvas
    await page.locator('.blk[data-id="one"][data-state="active"]').waitFor();
    await page.waitForTimeout(2200);   // the chip reads 0:02
    await page.locator('.blk[data-id="one"]').click();
    await page.locator('.cv-window').waitFor();
    await page.getByRole('button', { name: 'Fit view' }).click();
    await page.waitForTimeout(600);
    await shoot('12-window');

    // 13: the branches run side by side; the first step's chip is its duration
    await page.keyboard.press('Escape');
    eng.release();
    await page.locator('.blk[data-id="a"][data-state="active"]').waitFor();
    await page.waitForTimeout(2200);
    await shoot('13-chips');

    // 14: the run is over; the fork's node (wall time below the work in it) as the app shows it now
    await expect.poll(() => ended('run_finished'), { timeout: W }).toBe(true);
    await page.waitForTimeout(600);
    await shoot('14-fork-wall');

    const mock = await (await browser.newContext({ viewport: VIEW })).newPage();
    await mock.goto(`${MOCKUP}#${encodeURIComponent('Research and write')}`);
    await mock.reload();
    await mock.waitForTimeout(600);
    await mock.locator('#run').click();
    await mock.waitForTimeout(2200);
    for (const s of ['12-window', '13-chips', '14-fork-wall']) await mock.screenshot({ path: path.join(OUT3, `${s}-mockup.png`) });

    expect(errors).toEqual([]);
    for (const s of ['12-window', '13-chips', '14-fork-wall']) {
      for (const k of ['app', 'mockup']) expect(fs.existsSync(path.join(OUT3, `${s}-${k}.png`))).toBe(true);
    }
  }, T);
});