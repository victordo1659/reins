/* global document, Event, HTMLTextAreaElement, performance, requestAnimationFrame */
// Feed performance probe: a real server with N scripted turns (markdown reply + tool calls each), the built app in headless Chromium,
// and the numbers that grow with chat length: DOM nodes, JS heap, mount time, typing lag, scroll cost, resize cost.
// Run after `npm run build`:  node scripts/feed-perf.mjs 50 200 800   (turn counts; prints one JSON line per count)
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const load = (p) => import(pathToFileURL(path.join(root, p)).href);
const { startServer } = await load('packages/server/dist/server.js');
const { openStore } = await load('packages/server/dist/store.js');
const { testEngine } = await load('packages/server/test/test-engine.ts');

const MD = (i) => `## Step ${i}\n\nI checked the **module ${i}** and found three things:\n\n- the loader reads \`config-${i}.json\` twice\n- the cache key ignores the *locale*\n- one test is skipped\n\n\`\`\`ts\nexport function load${i}(path: string) {\n  const text = fs.readFileSync(path, 'utf8');\n  return JSON.parse(text);\n}\n\`\`\`\n\n| file | lines |\n|---|---|\n| a.ts | ${i} |\n| b.ts | ${i * 2} |\n\nNext I will fix the first one and run the tests again.`;
const OUT = Array.from({ length: 30 }, (_, k) => `line ${k}: some tool output that is long enough to wrap in a narrow column, ${k}`).join('\n');

const counts = process.argv.slice(2).map(Number).filter(Boolean);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedperf-'));
for (const n of counts.length ? counts : [50, 200]) {
  const script = Array.from({ length: n }, (_, i) => ({
    text: MD(i),
    tools: [
      { tool: 'Read', input: { file_path: `src/m${i}.ts` }, result: OUT },
      { tool: 'Bash', input: { command: `npm test -- m${i}` }, result: OUT },
      { tool: 'Edit', input: { file_path: `src/m${i}.ts`, old_string: 'a', new_string: 'b' }, result: 'ok' },
    ],
  }));
  const te = testEngine(script);
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir: fs.mkdtempSync(path.join(dir, 's-')), appDir: path.join(root, 'packages/app/dist/'),
    catalogDir: path.join(dir, 'no-catalog'), makeEngine: te.makeEngine,
    probe: async () => ({ installed: true, loggedIn: true, capabilities: {}, problems: [] }),
  });
  const auth = { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => (await fetch(new URL(url, srv.url), { method, headers: auth, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json();
  const made = await call('POST', '/api/sessions', { cwd: fs.mkdtempSync(path.join(dir, 'w-')), engine: 'claude-sub' });
  const id = made.id;
  for (let i = 0; i < n; i++) {
    await call('POST', `/api/sessions/${id}/message`, { text: `go ${i}` });
    for (let t = 0; t < 400 && store.readLog(id).filter((r) => r.type === 'turn_ended').length < i + 1; t++) await new Promise((r) => setTimeout(r, 25));
  }
  const rows = store.readLog(id).length;

  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.route('**/api/mods', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), firstRun: false } });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const t0 = Date.now();
  await page.goto(srv.url);
  await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
  await page.reload();
  await page.locator('.sx-feed').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.sx-bead').length > 0 || document.querySelector('.sx-turn'));
  const mountMs = Date.now() - t0;
  await page.waitForTimeout(1500);
  const m1 = await metrics();
  const nodes = await page.evaluate(() => document.getElementsByTagName('*').length);

  const measure = async () => {
    // typing lag: 20 keys into the composer, each followed by a frame
    const box = page.locator('textarea').first();
    await box.click();
    const typeMs = await page.evaluate(async () => {
      const el = document.querySelector('textarea'); const t = performance.now();
      for (let i = 0; i < 20; i++) {
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        set.call(el, el.value + 'x'); el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      return (performance.now() - t) / 20;
    });
    // scroll: walk the whole feed top to bottom in 40 steps, a frame each
    const scrollMs = await page.evaluate(async () => {
      const el = document.querySelector('.sx-feed'); const t = performance.now(); const h = el.scrollHeight;
      for (let i = 0; i <= 40; i++) { el.scrollTop = (h * i) / 40; await new Promise((r) => requestAnimationFrame(r)); }
      return (performance.now() - t) / 41;
    });
    // resize: five width changes, each followed by a frame
    const t1 = Date.now();
    for (const w of [1200, 1000, 1300, 900, 1440]) { await page.setViewportSize({ width: w, height: 900 }); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }
    const resizeMs = (Date.now() - t1) / 5;

    return { typeMsPerKey: +typeMs.toFixed(1), scrollMsPerFrame: +scrollMs.toFixed(1), resizeMsPerStep: +resizeMs.toFixed(0) };
  };
  const collapsed = await measure();
  console.log(JSON.stringify({ state: 'collapsed', turns: n, rows, nodes, mountMs, heapMB: +(m1.JSHeapUsedSize / 1048576).toFixed(1), ...collapsed }));
  // worst case: every knot toggle pressed open and every <details> (tool runs, outputs) open
  const t2 = Date.now();
  for (let k = 0; k < 6; k++) await page.evaluate(() => { document.querySelectorAll('.sx-kbtn[aria-expanded="false"], .sx-worked button[aria-expanded="false"]').forEach((b) => b.click()); document.querySelectorAll('details:not([open])').forEach((d) => { d.open = true; }); });
  await page.waitForTimeout(1500);
  const expandMs = Date.now() - t2;
  const m3 = await metrics();
  const nodes2 = await page.evaluate(() => document.getElementsByTagName('*').length);
  const expanded = await measure();
  console.log(JSON.stringify({ state: 'expanded', turns: n, nodes: nodes2, expandMs, heapMB: +(m3.JSHeapUsedSize / 1048576).toFixed(1), ...expanded }));
  await browser.close();
  await srv.close();
  store.close();
}
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
