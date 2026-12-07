// The browser mod (W33 D4): one tool, `browser`. B1 has open, tabs, tab, new_tab, close_tab, back, screenshot and read.
import type { Media } from '@reins/core';
import type { ModApi, ToolRunCtx } from '../types.js';
import { checkedAddress } from '../fetch/net.js';
import { parse } from '../fetch/parse-worker.js';
import type { Cdp } from './cdp.js';
import { getBrowser, type Running } from './launch.js';

const LOAD_MS = 30_000;
const FENCED = 'The browser needs auto-approve or a person to say yes; this chat runs fenced.';
const ACTIONS = ['open', 'tabs', 'tab', 'new_tab', 'close_tab', 'back', 'screenshot', 'read'];
const QUIET = new Set(['tabs', 'tab', 'close_tab', 'back', 'screenshot', 'read']);

interface Tab { target: string; session: string }
interface Chat { tabs: Map<number, Tab>; cur?: number; next: number }

// Each chat's tabs live with the browser that made them: a new browser starts with none.
const chats = new WeakMap<Running, Map<string, Chat>>();
/** Chats whose browser went away: their next answer says so. */
const lost = new Set<string>();

const hostOf = (v: unknown): string | undefined => { try { return new URL(String(v)).host || undefined; } catch { return undefined; } };
const str = (v: unknown) => (typeof v === 'string' ? v : '');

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
  const id = chat.next++;
  chat.tabs.set(id, { target: targetId, session });
  chat.cur = id;
  return { target: targetId, session };
}

async function where(b: Running, tab: Tab): Promise<string> {
  const { targetInfo } = await b.cdp.send<{ targetInfo: { title: string; url: string } }>('Target.getTargetInfo', { targetId: tab.target });
  return `Page: ${targetInfo.title}\nURL: ${targetInfo.url}`;
}

async function go(b: Running, tab: Tab, url: string): Promise<string | undefined> {
  const done = loaded(b.cdp, tab.session);
  const r = await b.cdp.send<{ errorText?: string }>('Page.navigate', { url }, tab.session);
  if (r.errorText) return `The page did not load (${r.errorText}).`;
  await done;
  return undefined;
}

async function run(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string | { text: string; media: Media[] }> {
  const action = str(input.action);
  if (!ACTIONS.includes(action)) throw new Error(`Say what to do: ${ACTIONS.join(', ')}.`);
  const url = str(input.url);
  if (ctx.fenced && ctx.setting('autoApprove') !== true && (action === 'open' || (action === 'new_tab' && url))) throw new Error(FENCED);
  const target = url && (action === 'open' || action === 'new_tab') ? await gate(url, ctx) : '';
  if ((action === 'open') && !url) throw new Error('Say which address to open.');

  const b = await getBrowser(ctx);
  let all = chats.get(b);
  if (!all) {
    chats.set(b, (all = new Map()));
    b.onDown(() => { for (const k of all!.keys()) lost.add(k); });
  }
  let chat = all.get(ctx.sessionId);
  if (!chat) {
    all.set(ctx.sessionId, (chat = { tabs: new Map(), next: 1 }));
    const mine = chat;
    ctx.onClose(() => { for (const t of mine.tabs.values()) void b.cdp.send('Target.closeTarget', { targetId: t.target }).catch(() => {}); all!.delete(ctx.sessionId); });
  }
  const prefix = lost.delete(ctx.sessionId) ? 'The browser was restarted; your tabs are gone.\n' : '';
  const cur = (): Tab => {
    const t = chat!.cur === undefined ? undefined : chat!.tabs.get(chat!.cur);
    if (!t) throw new Error('No tab is open. Use open or new_tab first.');
    return t;
  };
  const tabNo = (): number => {
    const n = Number(input.id ?? chat!.cur);
    if (!chat!.tabs.has(n)) throw new Error(`There is no tab ${String(input.id ?? '')}. Use tabs to list them.`);
    return n;
  };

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
      const shot = await b.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 80, ...(input.full === true ? { captureBeyondViewport: true } : {}) }, tab.session);
      const text = `${prefix}${await where(b, tab)}`;
      if (!ctx.accepts('image/jpeg')) return `${text}\nA screenshot was taken, but this model cannot look at images.`;
      return { text, media: [await ctx.putMedia(Buffer.from(shot.data, 'base64'), 'screenshot.jpg')] };
    }
    default: { // read
      const tab = cur();
      const r = await b.cdp.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true }, tab.session);
      const here = await where(b, tab);
      const page = await parse('html', Buffer.from(r.result.value ?? ''), here.split('\nURL: ')[1] ?? 'about:blank', { timeoutMs: 30_000 });
      if ('error' in page) return `${prefix}${page.error}`;
      return `${prefix}${here}\n\n${page.markdown}`;
    }
  }
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'browser',
      description: 'Use a web browser with its own saved logins. Open pages that need JavaScript, keep several tabs, read a page as text, take a screenshot. Only http and https addresses.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ACTIONS, description: 'open: go to url in the current tab. tabs: list. tab: switch to id. new_tab: a new tab, with url if given. close_tab: id or the current one. back. screenshot: full for the whole page. read: the page text.' },
          url: { type: 'string', description: 'The http or https address, for open and new_tab.' },
          id: { type: 'integer', description: 'A tab number from tabs.' },
          full: { type: 'boolean', description: 'For screenshot: the whole page, not only what shows.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      words: 'Browser {action} {url}',
    },
    askKey: (input) => hostOf(input.url),
    quiet: (input) => QUIET.has(str(input.action)) || (input.action === 'new_tab' && !str(input.url)),
    run,
  });
}
