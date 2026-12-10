// The browser mod (W33 D4): one tool, `browser`. B1 has open, tabs, tab, new_tab, close_tab, back, screenshot and read; B2 adds snapshot, click, type, key, scroll, select, wait and dialog.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Media } from '@reins/core';
import type { ModApi, ToolRunCtx } from '../types.js';
import { checkedAddress } from '../fetch/net.js';
import { parse } from '../fetch/parse-worker.js';
import { readLong, wantsReader } from '../fetch/reader.js';
import * as A from './actions.js';
import type { Cdp } from './cdp.js';
import { getBrowser, type Running } from './launch.js';

const LOAD_MS = 30_000;
const FENCED = 'The browser needs auto-approve or a person to say yes; this chat runs fenced.';
const ACTIONS = ['open', 'tabs', 'tab', 'new_tab', 'close_tab', 'back', 'screenshot', 'read', 'snapshot', 'click', 'type', 'key', 'scroll', 'select', 'wait', 'dialog'];
const QUIET = new Set(['tabs', 'tab', 'close_tab', 'back', 'screenshot', 'read', 'snapshot', 'wait', 'scroll']);
/** The actions that change a page for a person's account: they ask a card, and a fenced chat without auto-approve refuses them. `open` and `new_tab` count with a url. */
const ACTING = new Set(['click', 'type', 'key', 'select', 'dialog']);
const DO = { snapshot: A.snapshot, click: A.click, type: A.type, key: A.key, scroll: A.scroll, select: A.select, wait: A.wait, dialog: A.dialog };

interface Tab extends A.ActTab { target: string; url: string; off: Array<() => void> }
interface Chat { tabs: Map<number, Tab>; cur?: number; next: number; notes: string[] }

// Each chat's tabs live with the browser that made them: a new browser starts with none.
const chats = new WeakMap<Running, Map<string, Chat>>();
const ready = new WeakMap<Running, Promise<void>>();
/** The chat objects by chat id, for `askKey` (the host of the page the chat is on). */
const live = new Map<string, Chat>();
/** Chats whose browser went away: their next answer says so. */
const lost = new Set<string>();

const hostOf = (v: unknown): string | undefined => { try { return new URL(String(v)).host || undefined; } catch { return undefined; } };
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const opensUrl = (input: Record<string, unknown>) => (input.action === 'open' || input.action === 'new_tab') && !!str(input.url);

/** The address rule: http, https or about:blank, no saved key in it, and a host the private-address rules allow. Throws the words. */
async function gate(raw: string, ctx: ToolRunCtx): Promise<string> {
  if (raw === 'about:blank') return raw;
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('That is not a web address.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('The browser opens only http and https addresses.');
  if (ctx.has(raw) || ctx.has(u.href)) throw new Error('That address holds a saved key, so it is not opened.');
  const allow = ctx.setting('fetch.allowHosts');
  await checkedAddress(u.hostname, u.port || (u.protocol === 'https:' ? '443' : '80'), { allowHosts: Array.isArray(allow) ? allow.map(String) : [], allowPrivate: ctx.setting('fetch.allowPrivate') === true });
  return u.href;
}

/** Resolves when the tab's load event comes, or at 30 s (the page as it is then is answered). Call before the navigation. */
function loaded(cdp: Cdp, session: string): Promise<void> {
  return new Promise((ok) => {
    const off = cdp.on('Page.loadEventFired', (_p, s) => { if (s === session) done(); });
    const t = setTimeout(done, LOAD_MS);
    function done() { clearTimeout(t); off(); ok(); }
  });
}

async function newTab(b: Running, chat: Chat): Promise<Tab> {
  const { targetId } = await b.cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const session = await b.cdp.attach(targetId);
  await b.cdp.send('Page.enable', {}, session);
  await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session);
  const tab: Tab = { cdp: b.cdp, target: targetId, session, url: 'about:blank', wake: [], off: [] };
  const mine = (s?: string) => s === session;
  tab.off.push(
    b.cdp.on('Page.javascriptDialogOpening', (p, s) => { if (mine(s)) { tab.dialog = String(p.message ?? ''); for (const f of tab.wake) f(); } }),
    b.cdp.on('Page.javascriptDialogClosed', (_p, s) => { if (mine(s)) tab.dialog = undefined; }),
    b.cdp.on('Page.frameNavigated', (p, s) => { const f = p.frame as { parentId?: string; url?: string } | undefined; if (mine(s) && f && !f.parentId) tab.url = String(f.url ?? tab.url); }),
    b.cdp.on('Page.navigatedWithinDocument', (p, s) => { if (mine(s)) tab.url = String(p.url ?? tab.url); }),
  );
  const id = chat.next++;
  chat.tabs.set(id, tab);
  chat.cur = id;
  return tab;
}

const dropTab = (tab: Tab) => { for (const f of tab.off.splice(0)) f(); };

async function where(b: Running, tab: Tab): Promise<string> {
  const { targetInfo } = await b.cdp.send<{ targetInfo: { title: string; url: string } }>('Target.getTargetInfo', { targetId: tab.target });
  tab.url = targetInfo.url;
  return `Page: ${targetInfo.title}\nURL: ${targetInfo.url}`;
}

async function go(b: Running, tab: Tab, url: string): Promise<string | undefined> {
  const done = loaded(b.cdp, tab.session);
  const r = await b.cdp.send<{ errorText?: string }>('Page.navigate', { url }, tab.session);
  if (r.errorText) return `The page did not load (${r.errorText}).`;
  await done;
  return undefined;
}

/** One folder for the whole browser (`Browser.setDownloadBehavior` is browser wide); each file is told only to the chat whose tab started it, found by its frame (a page's main frame id is its target id). */
async function watchDownloads(b: Running, all: Map<string, Chat>, ctx: ToolRunCtx): Promise<void> {
  const dir = str(ctx.setting('browser.downloads')) || path.join(os.tmpdir(), 'reins-downloads');
  fs.mkdirSync(dir, { recursive: true });
  const begun = new Map<string, { name: string; chat?: Chat }>();
  b.cdp.on('Browser.downloadWillBegin', (p) => {
    const chat = [...all.values()].find((c) => [...c.tabs.values()].some((t) => t.target === p.frameId));
    begun.set(String(p.guid), { name: path.basename(str(p.suggestedFilename) || 'download'), chat });
  });
  b.cdp.on('Browser.downloadProgress', (p) => {
    const guid = String(p.guid);
    const d = begun.get(guid);
    if (!d || p.state === 'inProgress') return;
    begun.delete(guid);
    if (p.state !== 'completed') { d.chat?.notes.push(`A download was cancelled: ${d.name}`); return; }
    const ext = path.extname(d.name);
    let dest = path.join(dir, d.name);
    for (let i = 1; fs.existsSync(dest); i++) dest = path.join(dir, `${d.name.slice(0, d.name.length - ext.length)} (${i})${ext}`);
    try { fs.renameSync(path.join(dir, guid), dest); } catch { dest = path.join(dir, guid); }
    d.chat?.notes.push(`A download finished: ${dest}`);
  });
  await b.cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true });
}

/** A screenshot of the tab: as media when the model takes JPEG, else a word. */
async function capture(b: Running, tab: Tab, ctx: ToolRunCtx, full: boolean): Promise<{ media: Media[]; note: string }> {
  const shot = await b.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 80, ...(full ? { captureBeyondViewport: true } : {}) }, tab.session);
  if (!ctx.accepts('image/jpeg')) return { media: [], note: 'A screenshot was taken, but this model cannot look at images.' };
  return { media: [await ctx.putMedia(Buffer.from(shot.data, 'base64'), 'screenshot.jpg')], note: '' };
}

async function exec(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string | { text: string; media: Media[] }> {
  const action = str(input.action);
  if (!ACTIONS.includes(action)) throw new Error(`Say what to do: ${ACTIONS.join(', ')}.`);
  const url = str(input.url);
  if (ctx.fenced && ctx.setting('autoApprove') !== true && (ACTING.has(action) || opensUrl(input))) throw new Error(FENCED);
  const target = url && (action === 'open' || action === 'new_tab') ? await gate(url, ctx) : '';
  if ((action === 'open') && !url) throw new Error('Say which address to open.');

  const b = await getBrowser(ctx);
  let all = chats.get(b);
  if (!all) {
    chats.set(b, (all = new Map()));
    b.onDown(() => { for (const k of all!.keys()) lost.add(k); });
    ready.set(b, watchDownloads(b, all, ctx).catch(() => {})); // ponytail: a browser that refuses the folder still works, its downloads are just not reported
  }
  await ready.get(b);
  let chat = all.get(ctx.sessionId);
  if (!chat) {
    all.set(ctx.sessionId, (chat = { tabs: new Map(), next: 1, notes: [] }));
    live.set(ctx.sessionId, chat);
    const mine = chat;
    ctx.onClose(() => {
      for (const t of mine.tabs.values()) { dropTab(t); void b.cdp.send('Target.closeTarget', { targetId: t.target }).catch(() => {}); }
      all!.delete(ctx.sessionId);
      if (live.get(ctx.sessionId) === mine) live.delete(ctx.sessionId);
    });
  }
  const prefix = lost.delete(ctx.sessionId) ? 'The browser was restarted; your tabs are gone.\n' : '';
  const cur = (): Tab => {
    const t = chat!.cur === undefined ? undefined : chat!.tabs.get(chat!.cur);
    if (!t) throw new Error(`${prefix}No tab is open. Use open or new_tab first.`);
    return t;
  };
  const tabNo = (): number => {
    const n = Number(input.id ?? chat!.cur);
    if (!chat!.tabs.has(n)) throw new Error(`There is no tab ${String(input.id ?? '')}. Use tabs to list them.`);
    return n;
  };
  // A JavaScript dialog stops the page: any call into it would wait for the 30 s timeout, so only `dialog` runs.
  const open = chat.cur === undefined ? undefined : chat.tabs.get(chat.cur);
  if (open?.dialog !== undefined && action !== 'dialog') throw new Error(`A dialog is open: "${open.dialog}". Use dialog first.`);

  switch (action) {
    case 'open': {
      const tab = chat.cur !== undefined && chat.tabs.get(chat.cur) ? cur() : await newTab(b, chat);
      const bad = await go(b, tab, target);
      return `${prefix}${bad ? `${bad}\n` : ''}${await where(b, tab)}`;
    }
    case 'new_tab': {
      const tab = await newTab(b, chat);
      const bad = target ? await go(b, tab, target) : undefined;
      return `${prefix}Tab ${chat.cur} opened.\n${bad ? `${bad}\n` : ''}${await where(b, tab)}`;
    }
    case 'tabs': {
      if (!chat.tabs.size) return `${prefix}No tabs are open.`;
      const { targetInfos } = await b.cdp.send<{ targetInfos: Array<{ targetId: string; title: string; url: string }> }>('Target.getTargets');
      const lines = [...chat.tabs].map(([id, t]) => {
        const i = targetInfos.find((x) => x.targetId === t.target);
        return `${id === chat!.cur ? '*' : ' '} ${id}: ${i?.title ?? ''} ${i?.url ?? ''}`.trimEnd();
      });
      return `${prefix}${lines.join('\n')}\n(* is the current tab)`;
    }
    case 'tab': {
      const n = tabNo();
      chat.cur = n;
      const t = chat.tabs.get(n)!;
      await b.cdp.send('Target.activateTarget', { targetId: t.target });
      return `${prefix}${await where(b, t)}`;
    }
    case 'close_tab': {
      const n = tabNo();
      dropTab(chat.tabs.get(n)!);
      await b.cdp.send('Target.closeTarget', { targetId: chat.tabs.get(n)!.target });
      chat.tabs.delete(n);
      if (chat.cur === n) chat.cur = [...chat.tabs.keys()].pop();
      return `${prefix}Tab ${n} closed. ${chat.tabs.size ? `Tab ${chat.cur} is current.` : 'No tabs are open.'}`;
    }
    case 'back': {
      const tab = cur();
      const h = await b.cdp.send<{ currentIndex: number; entries: Array<{ id: number }> }>('Page.getNavigationHistory', {}, tab.session);
      const prev = h.entries[h.currentIndex - 1];
      if (!prev) return `${prefix}There is no earlier page.`;
      const done = loaded(b.cdp, tab.session);
      await b.cdp.send('Page.navigateToHistoryEntry', { entryId: prev.id }, tab.session);
      await done;
      const here = (await b.cdp.send<{ targetInfo: { url: string } }>('Target.getTargetInfo', { targetId: tab.target })).targetInfo.url;
      try { await gate(here, ctx); } catch (e) {
        await go(b, tab, 'about:blank');
        return `${prefix}${e instanceof Error ? e.message : String(e)} The tab was sent to about:blank.`;
      }
      return `${prefix}${await where(b, tab)}`;
    }
    case 'screenshot': {
      const tab = cur();
      const text = `${prefix}${await where(b, tab)}`;
      const shot = await capture(b, tab, ctx, input.full === true);
      return shot.media.length ? { text, media: shot.media } : `${text}\n${shot.note}`;
    }
    case 'read': {
      const tab = cur();
      const r = await b.cdp.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true }, tab.session);
      const here = await where(b, tab);
      const url = here.split('\nURL: ')[1] ?? 'about:blank';
      const page = await parse('html', Buffer.from(r.result.value ?? ''), url, { timeoutMs: 30_000 });
      if ('error' in page) return `${prefix}${page.error}`;
      // A long page, or one with a question, goes through the same reader as web_fetch.
      const question = str(input.question).trim() || undefined;
      const digest = ctx.setting('fetch.digest') !== false;
      if (!wantsReader({ text: page.markdown, question, digest, ctx })) return `${prefix}${here}\n\n${page.markdown}`;
      const o = await readLong({ text: page.markdown, title: here.split('\n')[0]!.replace(/^Page: /, ''), url, ...(question ? { question } : {}), digest, ctx });
      return `${prefix}${here}\n${[`${o.chars} chars`, ...o.extra].join('\n')}\n\n${o.body}`;
    }
    default: { // snapshot, click, type, key, scroll, select, wait, dialog
      const tab = cur();
      const body = await DO[action as keyof typeof DO](tab, input, ctx);
      const here = await where(b, tab);
      const text = action === 'snapshot' ? `${prefix}${here}\n\n${body}` : `${prefix}${body}\n${here}`;
      if (input.capture_after !== true || action === 'snapshot' || action === 'wait' || tab.dialog !== undefined) return text;
      const shot = await capture(b, tab, ctx, false);
      return shot.media.length ? { text, media: shot.media } : `${text}\n${shot.note}`;
    }
  }
}

/** Every answer ends with an open dialog and the downloads that finished since the last answer (only this chat's). */
async function run(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string | { text: string; media: Media[] }> {
  const r = await exec(input, ctx);
  const chat = live.get(ctx.sessionId);
  const open = chat?.cur === undefined ? undefined : chat.tabs.get(chat.cur);
  const tail = [...(chat?.notes.splice(0) ?? []), ...(open?.dialog !== undefined ? [`A dialog is open: "${open.dialog}". Use dialog first.`] : [])].join('\n');
  if (!tail) return r;
  return typeof r === 'string' ? `${r}\n${tail}` : { ...r, text: `${r.text}\n${tail}` };
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'browser',
      description: 'Use a web browser with its own saved logins. Open pages that need JavaScript, keep several tabs, read a page as text or as numbered elements (snapshot), click, type, press keys, take a screenshot. Only http and https addresses.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ACTIONS, description: 'open: go to url in the current tab. tabs: list. tab: switch to id. new_tab: a new tab, with url if given. close_tab: id or the current one. back. screenshot: full for the whole page. read: the page text. snapshot: the page as text with numbered elements; use the numbers as ref. click: ref, or x and y. type: text into ref (or the focused element); submit presses Enter. key: keys like Enter or ctrl+a. scroll: direction, amount. select: value in the select box ref. wait: text or seconds. dialog: accept or dismiss an alert, confirm or prompt.' },
          url: { type: 'string', description: 'The http or https address, for open and new_tab.' },
          id: { type: 'integer', description: 'A tab number from tabs.' },
          full: { type: 'boolean', description: 'For screenshot: the whole page, not only what shows.' },
          question: { type: 'string', description: 'For read: a question to answer from the page; a long page is then read for you.' },
          ref: { type: 'integer', description: 'An element number from snapshot.' },
          x: { type: 'number', description: 'For click: pixels from the left of the page view.' },
          y: { type: 'number', description: 'For click: pixels from the top of the page view.' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double: { type: 'boolean', description: 'For click: a double click.' },
          text: { type: 'string', description: 'For type: the text. For wait: text to wait for. For dialog: the answer to a prompt.' },
          submit: { type: 'boolean', description: 'For type: press Enter after.' },
          keys: { type: 'string', description: 'For key: one or more keys, for example Enter, ctrl+a, or Tab Tab Enter.' },
          direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
          amount: { type: 'number', description: 'For scroll: pixels (600 if not given).' },
          value: { type: 'string', description: 'For select: the option value or its text.' },
          seconds: { type: 'number', description: 'For wait: how long (with text: the longest to wait).' },
          accept: { type: 'boolean', description: 'For dialog: true to accept (the default), false to dismiss.' },
          capture_after: { type: 'boolean', description: 'Add a screenshot to the answer of click, type, key, scroll or select.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      words: 'Browser {action} {url}',
    },
    // One card per site per chat: the host of the address being opened, or of the page the chat is on (`chat` is the asking chat; without it the card asks each time).
    askKey: (input, chat) => {
      if (opensUrl(input)) return hostOf(input.url);
      if (!ACTING.has(str(input.action)) || !chat) return undefined;
      const c = live.get(chat.sessionId);
      const t = c?.cur === undefined ? undefined : c.tabs.get(c.cur);
      return t ? hostOf(t.url) : undefined;
    },
    quiet: (input) => QUIET.has(str(input.action)) || (input.action === 'new_tab' && !str(input.url)),
    run,
  });
}
