// The acting actions of the browser tool (W33 D4): snapshot, click, type, key, scroll, select, wait, dialog.
// Clicks and keys are real input events (Input.dispatch*), so pages that listen for pointerdown react as for a person.
import type { ToolRunCtx } from '../types.js';
import type { Cdp } from './cdp.js';
import { SNAPSHOT_JS } from './snapshot.js';

const LOAD_MS = 30_000;
const SETTLE_MS = 300; // after an input, how long to wait to see whether a page load starts

/** What an action needs of a tab. `dialog` is the text of a JavaScript dialog that is open; `wake` is told when one opens. */
export interface ActTab { cdp: Cdp; session: string; dialog?: string; wake: Array<() => void> }

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok) => {
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
  function done() { clearTimeout(t); ok(); }
});

async function ev<T>(t: ActTab, expression: string): Promise<T> {
  const r = await t.cdp.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true }, t.session);
  if (r.exceptionDetails) throw new Error(`The page said: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value as T;
}

const refOf = (input: Record<string, unknown>): number => {
  const n = Number(input.ref);
  if (!Number.isInteger(n) || n < 1) throw new Error('Say which element: ref is a number from snapshot.');
  return n;
};
const gone = (n: number) => new Error(`Element [${n}] is not on the page now. Use snapshot again.`);
const el = (n: number) => `document.querySelector('[data-reins-ref="${n}"]')`;

/** Lets `p` run, but answers early when a JavaScript dialog opens (the page is then stopped and `p` would wait for the person). */
async function guard(t: ActTab, p: Promise<unknown>): Promise<void> {
  p.catch(() => {});
  let w!: () => void;
  const opened = new Promise<void>((ok) => { w = ok; t.wake.push(ok); });
  try { await Promise.race([p, opened]); } finally { t.wake = t.wake.filter((f) => f !== w); }
}

/** Runs an input, then waits for the page load it started, if any (at most 30 s, then the page as it is). */
async function settle(t: ActTab, input: () => Promise<unknown>): Promise<void> {
  let started = false;
  let done = false;
  let wake = () => {};
  const offs = [
    t.cdp.on('Page.frameStartedLoading', (_p, s) => { if (s === t.session) { started = true; done = false; } }),
    t.cdp.on('Page.loadEventFired', (_p, s) => { if (s === t.session) { done = true; wake(); } }),
  ];
  try {
    await guard(t, input());
    await sleep(SETTLE_MS);
    if (started && !done && !t.dialog) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, LOAD_MS).unref(); });
  } finally { for (const o of offs) o(); }
}

export async function snapshot(t: ActTab): Promise<string> {
  return (await ev<string>(t, SNAPSHOT_JS)) || '(nothing to show on this page)';
}

export async function click(t: ActTab, input: Record<string, unknown>): Promise<string> {
  let x = Number(input.x);
  let y = Number(input.y);
  if (input.ref !== undefined) {
    const n = refOf(input);
    const p = await ev<{ x: number; y: number } | null>(t, `(() => { const e = ${el(n)}; if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!p) throw gone(n);
    ({ x, y } = p);
  } else if (!Number.isFinite(x) || !Number.isFinite(y) || input.x === undefined || input.y === undefined) throw new Error('Say which element (ref) or where (x and y).');
  const button = ['left', 'right', 'middle'].includes(str(input.button)) ? str(input.button) : 'left';
  const send = (type: string, o: Record<string, unknown> = {}) => t.cdp.send('Input.dispatchMouseEvent', { type, x, y, button, ...o }, t.session);
  await settle(t, async () => {
    await send('mouseMoved', { button: 'none' });
    for (let i = 1; i <= (input.double === true ? 2 : 1); i++) {
      await send('mousePressed', { clickCount: i });
      await send('mouseReleased', { clickCount: i });
    }
  });
  return `Clicked ${input.ref !== undefined ? `[${String(input.ref)}]` : `${x},${y}`}.`;
}

// name -> [key, windowsVirtualKeyCode]
const NAMED: Record<string, [string, number]> = {
  enter: ['Enter', 13], return: ['Enter', 13], tab: ['Tab', 9], escape: ['Escape', 27], esc: ['Escape', 27], backspace: ['Backspace', 8], delete: ['Delete', 46],
  space: [' ', 32], arrowup: ['ArrowUp', 38], up: ['ArrowUp', 38], arrowdown: ['ArrowDown', 40], down: ['ArrowDown', 40], arrowleft: ['ArrowLeft', 37], left: ['ArrowLeft', 37],
  arrowright: ['ArrowRight', 39], right: ['ArrowRight', 39], home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34],
};
const MODS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, win: 4, shift: 8 };

/** `Enter`, `ctrl+a`, `Tab Tab Enter`: each space-separated key is pressed and released. */
async function press(t: ActTab, keys: string): Promise<void> {
  for (const token of keys.split(/\s+/).filter(Boolean)) {
    const parts = token.length > 1 ? token.split('+') : [token];
    const name = parts.pop()!;
    let modifiers = 0;
    for (const m of parts) {
      if (!(m.toLowerCase() in MODS)) throw new Error(`I do not know the key "${m}".`);
      modifiers |= MODS[m.toLowerCase()]!;
    }
    const named = NAMED[name.toLowerCase()];
    if (!named && name.length !== 1) throw new Error(`I do not know the key "${name}".`);
    const [key, code] = named ?? [name, name.toUpperCase().charCodeAt(0)];
    const text = modifiers & 7 ? undefined : key === 'Enter' ? '\r' : key.length === 1 ? key : undefined;
    const base = { key, windowsVirtualKeyCode: code, modifiers, ...(/^[a-z]$/i.test(key) ? { code: `Key${key.toUpperCase()}` } : {}) };
    await t.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) }, t.session);
    await t.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, t.session);
  }
}

export async function key(t: ActTab, input: Record<string, unknown>): Promise<string> {
  const keys = str(input.keys).trim();
  if (!keys) throw new Error('Say which keys, for example Enter or ctrl+a.');
  await settle(t, () => press(t, keys));
  return `Pressed ${keys}.`;
}

export async function type(t: ActTab, input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string> {
  const text = str(input.text);
  if (!text && input.submit !== true) throw new Error('Say what to type.');
  if (text && ctx.has(text)) throw new Error('That text holds a saved key, so it is not typed.');
  if (input.ref !== undefined) {
    const n = refOf(input);
    const ok = await ev<boolean>(t, `(() => { const e = ${el(n)}; if (!e) return false; e.scrollIntoView({ block: 'center' }); e.focus(); try { const k = e.value.length; e.setSelectionRange(k, k); } catch {} return true; })()`);
    if (!ok) throw gone(n);
  }
  if (text) await t.cdp.send('Input.insertText', { text }, t.session);
  if (input.submit === true) await settle(t, () => press(t, 'Enter'));
  return `Typed ${text.length} characters${input.submit === true ? ' and pressed Enter' : ''}.`;
}

export async function scroll(t: ActTab, input: Record<string, unknown>): Promise<string> {
  const dir = str(input.direction) || 'down';
  const by = Number(input.amount) > 0 ? Number(input.amount) : 600;
  const d = { down: [0, by], up: [0, -by], right: [by, 0], left: [-by, 0] }[dir];
  if (!d) throw new Error('Scroll up, down, left or right.');
  const at = await ev<string>(t, `(() => { window.scrollBy(${d[0]}, ${d[1]}); return Math.round(scrollX) + ',' + Math.round(scrollY) + ' of ' + document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight; })()`);
  return `Scrolled ${dir} ${by}. Now at ${at}.`;
}

export async function select(t: ActTab, input: Record<string, unknown>): Promise<string> {
  const n = refOf(input);
  const want = JSON.stringify(str(input.value));
  const r = await ev<{ ok: boolean; options?: string[] } | null>(t, `(() => {
    const e = ${el(n)};
    if (!e) return null;
    if (e.tagName !== 'SELECT') return { ok: false, options: [] };
    const i = [...e.options].findIndex((o) => o.value === ${want} || o.text.trim() === ${want});
    if (i < 0) return { ok: false, options: [...e.options].map((o) => o.text.trim()) };
    e.selectedIndex = i;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`);
  if (!r) throw gone(n);
  if (!r.ok) throw new Error(r.options?.length ? `There is no option "${str(input.value)}". The options are: ${r.options.join(', ')}.` : `[${n}] is not a select box.`);
  return `Chose "${str(input.value)}" in [${n}].`;
}

export async function wait(t: ActTab, input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string> {
  const secs = Number(input.seconds);
  const text = str(input.text);
  if (!text) {
    if (!(secs > 0)) throw new Error('Say what to wait for: text, or seconds.');
    await sleep(secs * 1000, ctx.signal);
    return `Waited ${secs} s.`;
  }
  const end = Date.now() + (secs > 0 ? secs * 1000 : LOAD_MS);
  for (;;) {
    if (await ev<boolean>(t, `!!document.body && document.body.innerText.includes(${JSON.stringify(text)})`)) return `The text "${text}" is on the page.`;
    if (Date.now() >= end || ctx.signal.aborted) return `The text "${text}" did not show up.`;
    await sleep(250, ctx.signal);
  }
}

export async function dialog(t: ActTab, input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string> {
  if (t.dialog === undefined) throw new Error('No dialog is open.');
  if (str(input.text) && ctx.has(str(input.text))) throw new Error('That text holds a saved key, so it is not typed.');
  const accept = input.accept !== false;
  const was = t.dialog;
  await t.cdp.send('Page.handleJavaScriptDialog', { accept, ...(str(input.text) ? { promptText: str(input.text) } : {}) }, t.session);
  t.dialog = undefined;
  return `Dialog ${accept ? 'accepted' : 'dismissed'}: "${was}".`;
}
