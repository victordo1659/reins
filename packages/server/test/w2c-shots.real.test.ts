// W2c D5 shots: the viewer with two cursors, with a hollow cursor, and over the cap. There is no mockup for these.
// REINS_SHOTS=1 saves spike/tmp/w2-shots/w2c/<state>-app.png (run `npm run build -w @reins/app` first).
import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../spike/tmp/w2-shots/w2c');
const skip = process.env.REINS_SHOTS !== '1' || !fs.existsSync(path.join(APP, 'index.html'));
const T = 120_000;
const W = 15_000;

describe.skipIf(skip)('W2c shots', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('saves the three states', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const repo = tmpDir();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, windowsHide: true });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'a\nb\nc\n');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    fs.writeFileSync(path.join(repo, 'shared.txt'), 'a\nB\nc\nd\n');
    fs.writeFileSync(path.join(repo, 'big.txt'), 'x'.repeat(3 * 1024 * 1024));

    store = openStore(':memory:');
    srv = await startServer({ store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, makeEngine: () => { throw new Error('this test starts no engine'); } });
    const api = (url: string, body: unknown) => fetch(new URL(url, srv!.url), { method: 'POST', headers: { Authorization: `Bearer ${srv!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const session = async (title: string) => {
      const id = ((await (await api('/api/sessions', { cwd: repo, engine: 'claude-code' })).json()) as { id: string }).id;
      await api(`/api/sessions/${id}/settings`, { title });
      return id;
    };
    const seed = (id: string, agents: Array<[string, string, string, number, boolean]>) => {
      const add = (type: string, data: unknown) => store!.appendLog(id, { type, data, runId: 'r1' });
      add('run_started', { workflow: 'flow', steps: [{ id: 'plan', kind: 'phase' }], budget: { turns: 40, minutes: 60, usd: 4 } });
      agents.forEach(([agent, name, colour, from, good], i) => {
        add('agent_started', { agent, slug: name.toLowerCase(), name, provider: 'claude-code', modelId: 'test-model', colour, cursor: { shape: 'M3 2L3 19L8 14L12 22L15 21L11 13L18 13Z', label: name } });
        add('agent_edit', { agent, file: 'shared.txt', kind: 'edit', from, to: from, added: 1, removed: 0, call: `c${i}` });
        add('engine', { type: 'tool_call', tool: 'Edit', input: { file_path: 'shared.txt' }, id: `c${i}` });
        if (good) add('engine', { type: 'tool_result', tool: 'Edit', output: 'ok', id: `c${i}` });
      });
      store!.appendLog(id, { type: 'status', data: { status: 'running' } });
    };
    seed(await session('Two hands'), [['ag1', 'Ada', 'tomato', 2, true], ['ag2', 'Bo', 'teal', 4, true]]);
    seed(await session('Waiting'), [['ag3', 'Cy', 'teal', 3, false]]);

    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.setDefaultTimeout(W);
    const changes = page.getByRole('main', { name: 'Changes' });
    const view = async (title: string, file: string) => {
      await (page.url() === 'about:blank' ? page.goto(srv!.url) : page.reload());
      await page.getByRole('button', { name: `Changes of ${title}` }).click();
      await changes.waitFor();
      await changes.getByRole('navigation', { name: 'Changed files' }).locator('.file', { hasText: file }).click();
      await changes.getByRole('region', { name: file }).getByRole('button', { name: 'Show with cursors' }).click();
      const viewer = changes.locator('.cv-viewer');
      await viewer.locator('.cv-row, .hint').first().waitFor();   // the text (or the words) arrived
      return viewer;
    };
    const shot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}-app.png`) });

    const two = await view('Two hands', 'shared.txt');
    await two.locator('.cv-cursor[data-solid="true"]').nth(1).waitFor();
    await shot('15-viewer-two-cursors');
    const hollow = await view('Waiting', 'shared.txt');
    await hollow.locator('.cv-cursor[data-solid="false"]').waitFor();
    await shot('16-hollow');
    const over = await view('Waiting', 'big.txt');
    await over.locator('.hint', { hasText: 'This file is larger than 2 MB' }).waitFor();
    await shot('17-over-cap');

    for (const name of ['15-viewer-two-cursors', '16-hollow', '17-over-cap']) expect(fs.existsSync(path.join(OUT, `${name}-app.png`))).toBe(true);
  }, T);
});
