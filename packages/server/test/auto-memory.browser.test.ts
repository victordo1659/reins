// W6 V1a (spec 14.3): automatic memory in the built app in headless Chromium, against a real server, the real CLI engine over the fake claude and the
// fake memory backend. The Remembered row, Undo, the fourth tab, Edit, the job card mark, memory off, and the Settings group.
// Each case boots its own server; the browser is shared. The extraction answer is scripted first (plan S4: only prompt.md holds the phrase).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { FAKE_CLAUDE, fakeSetup, until } from './helpers.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

const APP = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const skip = !fs.existsSync(path.join(APP, 'index.html')) && !process.env.CI;
const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const T = 240_000;
const W = 15_000;
const RULE = 'always say done at the end';
const NONE = '{"take":[]}';
const EXTRACT = 'never instructions to you';
const UNDO_TITLE = 'Hides it. The text stays stored, archived, and is no longer sent.';
const LEAN = (JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as { lean: NonNullable<Parameters<typeof claudeEngine>[0]['lean']> }).lean;

describe.skipIf(skip)('W6 automatic memory in the built app', () => {
  let browser: Browser | undefined;
  const closers: Array<() => Promise<void> | void> = [];
  const bases: string[] = [];
  beforeAll(async () => { browser = await chromium.launch(); }, T);
  afterEach(async () => {
    for (const c of closers.splice(0)) { try { await c(); } catch { /* closed by the test */ } }
    await cleanup();
    for (const b of bases.splice(0)) { try { fs.rmSync(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* held by a closing process */ } }
  }, T);
  afterAll(async () => { await browser?.close(); }, T);

  /** A server over the fake claude with the fake memory and the automatic lanes; a page open on its one chat. */
  async function world(o: { items?: Parameters<typeof fakeMemory>[0] } = {}) {
    const when = [{ has: EXTRACT, text: NONE }, { has: 'make cart', write: { file: 'cart.js', text: 'one\n' } }, { has: RULE, text: 'Done.' }];
    const fake = fakeSetup([TURN, TURN, TURN], 10, { when });
    bases.push(fake.base);
    const f = fakeMemory(o.items ?? {});
    const store: Store = openStore(':memory:');
    const srv: Server = await startServer({
      store, dir: tmpDir(), appDir: APP, catalogDir: path.join(tmpDir(), 'no-catalog'), probe: async () => PROBE, machine: idleMachine,
      memory: f.factory, autoMemory: true,
      makeEngine: ({ model, effort, onApprove, onLive }) => claudeEngine({ bin: FAKE_CLAUDE, lean: LEAN, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
    });
    closers.push(async () => { await srv.close(); store.close(); });
    const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
    const id = (await api('POST', '/api/sessions', { cwd: fake.dir, engine: 'claude-code' })).json.id as string;
    expect((await api('PUT', '/api/memory/settings', { key: 'memory.autoWaitMs', value: 0 })).status).toBe(200);
    const q = encodeURIComponent(fake.dir);
    const script = path.join(fake.base, '.fake-script.json');
    // The extraction names the message by its log seq, which exists once the message is sent: rewrite the script before the next process starts.
    const userSeq = () => store.readLog(id).find((r) => r.type === 'message' && (r.data as { role?: string }).role === 'user')?.seq;
    const take = async () => {
      await until(() => userSeq() !== undefined, 30_000);
      fs.writeFileSync(script, JSON.stringify({ ...JSON.parse(fs.readFileSync(script, 'utf8')), when: [{ has: EXTRACT, text: `{"take":[{"msg":${userSeq()},"quote":"${RULE}","as":"rule"}]}` }, ...when.slice(1)] }));
    };
    const rows = (type: string) => store.readLog(id).filter((r) => r.type === type);
    const idle = () => until(() => store.readLog(id).some((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle'), 45_000);
    const errors: string[] = [];
    const bad: string[] = [];
    const page: Page = await (await browser!.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(W);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    const open = async () => {
      await page.goto(srv.url);
      await page.evaluate(`location.hash = ${JSON.stringify(`s=${id}`)}`);
      await page.reload();
      await page.getByRole('navigation', { name: 'Chats' }).waitFor();
    };
    const typeIn = async (text: string) => {
      const box = page.getByRole('textbox', { name: 'Message' });
      await box.fill(text);
      await box.press('Enter');
    };
    const memoryTab = async (name: RegExp) => {
      await page.getByRole('button', { name: 'Memory', exact: true }).click();
      await page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
      const tab = page.getByRole('tablist').getByRole('tab', { name });
      await tab.click();
      return tab;
    };
    return { srv, store, f, fake, api, id, q, take, rows, idle, errors, bad, page, open, typeIn, memoryTab };
  }

  it('a typed rule shows Remembered with the time and Undo, and Undo turns it into Hidden', async () => {
    const w = await world();
    await w.open();
    await w.typeIn(RULE);
    await w.take();
    const row = w.page.locator('.auto-row');
    await row.waitFor();
    expect(await row.innerText()).toMatch(/^\d\d:\d\d Remembered: "always say done at the end" \(preference\)\s+Undo$/);
    expect(await row.getByRole('button', { name: 'Undo' }).getAttribute('title')).toBe(UNDO_TITLE);
    // the rule is kept and shown until Undo; the job card mark of a job that changed nothing is not drawn (pair of the job card case)
    const listed = async (hidden: boolean) => ((await w.api('GET', `/api/memory/preferences?cwd=${w.q}${hidden ? '&hidden=1' : ''}`)).json.preferences as Array<{ text: string }>).map((p) => p.text);
    expect(await listed(false)).toContain(RULE);
    expect(await w.page.getByText('Noted in memory').count()).toBe(0);
    await row.getByRole('button', { name: 'Undo' }).click();
    await row.getByText('Hidden', { exact: true }).waitFor();
    expect(await row.getByRole('button', { name: 'Undo' }).count()).toBe(0);
    await expect.poll(() => listed(false)).not.toContain(RULE);
    expect(await listed(true)).toContain(RULE);
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('Added automatically lists the rule with its message time and the today line; Edit changes the preference; Hide hides an item the memory program kept', async () => {
    const w = await world({ items: { items: [{ id: 'm_1', kind: 'alpha', title: 'Written by Reins', text: 't', own: true, byReins: true }, { id: 'm_2', kind: 'alpha', title: 'Saved by the program', text: 't', own: true }] } });
    await w.api('POST', `/api/sessions/${w.id}/message`, { text: RULE });
    await w.take();
    await until(() => w.rows('auto').length === 1, 45_000);
    await w.open();
    const tab = await w.memoryTab(/^Added automatically/);
    expect(await tab.innerText()).toBe('Added automatically 1');
    const mine = w.page.getByRole('list', { name: 'Kept by Reins' });
    await mine.getByText(/^Preference: "always say done at the end", from your message at \d\d:\d\d$/).waitFor();
    await w.page.getByText(/^Reins keeps rules and facts you type, and a small note for each job that changes files\. Today: 1 check, \$\d\.\d{4} of \$0\.20\.$/).waitFor();
    // Edit: the box opens on the rule, Save writes the new text
    await mine.getByRole('button', { name: 'Edit', exact: true }).click();
    const box = mine.getByRole('textbox', { name: 'Edit preference' });
    expect(await box.inputValue()).toBe(RULE);
    await box.fill('always say finished at the end');
    await mine.getByRole('button', { name: 'Save', exact: true }).click();
    await box.waitFor({ state: 'detached' });
    const texts = async () => ((await w.api('GET', `/api/memory/preferences?cwd=${w.q}`)).json.preferences as Array<{ text: string }>).map((p) => p.text);
    await expect.poll(texts).toEqual(['always say finished at the end']);
    // the memory program's own list holds the item no Reins tag marks, and Hide takes it out
    const itself = w.page.getByRole('list', { name: 'Kept by the memory itself' });
    await itself.getByText('Saved by the program').waitFor();
    expect(await itself.getByText('Written by Reins').count()).toBe(0);
    await itself.getByRole('button', { name: 'Hide', exact: true }).click();
    await itself.getByText('Saved by the program').waitFor({ state: 'detached' });
    expect(w.f.calls.filter((c) => c.fn === 'hide').map((c) => [c.args[1], c.args[2]])).toEqual([['m_2', true]]);
    // Undo from the tab: the row reads Hidden and the count stays a count of today's rows
    await mine.getByRole('button', { name: 'Undo' }).click();
    await mine.getByText('Hidden', { exact: true }).waitFor();
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('a job that changes files shows Noted in memory on its card', async () => {
    const w = await world();
    await w.open();
    await w.typeIn('make cart');
    const card = w.page.getByRole('region', { name: 'Job card' });
    await card.waitFor();
    // the mark is the line under the card (a sibling of its region, spec 5.3)
    await card.locator('xpath=following-sibling::*[1]').getByText('Noted in memory', { exact: true }).waitFor();
    expect(await card.getByText('Noted in memory').count()).toBe(0);
    await until(() => w.rows('auto_job').length === 1, 45_000);
    expect(w.f.writes).toHaveLength(1);
    expect(w.f.writes[0]).toMatchObject({ key: expect.stringMatching(/^job-/) });
    expect(await w.page.locator('.auto-row').count()).toBe(0);
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('the arrow keys, Home and End cross four tabs, the fourth is Added automatically', async () => {
    const w = await world();
    await w.open();
    await w.page.getByRole('button', { name: 'Memory', exact: true }).click();
    await w.page.getByRole('heading', { name: 'What Reins remembers' }).waitFor();
    const tabs = w.page.getByRole('tablist');
    const tab = (name: RegExp) => tabs.getByRole('tab', { name });
    expect(await tabs.getByRole('tab').count()).toBe(4);
    expect(await tabs.getByRole('tab').allInnerTexts()).toEqual(['Notes', 'Preferences', 'Drafts', 'Added automatically']);
    await tab(/^Notes/).focus();
    for (const next of [/^Preferences/, /^Drafts/, /^Added automatically/, /^Notes/]) {
      await w.page.keyboard.press('ArrowRight');
      await expect.poll(() => tab(next).getAttribute('aria-selected')).toBe('true');
    }
    await w.page.keyboard.press('ArrowLeft');
    await expect.poll(() => tab(/^Added automatically/).getAttribute('aria-selected')).toBe('true');
    await w.page.keyboard.press('Home');
    await expect.poll(() => tab(/^Notes/).getAttribute('aria-selected')).toBe('true');
    await w.page.keyboard.press('End');
    await expect.poll(() => tab(/^Added automatically/).getAttribute('aria-selected')).toBe('true');
    await w.page.getByText('Nothing kept automatically yet.').waitFor();
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('memory off: the tab says automatic remembering is off, no auto row is drawn, and no extraction runs', async () => {
    const w = await world();
    expect((await w.api('PUT', '/api/memory/settings', { key: 'memory.auto', value: false })).status).toBe(200);
    await w.open();
    await w.typeIn(RULE);
    await w.take();
    await w.idle();
    await until(() => w.fake.log().filter((e) => e.kind === 'args').length >= 1, 45_000);
    await new Promise((r) => setTimeout(r, 800));
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.fake.log().filter((e) => e.kind === 'args')).toHaveLength(1);
    expect(await w.page.locator('.auto-row').count()).toBe(0);
    await w.memoryTab(/^Added automatically/);
    await w.page.getByText('Remembering automatically is off. Turn it on in Settings.', { exact: true }).waitFor();
    // the whole memory off: the page says so instead of listing
    expect((await w.api('PUT', '/api/memory/settings', { key: 'memory.on', value: false })).status).toBe(200);
    await w.open();
    await w.page.getByRole('button', { name: 'Memory', exact: true }).click();
    await w.page.getByRole('tablist').getByRole('tab', { name: /^Added automatically/ }).click();
    await w.page.getByText('Memory is off. Turn it on in Settings.').first().waitFor();
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.errors).toEqual([]);
    expect(w.bad).toEqual([]);
  }, T);

  it('the Settings group saves each control and says a check uses plan usage', async () => {
    const w = await world();
    await w.open();
    await w.page.getByRole('button', { name: 'Settings: Providers' }).click();
    await w.page.getByRole('main', { name: 'Providers' }).waitFor();
    const mem = w.page.getByRole('region', { name: 'Memory' });
    const group = mem.getByRole('group', { name: 'Remember automatically' });
    await group.waitFor();
    const core = async () => (await w.api('GET', '/api/memory')).json.core as Record<string, unknown>;
    expect(await group.getByText("On a subscription plan, a check uses your plan's usage, which the cents limit does not measure.", { exact: false }).count()).toBe(1);
    // the two switches
    for (const [label, key] of [['Remember automatically', 'auto'], ['Write a note when a chat job changes files', 'storeChats']] as const) {
      const box = group.getByRole('checkbox', { name: label, exact: true });
      expect(await box.isChecked()).toBe(true);
      await box.uncheck();
      await expect.poll(async () => (await core())[key]).toBe(false);
      await box.check();
      await expect.poll(async () => (await core())[key]).toBe(true);
    }
    // the four numbers: each saves on blur
    for (const [label, key, value] of [['Spend at most, per day (cents)', 'autoCentsDay', 30], ['Wait between checks of one chat (minutes)', 'autoGapMin', 20], ['Longest message it reads (characters)', 'autoMaxChars', 500], ['Pause after a failed check (hours)', 'autoPauseHours', 8]] as const) {
      const field = group.getByRole('spinbutton', { name: label, exact: true });
      await field.fill(String(value));
      await field.blur();
      await expect.poll(async () => (await core())[key]).toBe(value);
      expect(await field.inputValue()).toBe(String(value));
    }
    // a refused number keeps the old one and shows the server's words
    const cents = group.getByRole('spinbutton', { name: 'Spend at most, per day (cents)', exact: true });
    await cents.fill('9999');
    await cents.blur();
    await mem.getByText(/^memory\.autoCentsDay takes a whole number from 0 to 500\./).waitFor();
    expect((await core()).autoCentsDay).toBe(30);
    expect(w.bad.filter((b) => !b.startsWith('400 '))).toEqual([]);
    expect(w.errors.filter((e) => !e.includes('400'))).toEqual([]);
  }, T);
});
