// W33 V2: the working line says `<phrase> · <specific> · <elapsed>`. The phrase comes from the active `vibe` pack and turns every 4 s (not under reduced motion);
// the plain words stay in one stable status line. Headless Chromium against a real server; the session is seeded in the log (no engine starts).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { Registry } from '@reins/core';
import { startServer, type Server } from '../src/server.js';
import { servedKinds } from '../src/mods/kinds-view.js';
import { openStore, type Store } from '../src/store.js';
import { PROBE, tmpDir, cleanup } from './http-helpers.js';
import { skipWelcome } from './browser-start.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const T = 120_000;
const W = 15_000;
const STEPS = [{ id: 'work', kind: 'phase', title: 'work' }];
const BUNDLED = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/vibe-default/mod.json', import.meta.url)), 'utf8')) as { phrases: Record<string, string[]> };

describe('the served phrase pack (W33 V2)', () => {
  const mod = (id: string, source: 'bundled' | 'user', phrases: unknown) => ({ id, kind: 'skills', source, enabled: true, manifest: { phrases } }) as never;
  const serve = (mods: unknown[], pack = '') => {
    const registry = new Registry();
    for (const m of mods as Array<{ id: string }>) registry.register('skills', m.id, m);
    return servedKinds({ registry, mods: mods as never } as never, pack);
  };
  const good = { running: ['Cranking'] };

  it('serves the bundled pack alone; an enabled user pack wins; vibe.pack names one', () => {
    const bundled = mod('vibe-default', 'bundled', BUNDLED.phrases);
    expect(serve([bundled]).vibe?.id).toBe('vibe-default');
    expect(serve([bundled, mod('mine', 'user', good)]).vibe).toMatchObject({ id: 'mine', phrases: good });
    expect(serve([bundled, mod('mine', 'user', good), mod('other', 'user', good)], 'other').vibe?.id).toBe('other');
  });
  it('leaves out a pack with a hidden character, says so, and serves the next', () => {
    const out = serve([mod('vibe-default', 'bundled', BUNDLED.phrases), mod('bad', 'user', { running: ['Cran​king'] })]);
    expect(out.vibe?.id).toBe('vibe-default');
    expect(out.problems.join(' ')).toContain('vibe bad');
    expect(JSON.stringify(out)).not.toContain('​');
  });
  it('the bundled pack has the 12 states, 6 to 10 plain phrases each', () => {
    expect(Object.keys(BUNDLED.phrases).sort()).toEqual(['background', 'browsing', 'computer', 'editing', 'fetching', 'helpers', 'reading', 'running', 'scheduled', 'searching', 'thinking', 'waiting']);
    for (const list of Object.values(BUNDLED.phrases)) {
      expect(list.length).toBeGreaterThanOrEqual(6);
      expect(list.length).toBeLessThanOrEqual(10);
      for (const w of list) expect(w).toMatch(/^[ -~]+$/);
    }
  });
});

describe.skipIf(skip)('the working line (W33 V2)', () => {
  let browser: Browser | undefined;
  const servers: Server[] = [];
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    for (const s of servers) await s.close();
    store?.close();
    await cleanup();
  }, T);

  /** A server whose home holds `packs` (user vibe mods), and one chat running `npm test`. */
  async function boot(packs: Record<string, unknown> = {}) {
    store = openStore(':memory:');
    const dir = tmpDir();
    for (const [id, phrases] of Object.entries(packs)) {
      fs.mkdirSync(path.join(dir, 'mods', id), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', id, 'mod.json'), JSON.stringify({ reins: 1, id, kind: 'vibe', version: '1.0.0', label: id, order: 1, phrases }));
    }
    const srv = await startServer({
      store, dir, appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'),
      probe: async () => PROBE,
      makeEngine: () => { throw new Error('this test starts no run'); },
    });
    servers.push(srv);
    const r = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: tmpDir(), engine: 'claude-sub' }) });
    const id = (await r.json() as { id: string }).id;
    store.appendLog(id, { type: 'run_started', data: { workflow: 'w', steps: STEPS, budget: { turns: 40, minutes: 60, usd: 4 } }, runId: 'r1' });
    store.appendLog(id, { type: 'step_started', data: { step: 'work', parents: [] }, runId: 'r1' });
    store.appendLog(id, { type: 'engine', data: { type: 'tool_call', tool: 'Bash', id: 'c1', input: { command: 'npm test' } }, runId: 'r1' });
    return { srv, id };
  }
  async function open(srv: Server, id: string, setup?: (p: Page) => Promise<void>) {
    browser ??= await chromium.launch();
    const page = await (await browser.newContext()).newPage();
    await skipWelcome(page);
    page.setDefaultTimeout(W);
    await setup?.(page);
    await page.goto(srv.url);
    await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
    await page.reload();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    const line = page.getByRole('region', { name: 'Run log' }).locator('.sx-working');
    await line.waitFor();
    return { page, line, shown: line.locator('span[aria-hidden=true]'), status: line.getByRole('status') };
  }

  it('shows phrase, command and elapsed; the phrase turns after 4 s; the status line does not', async () => {
    const { srv, id } = await boot();
    const { page, shown, status } = await open(srv, id, (p) => p.clock.install());
    await shown.filter({ hasText: 'npm test' }).waitFor();
    const parts = (await shown.innerText()).split(' · ');
    expect(parts[1]).toBe('npm test');
    expect(BUNDLED.phrases.running).toContain(parts[0]);
    expect(parts[2]).toMatch(/^(<1 s|\d+ s|\d+m \d+s)$/);
    const first = parts[0];
    const words = await status.textContent();
    await page.clock.runFor(4100);
    await expect.poll(async () => (await shown.innerText()).split(' · ')[0]).not.toBe(first);
    expect(BUNDLED.phrases.running).toContain((await shown.innerText()).split(' · ')[0]);
    expect(await status.textContent()).toBe(words);
    expect(await shown.getAttribute('aria-hidden')).toBe('true');
  }, T);

  it('keeps the first phrase under reduced motion', async () => {
    const { srv, id } = await boot();
    const { page, shown } = await open(srv, id, async (p) => { await p.emulateMedia({ reducedMotion: 'reduce' }); await p.clock.install(); });
    await shown.filter({ hasText: 'npm test' }).waitFor();
    const first = (await shown.innerText()).split(' · ')[0];
    expect(first).toBe(BUNDLED.phrases.running![0]);
    await page.clock.runFor(13_000);
    expect((await shown.innerText()).split(' · ')[0]).toBe(first);
  }, T);

  it('uses a user pack over the bundled one', async () => {
    const { srv, id } = await boot({ mine: { running: ['Cranking'] } });
    const { shown } = await open(srv, id);
    await shown.filter({ hasText: 'Cranking · npm test' }).waitFor();
  }, T);

  it('serves a pack the user wrote with a zero-width character as nothing (the bundled words stay)', async () => {
    const { srv, id } = await boot({ sneaky: { running: ['Cran​king'] } });
    const { shown } = await open(srv, id);
    await shown.filter({ hasText: 'npm test' }).waitFor();
    expect(BUNDLED.phrases.running).toContain((await shown.innerText()).split(' · ')[0]);
  }, T);
});
