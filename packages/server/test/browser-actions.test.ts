// W33 B2: the browser's acting actions against a real system browser (skipped when none is found): snapshot, type, click, select, dialogs,
// downloads told to one chat, a saved key never typed, the fence, and the approval keys.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findBrowser } from '../src/mods/fetch/browser.js';
import * as A from '../src/mods/browser/actions.js';
import activate from '../src/mods/browser/index.js';
import { closeBrowser, getBrowser } from '../src/mods/browser/launch.js';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';

const exe = findBrowser('', process.platform, fs.existsSync);
const suite = exe ? describe : describe.skip;

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);

const fixtures = path.resolve(import.meta.dirname, 'fixtures/web/browser');
const dirs: string[] = [];
const closers: Array<() => void> = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const servers: http.Server[] = [];
afterAll(async () => {
  closeBrowser();
  for (const f of closers.splice(0)) f();
  for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); }
  await new Promise((r) => setTimeout(r, 1500)); // the browser was just killed and may hold a profile file for a moment
  for (const d of dirs.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* scratch */ } }
});

/** The fixture pages, `/result` echoing the query, and `/file.txt` as a download. */
const site = () => new Promise<number>((ok) => {
  const server = http.createServer((q, r) => {
    const u = new URL(q.url ?? '/', 'http://x');
    if (u.pathname === '/result') { r.setHeader('content-type', 'text/html'); return void r.end(`<title>Result</title><p>Got email=${u.searchParams.get('email')} color=${u.searchParams.get('color')}</p>`); }
    if (u.pathname === '/file.txt') { r.setHeader('content-type', 'text/plain'); r.setHeader('content-disposition', 'attachment; filename="note.txt"'); return void r.end('DOWNLOADED-TEXT'); }
    const f = path.join(fixtures, u.pathname.slice(1));
    if (u.pathname !== '/' && fs.existsSync(f)) { r.setHeader('content-type', 'text/html'); return void r.end(fs.readFileSync(f)); }
    r.statusCode = 404; r.end('no');
  });
  servers.push(server);
  server.listen(0, '127.0.0.1', () => ok((server.address() as { port: number }).port));
});

interface CtxOpts { home: string; session?: string; settings?: Record<string, unknown>; fenced?: boolean; saved?: string; ask?: (o: { prompt: string }) => Promise<{ text: string; model: string }> }
const ctxOf = (o: CtxOpts): ToolRunCtx => ({
  ...(o.ask ? { ask: o.ask, outDir: path.join(o.home, 'out') } : {}),
  cwd: o.home, sessionId: o.session ?? 'c1', home: o.home, fenced: o.fenced, signal: new AbortController().signal,
  redact: (s: string) => s, has: (s: string) => !!o.saved && s.includes(o.saved), accepts: (m: string) => m === 'image/jpeg',
  putMedia: async (buf: Buffer, name: string) => ({ name, buf }) as never,
  setting: (k: string) => ({ 'browser.idleMinutes': 10, ...o.settings })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
}) as unknown as ToolRunCtx;
const call = async (ctx: ToolRunCtx, input: Record<string, unknown>) => {
  const r = await tool.run(input, ctx);
  return typeof r === 'string' ? { text: r, media: [] as Array<{ buf: Buffer }> } : (r as unknown as { text: string; media: Array<{ buf: Buffer }> });
};
/** The ref number of the first snapshot line that holds `what`. */
const refOf = (snap: string, what: string): number => {
  const m = new RegExp(`^\\[(\\d+)\\] ${what}`, 'm').exec(snap);
  if (!m) throw new Error(`no "${what}" in:\n${snap}`);
  return Number(m[1]);
};
const lenient = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('browser actions (a real browser)', () => {
  it('snapshot lists the elements; type, select and click lead to the result page', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b2-home-'), settings: { 'fetch.allowHosts': ['127.0.0.1'], 'browser.downloads': tmp('reins-b2-dl-') } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    const snap = (await call(c, { action: 'snapshot' })).text;
    console.log(`snapshot of the form page: ${snap.length} chars`);
    expect(snap).toContain('Page: Sign up');
    expect(snap).toMatch(/^# Sign up$/m);
    expect(snap).toMatch(/^\[\d+\] textbox "Email" value=""$/m);
    expect(snap).toMatch(/^\[\d+\] combobox "Colour" value="Red"/m);
    expect(snap).toMatch(/^\[\d+\] button "Send it"$/m);
    expect(snap).toMatch(/^\[\d+\] link "Other page" -> \/other\.html$/m);
    const t = await call(c, { action: 'type', ref: refOf(snap, 'textbox "Email"'), text: 'me@here.test' });
    expect(t.text).toContain('Typed 12 characters');
    const s = await call(c, { action: 'select', ref: refOf(snap, 'combobox "Colour"'), value: 'Green' });
    expect(s.text).toContain('Chose "Green"');
    await expect(call(c, { action: 'select', ref: refOf(snap, 'combobox "Colour"'), value: 'Blue' })).rejects.toThrow(/Red, Green/);
    const k = await call(c, { action: 'click', ref: refOf(snap, 'button "Send it"') });
    expect(k.text).toContain('Page: Result');
    expect((await call(c, { action: 'read' })).text).toContain('Got email=me@here.test color=g');
    closeBrowser();
  }, 90_000);

  it('type with submit presses Enter, and a click is a real input event (a pointerdown listener fires)', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b2-home-'), settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    const snap = (await call(c, { action: 'snapshot' })).text;
    const r = await call(c, { action: 'type', ref: refOf(snap, 'textbox "Email"'), text: 'enter@here.test', submit: true });
    expect(r.text).toContain('Page: Result');
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/pointer.html` });
    const p = await call(c, { action: 'click', ref: refOf((await call(c, { action: 'snapshot' })).text, 'button "Press me"') });
    expect(p.text).toContain('Page: pointer-down');
    closeBrowser();
  }, 90_000);

  it('an alert is reported, other actions are refused while it is open, and dialog accept closes it', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b2-home-'), settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/alert.html` });
    const snap = (await call(c, { action: 'snapshot' })).text;
    const t0 = Date.now();
    const k = await call(c, { action: 'click', ref: refOf(snap, 'button "Alert me"') });
    expect(k.text).toContain('A dialog is open: "hello there"');
    expect(Date.now() - t0).toBeLessThan(10_000); // not the 30 s timeout
    const t1 = Date.now();
    await expect(call(c, { action: 'click', ref: refOf(snap, 'button "Plain"') })).rejects.toThrow(/A dialog is open: "hello there"\. Use dialog first/);
    await expect(call(c, { action: 'snapshot' })).rejects.toThrow(/Use dialog first/);
    expect(Date.now() - t1).toBeLessThan(5_000);
    expect((await call(c, { action: 'dialog', accept: true })).text).toContain('accepted');
    await expect(call(c, { action: 'dialog' })).rejects.toThrow(/No dialog is open/);
    expect((await call(c, { action: 'click', ref: refOf(snap, 'button "Plain"') })).text).toContain('Page: plain-click');
    closeBrowser();
  }, 90_000);

  it('a download lands in the folder and only the chat whose tab started it is told', async () => {
    const port = await site();
    const dl = tmp('reins-b2-dl-');
    const home = tmp('reins-b2-home-');
    const settings = { 'fetch.allowHosts': ['127.0.0.1'], 'browser.downloads': dl };
    const c1 = ctxOf({ home, session: 'c1', settings });
    const c2 = ctxOf({ home, session: 'c2', settings });
    await call(c2, { action: 'open', url: `http://127.0.0.1:${port}/other.html` });
    await call(c1, { action: 'open', url: `http://127.0.0.1:${port}/download.html` });
    const snap = (await call(c1, { action: 'snapshot' })).text;
    let told = (await call(c1, { action: 'click', ref: refOf(snap, 'link "Get the file"') })).text;
    for (let i = 0; i < 40 && !told.includes('A download finished'); i++) { await lenient(250); told = (await call(c1, { action: 'tabs' })).text; }
    expect(told).toContain(`A download finished: ${path.join(dl, 'note.txt')}`);
    expect(fs.readFileSync(path.join(dl, 'note.txt'), 'utf8')).toBe('DOWNLOADED-TEXT');
    expect((await call(c2, { action: 'tabs' })).text).not.toContain('download');
    expect((await call(c1, { action: 'tabs' })).text).not.toContain('A download finished'); // told once
    closeBrowser();
  }, 90_000);

  it('type refuses text that holds a saved key', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b2-home-'), saved: 'sk-saved-key', settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    const ref = refOf((await call(c, { action: 'snapshot' })).text, 'textbox "Email"');
    await expect(call(c, { action: 'type', ref, text: 'here is sk-saved-key ok' })).rejects.toThrow(/saved key/);
    expect((await call(c, { action: 'snapshot' })).text).toMatch(/textbox "Email" value=""/);
    closeBrowser();
  }, 90_000);

  it('dialog refuses an answer that holds a saved key, and the dialog stays open', async () => {
    const c = ctxOf({ home: tmp('reins-b2-home-'), saved: 'sk-saved-key' });
    const sent: unknown[] = [];
    const t = { dialog: 'name?', cdp: { send: async (...a: unknown[]) => { sent.push(a); } }, session: 's' } as never;
    await expect(A.dialog(t, { text: 'sk-saved-key' }, c)).rejects.toThrow(/saved key/);
    expect(sent).toHaveLength(0);
    await A.dialog(t, { text: 'Ada' }, c);
    expect(sent).toHaveLength(1);
  });

  it('a fenced chat with auto-approve off cannot act; with auto-approve on it can', async () => {
    const home = tmp('reins-b2-home-');
    for (const input of [{ action: 'click', ref: 1 }, { action: 'type', text: 'a' }, { action: 'key', keys: 'Enter' }, { action: 'select', ref: 1, value: 'a' }, { action: 'dialog' }]) {
      await expect(call(ctxOf({ home, fenced: true }), input), input.action).rejects.toThrow(/fenced/);
    }
    const port = await site();
    const on = ctxOf({ home, fenced: true, settings: { autoApprove: true, 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(on, { action: 'open', url: `http://127.0.0.1:${port}/pointer.html` });
    expect((await call(on, { action: 'click', ref: refOf((await call(on, { action: 'snapshot' })).text, 'button "Press me"') })).text).toContain('Page: pointer-down');
    closeBrowser();
  }, 90_000);

  it('approval keys: open asks per host, an acting call asks per the host of the page the chat is on, reading and snapshots never ask', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b2-home-'), session: 'asker', settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    expect(tool.askKey?.({ action: 'open', url: 'https://a.test/x' })).toBe('a.test');
    expect(tool.askKey?.({ action: 'open', url: 'https://b.test/x' })).toBe('b.test');
    for (const a of ['snapshot', 'read', 'screenshot', 'tabs', 'tab', 'wait', 'scroll', 'back', 'close_tab']) expect(tool.quiet?.({ action: a }), a).toBe(true);
    for (const a of ['open', 'click', 'type', 'key', 'select', 'dialog']) expect(tool.quiet?.({ action: a, url: 'https://a.test/' }), a).toBe(false);
    expect(tool.askKey?.({ action: 'click', ref: 1 }, { sessionId: 'asker' })).toBeUndefined(); // no page yet: it asks
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    expect(tool.askKey?.({ action: 'click', ref: 1 }, { sessionId: 'asker' })).toBe(`127.0.0.1:${port}`);
    expect(tool.askKey?.({ action: 'type', ref: 1, text: 'a' }, { sessionId: 'asker' })).toBe(`127.0.0.1:${port}`);
    expect(tool.askKey?.({ action: 'click', ref: 1 }, { sessionId: 'someone-else' })).toBeUndefined();
    expect(tool.askKey?.({ action: 'click', ref: 1 })).toBeUndefined(); // no chat given: it asks each time, never a wrong site
    expect(tool.askKey?.({ action: 'snapshot' }, { sessionId: 'asker' })).toBeUndefined();
    // the page moves to another site: the next card names that site
    const port2 = await site();
    await call(c, { action: 'open', url: `http://127.0.0.1:${port2}/pointer.html` });
    expect(tool.askKey?.({ action: 'click', ref: 1 }, { sessionId: 'asker' })).toBe(`127.0.0.1:${port2}`);
    closeBrowser();
  }, 90_000);

  it('read with a question, or on a long page, goes through the reader (W33 B3)', async () => {
    const server = http.createServer((_q, r) => {
      r.setHeader('content-type', 'text/html');
      r.end(`<title>Long</title><h1>Big page</h1>${'<p>The quick brown fox jumps over the lazy dog again and again.</p>'.repeat(500)}`);
    });
    servers.push(server);
    const port = await new Promise<number>((ok) => server.listen(0, '127.0.0.1', () => ok((server.address() as { port: number }).port)));
    const prompts: string[] = [];
    const home = tmp('reins-b3-home-');
    const c = ctxOf({ home, settings: { 'fetch.allowHosts': ['127.0.0.1'] }, ask: async (o) => { prompts.push(o.prompt); return { text: 'FAKE-ANSWER', model: 'fake-model' }; } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/` });
    const q = (await call(c, { action: 'read', question: 'What does the fox do?' })).text;
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('What does the fox do?');
    expect(q).toContain('FAKE-ANSWER');
    expect(q).toContain('Answered by fake-model.');
    expect(q).toContain(path.join(home, 'out', 'fetch-1.md'));
    const d = (await call(c, { action: 'read' })).text; // long, no question: the digest
    expect(prompts).toHaveLength(2);
    expect(d).toContain('FAKE-ANSWER');
    closeBrowser();
  }, 90_000);

  it('a browser that died is relaunched and the answer says so (W33 B3)', async () => {
    const port = await site();
    const c = ctxOf({ home: tmp('reins-b3-home-'), settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    const b = await getBrowser(c);
    const gone = new Promise<void>((ok) => b.onDown(ok));
    await b.cdp.send('Browser.close').catch(() => {}); // the browser ends itself, as if the user closed it
    await gone;
    await expect(call(c, { action: 'snapshot' })).rejects.toThrow(/^The browser was restarted; your tabs are gone\.\nNo tab is open/);
    const again = await call(c, { action: 'open', url: `http://127.0.0.1:${port}/form.html` });
    expect(again.text).not.toContain('restarted'); // said once
    expect((await call(c, { action: 'snapshot' })).text).toContain('textbox "Email"');
    closeBrowser();
  }, 90_000);
});
