// W11 item 1: the alert when the AI needs you. A browser is asked only after the first send, the desktop app is on by default and asks nothing,
// and a question reaches the user's desktop within two seconds. Headless Chromium, the built app, a real server and the fake engine.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup } from './helpers.js';
import { PROBE, tmpDir, request, cleanup, idleMachine } from './http-helpers.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const INDEX = path.join(APP, 'index.html');
const skip = !fs.existsSync(INDEX) && !process.env.CI;
const APPROVAL = { fixture: 'claude-2.1.281-approval-allow-hold.jsonl', approve: true };
const T = 180_000;
const W = 15_000;
const ELECTRON = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) reins-desktop/0.1.2 Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36';

// A Notification that records (and when), a window focus that the test sets, and a way to make the stream reconnect.
const stub = (o: { permission: string; stored?: string }) => `
  window.__notes = [];
  window.__asked = 0;
  window.__focused = true;
  document.hasFocus = () => window.__focused;
  ${o.stored === undefined ? '' : `if (localStorage.getItem('reins-notify') === null) localStorage.setItem('reins-notify', '${o.stored}');`}
  window.Notification = class {
    static permission = '${o.permission}';
    static async requestPermission() { window.__asked++; window.Notification.permission = 'granted'; return 'granted'; }
    constructor(title, o) { window.__notes.push({ title, at: Date.now(), ...o }); }
    close() {}
  };
  const ES = window.EventSource;
  window.__es = [];
  window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es.push(this); } };
`;

describe.skipIf(skip)('notifications (W11 item 1)', () => {
  let browser: Browser | undefined;
  let srv: Server | undefined;
  let store: Store | undefined;
  afterAll(async () => {
    await browser?.close();
    await srv?.close();
    store?.close();
    await cleanup();
  }, T);

  it('asks nothing on load, offers after the first send, remembers No thanks; the desktop app is on and asks nothing; a question shows within 2 s', async () => {
    const fake = fakeSetup([APPROVAL]);
    store = openStore(':memory:');
    srv = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      makeEngine: ({ model, effort, onApprove, onLive }) =>
        claudeEngine({ bin: FAKE_CLAUDE, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    const make = async (cwd: string) => (await request(srv!, 'POST', '/api/sessions', { body: { cwd } })).json.id as string;
    const seeded = await make(tmpDir());
    const asking = await make(fake.dir);
    browser = await chromium.launch();
    const errors: string[] = [];
    const open = async (script: string, ua?: string, hash = '') => {
      const page: Page = await (await browser!.newContext(ua ? { userAgent: ua } : {})).newPage();
      page.setDefaultTimeout(W);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.addInitScript(script);
      await page.goto(srv!.url + hash);
      await page.getByRole('contentinfo').waitFor();
      return page;
    };
    const offer = (page: Page) => page.getByText('Get an alert when the AI needs you?');
    const bell = (page: Page) => page.getByRole('contentinfo').getByRole('button', { name: 'Notifications' });
    const reconnect = (page: Page) => page.evaluate('window.__es.at(-1).dispatchEvent(new Event("error"))');

    // 1. a browser: permission default, nothing asked on load, no offer; the first send shows the offer; No thanks stores '0' and a reload shows no offer
    const page = await open(stub({ permission: 'default' }));
    await page.waitForTimeout(1500);
    expect(await page.evaluate('window.__asked')).toBe(0);
    expect(await offer(page).count()).toBe(0);
    store.appendLog(seeded, { type: 'message', data: { role: 'user', text: 'hello' } });
    await reconnect(page);
    await offer(page).waitFor();
    expect(await page.evaluate('window.__asked')).toBe(0);   // an offer is not a prompt
    await page.getByRole('button', { name: 'No thanks', exact: true }).click();
    await offer(page).waitFor({ state: 'detached' });
    expect(await page.evaluate('localStorage.getItem("reins-notify")')).toBe('0');
    await page.reload();
    await page.getByRole('contentinfo').waitFor();
    store.appendLog(seeded, { type: 'message', data: { role: 'user', text: 'hello again' } });
    await reconnect(page);
    await page.waitForTimeout(2500);
    expect(await offer(page).count()).toBe(0);
    expect(await page.evaluate('window.__asked')).toBe(0);

    // 2. the desktop app: granted, empty storage: the bell is pressed on load and nothing was asked
    const desk = await open(stub({ permission: 'granted' }), ELECTRON);
    await expect.poll(() => bell(desk).getAttribute('aria-pressed'), { timeout: W }).toBe('true');
    expect(await desk.evaluate('window.__asked')).toBe(0);
    expect(await desk.evaluate('localStorage.getItem("reins-notify")')).toBeNull();
    await desk.close();

    // 3. the 2 s measure: on, granted, the window not focused; a tool question reaches the stub within 2000 ms of its row
    const live = await open(stub({ permission: 'granted', stored: '1' }));
    await live.evaluate(`location.hash = 's=${asking}&v=sessions'`);
    await live.reload();
    const box = live.getByRole('textbox', { name: 'Message' });
    await box.waitFor();
    await live.evaluate('window.__focused = false');
    await box.fill('change upload');
    await box.press('Enter');
    await expect.poll(() => live.evaluate('window.__notes.length'), { timeout: W }).toBe(1);
    const note = await live.evaluate('window.__notes[0]') as { title: string; body: string; tag: string; silent: boolean; at: number };
    expect(note.body).toBe('Needs you');
    expect(note.tag).toBe(asking);
    expect(note.silent).toBe(true);
    const question = store.readLog(asking).find((r) => r.type === 'question');
    expect(question).toBeDefined();
    expect(note.at - question!.ts).toBeLessThan(2000);

    expect(errors).toEqual([]);
  }, T);
});
