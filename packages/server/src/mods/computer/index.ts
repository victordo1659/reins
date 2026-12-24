// The computer mod (W33 D5): one tool, `computer`, on the helper process (helper.ts). Windows only; elsewhere it answers with the words.
import type { Media } from '@reins/core';
import type { ModApi, ToolRunCtx } from '../types.js';
import { toScreen, type ShotMap } from './coords.js';
import { createHelper, type Helper } from './helper.js';
import { FRAME_MS, glidePath } from './cursor.js';

const OFF = 'The computer tool works on Windows for now.';
const FENCED = 'The computer needs auto-approve or a person to say yes; this chat runs fenced.';
const CHANGED = 'The screen changed since the card; take a new screenshot.';
const ADMIN = "That window runs as admin, so Windows blocks Reins' input. Run it normally, or run Reins as admin.";
const SELF_ADMIN = 'Reins runs as admin, so it can drive admin windows too.';
const ESC = 'The user pressed Esc to take the computer back. Ask before you use it again.';
const BG_FOCUS = 'Focus brings a window in front of what the user is doing. Ask with delivery: "foreground" to use the real mouse and keys.';
const bgRefused = (title: string) => Object.assign(new Error(`Background input does not reach ${title}. Ask with delivery: "foreground" to use the real mouse.`), { code: 'background_unavailable' });
const HOLD_MS = 60_000;
const ESC_POLL_MS = 250;
const ACTIONS = ['screenshot', 'windows', 'focus', 'elements', 'click', 'drag', 'move', 'scroll', 'type', 'key', 'wait'];
const ACTING = new Set(['click', 'drag', 'move', 'scroll', 'type', 'key', 'focus']);
const QUIET = new Set(['screenshot', 'windows', 'elements', 'wait']);
const RESTORES = new Set(['click', 'drag', 'scroll']); // foreground: the user's pointer goes back after these (a move is meant to leave it there)

interface Win { hwnd: number; title: string; pid: number; process: string; x: number; y: number; w: number; h: number; admin: boolean }
interface El { index: number; name: string; type: string; invoke: boolean; value: string | null; x: number; y: number; w: number; h: number }
interface Pt { x: number; y: number }
interface Target { hwnd: number; title: string; pid: number; pt?: Pt }
/** Per chat: the last screenshot's map, the last elements (screen pixels), the window the card showed, and the hold. */
interface Chat { map: ShotMap; els?: { hwnd: number; list: El[] }; shown?: { hwnd: number; title: string }; release?: () => void; at?: Pt; timer?: ReturnType<typeof setTimeout>; poll?: ReturnType<typeof setInterval>; lock?: number }
type Out = string | { text: string; media: Media[] };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const pt = (v: unknown): Pt | undefined => {
  const o = v as { x?: unknown; y?: unknown } | null;
  return o && typeof o.x === 'number' && typeof o.y === 'number' ? { x: o.x, y: o.y } : undefined;
};
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok) => {
  const t = setTimeout(done, ms);
  signal.addEventListener('abort', done, { once: true });
  function done() { clearTimeout(t); signal.removeEventListener('abort', done); ok(); }
});

export default function activate(api: ModApi): void {
  let helper: Helper | undefined;
  let env: () => NodeJS.ProcessEnv = () => process.env;
  let said = false;
  const chats = new Map<string, Chat>();
  const cut = new WeakSet<Chat>();

  const chatOf = (ctx: ToolRunCtx): Chat => {
    let c = chats.get(ctx.sessionId);
    if (!c) {
      const mine: Chat = { map: { origin: { x: 0, y: 0 }, scale: 1 } };
      chats.set(ctx.sessionId, (c = mine));
      ctx.onClose(() => {
        freeHold(mine);
        if (chats.get(ctx.sessionId) === mine) chats.delete(ctx.sessionId);
        // The helper's pipes keep the process alive: the last chat to close ends it (`reins ask` hung after "Closing Reins" without this).
        if (chats.size === 0) { helper?.stop(); helper = undefined; said = false; }
      });
    }
    return c;
  };
  function freeHold(c: Chat) {
    clearTimeout(c.timer);
    clearInterval(c.poll);
    if (!c.release) return;
    c.release();
    c.release = undefined;
    c.at = undefined;
    helper?.call('hold', { on: false }).catch(() => {}); // the cursor goes and the Esc watch stops
  }
  /** Takes the computer for the chat (a second chat is refused with the words) and keeps it until 60 s after the last acting action. */
  async function holdFor(h: Helper, ctx: ToolRunCtx, c: Chat) {
    clearTimeout(c.timer);
    if (c.release) return;
    c.release = ctx.hold('computer', 'controlling the computer', () => { freeHold(c); helper?.stop(); ctx.stopChat(); });
    await h.call('hold', { on: true }, ctx.signal);
    // ponytail: a poll (the helper's reply lines carry ids only), so Esc between two actions waits up to this long; an Esc inside an action stops it at once
    c.poll = setInterval(() => void escCheck(h, ctx, c), ESC_POLL_MS);
    c.poll.unref?.();
  }
  /** Asks the helper if the user pressed Esc. If so: the action stops (the helper did it), the chat gets a Stop, and the lock holds until a new user message. */
  async function escCheck(h: Helper, ctx: ToolRunCtx, c: Chat): Promise<boolean> {
    const pressed = (await h.call('esc').catch((): Record<string, unknown> => ({}))).pressed === true;
    if (pressed) { c.lock = ctx.lastUserSeq(); freeHold(c); ctx.stopChat(); }
    return pressed;
  }
  const locked = (ctx: ToolRunCtx, c: Chat) => {
    if (c.lock === undefined) return;
    if (ctx.lastUserSeq() <= c.lock) throw new Error(ESC);
    c.lock = undefined;
  };
  /** The agent cursor glides to a screen point (and rings it on a click) before the action lands there. A failure here never stops the action. */
  async function cursor(h: Helper, ctx: ToolRunCtx, c: Chat, to: Pt, pulse: boolean) {
    if (ctx.setting('computer.cursor') === false) return;
    try {
      const m = c.at ? undefined : await h.call('mouse', {}, ctx.signal);
      const path = glidePath(c.at ?? { x: Number(m?.x), y: Number(m?.y) }, to);
      for (const [i, p] of path.entries()) {
        if (ctx.signal.aborted) return;
        await h.call('cursor', { ...p, pulse: pulse && i === path.length - 1 }, ctx.signal);
        if (i < path.length - 1) await sleep(FRAME_MS, ctx.signal);
      }
      c.at = to;
    } catch { /* the cursor is only a picture */ }
  }
  const arm = (c: Chat) => { c.timer = setTimeout(() => freeHold(c), HOLD_MS); c.timer.unref?.(); };

  const H = (ctx: ToolRunCtx): Helper => {
    env = ctx.env;
    return (helper ??= createHelper({ env: () => env() }));
  };
  const windows = async (h: Helper, ctx: ToolRunCtx) => (await h.call('windows', {}, ctx.signal)).windows as Win[];
  /** A window by handle or by a part of its title. */
  async function find(h: Helper, ctx: ToolRunCtx, which: unknown): Promise<Win> {
    const list = await windows(h, ctx);
    const w = typeof which === 'number' || /^\d+$/.test(str(which)) ? list.find((x) => x.hwnd === Number(which)) : list.find((x) => x.title.toLowerCase().includes(str(which).toLowerCase()));
    if (!w) throw new Error(`No window matches "${String(which)}". Use windows to list them.`);
    return w;
  }
  const front = async (h: Helper, ctx: ToolRunCtx): Promise<Win> => {
    const w = (await windows(h, ctx))[0];
    if (!w) throw new Error('No window is open.');
    return w;
  };

  /** The window an acting action lands on now, and the screen point when it has one. */
  async function targetOf(h: Helper, ctx: ToolRunCtx, c: Chat, input: Record<string, unknown>): Promise<Target> {
    const action = str(input.action);
    if (action === 'focus') { const w = await find(h, ctx, input.window); return { hwnd: w.hwnd, title: w.title, pid: w.pid }; }
    const fg = input.delivery === 'foreground';
    let p: Pt | undefined;
    let own: Win | undefined; // the window the element is from: the input goes there, so no other one may be on the card
    let press = false; // a control UI Automation presses, with no mouse
    if (input.element !== undefined) {
      const el = c.els?.list.find((e) => e.index === Number(input.element));
      if (!c.els || !el) throw new Error('No such element. Ask for the elements again.');
      p = { x: el.x + Math.round(el.w / 2), y: el.y + Math.round(el.h / 2) };
      press = action === 'click' && el.invoke;
      own = await find(h, ctx, c.els.hwnd);
      const named = input.window === undefined ? own : await find(h, ctx, input.window);
      if (named.hwnd !== own.hwnd) throw new Error(`Element ${el.index} is from "${own.title}", not from "${named.title}". Ask for the elements of "${named.title}" first, or leave window out.`);
    } else {
      const a = action === 'drag' ? pt(input.from) : pt(input);
      if (a) p = toScreen(c.map, a.x, a.y);
    }
    // Background: the named window (or the one the element came from) takes the input even when another one covers it; the real front window is not the aim.
    const scope = fg && !press ? undefined : own?.hwnd ?? input.window;
    if (scope !== undefined) { const w = own ?? (await find(h, ctx, scope)); return { hwnd: w.hwnd, title: w.title, pid: w.pid, ...(p ? { pt: p } : {}) }; }
    // Foreground: a click, drag or scroll lands in the window on top at its point; the real keys always go to the front window.
    const lands = (hwnd: number, title: string) => {
      if (own && own.hwnd !== hwnd) throw new Error(`Element ${String(input.element)} is in "${own.title}", but the input would land in "${title}". Bring "${own.title}" to the front first.`);
    };
    if (!p || (fg && (action === 'type' || action === 'key'))) {
      const w = await front(h, ctx);
      lands(w.hwnd, w.title);
      return { hwnd: w.hwnd, title: w.title, pid: w.pid, ...(p ? { pt: p } : {}) };
    }
    const at = await h.call('windowAt', { ...p }, ctx.signal);
    if (!at.hwnd) throw new Error('There is no window at that point.');
    lands(at.hwnd as number, str(at.title));
    return { hwnd: at.hwnd as number, title: str(at.title), pid: at.pid as number, pt: p };
  }

  const verb = (i: Record<string, unknown>): string => {
    const at = pt(i);
    switch (i.action) {
      case 'click': return `${i.double === true ? 'Double click' : 'Click'} ${i.element !== undefined ? `element ${String(i.element)}` : at ? `at ${at.x},${at.y}` : ''}`.trim();
      case 'drag': return `Drag from ${pt(i.from)?.x},${pt(i.from)?.y} to ${pt(i.to)?.x},${pt(i.to)?.y}`;
      case 'move': return `Move the pointer to ${at?.x},${at?.y}`;
      case 'scroll': return `Scroll by ${String(i.dy)} at ${at?.x},${at?.y}`;
      case 'type': return `Type "${str(i.text)}"`;
      case 'key': return `Press ${str(i.keys)}`;
      default: return 'Bring to the front';
    }
  };

  /** A screenshot of the window (or the whole screen), as media. `marks` draws the numbered controls. Keeps the map of it for the next coordinates. */
  async function shot(h: Helper, ctx: ToolRunCtx, c: Chat, win: Win | undefined, marks: boolean): Promise<Out> {
    const r = await h.call('screenshot', { ...(win ? { hwnd: win.hwnd } : {}), maxWidth: Number(ctx.setting('computer.maxWidth')) || 1366 }, ctx.signal);
    const map: ShotMap = { origin: { x: r.originX as number, y: r.originY as number }, scale: r.scale as number };
    let jpeg = r.jpeg as string;
    if (marks) {
      const list = await elementsOf(h, ctx, c, win ?? (await front(h, ctx)));
      const boxes = list.map((e) => ({ n: e.index, x: (e.x - map.origin.x) * map.scale, y: (e.y - map.origin.y) * map.scale, w: e.w * map.scale, h: e.h * map.scale }));
      jpeg = (await h.call('mark', { jpeg, boxes }, ctx.signal)).jpeg as string;
    }
    c.map = map;
    const text = `Screenshot ${r.width}x${r.height}. Its top-left is screen pixel ${map.origin.x},${map.origin.y} and it is scaled by ${map.scale.toFixed(3)}. Give x and y in this image's pixels.`;
    if (!ctx.accepts('image/jpeg')) return `${text}\nThis model cannot look at images.`;
    return { text, media: [await ctx.putMedia(Buffer.from(jpeg, 'base64'), 'screenshot.jpg')] };
  }

  async function elementsOf(h: Helper, ctx: ToolRunCtx, c: Chat, w: Win): Promise<El[]> {
    const r = await h.call('elements', { hwnd: w.hwnd, max: 300, ms: 3000 }, ctx.signal);
    const list = r.elements as El[];
    c.els = { hwnd: w.hwnd, list };
    if (r.cut === true) cut.add(c); else cut.delete(c);
    return list;
  }

  async function exec(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<Out> {
    const action = str(input.action);
    if (!ACTIONS.includes(action)) throw new Error(`Say what to do: ${ACTIONS.join(', ')}.`);
    if (process.platform !== 'win32') return OFF;
    const acting = ACTING.has(action);
    if (acting && ctx.fenced && ctx.setting('autoApprove') !== true) throw new Error(FENCED);
    if (action === 'type' && ctx.has(str(input.text))) throw new Error('That text holds a saved key, so it is not typed.');
    if (input.delivery !== undefined && input.delivery !== 'background' && input.delivery !== 'foreground') throw new Error('delivery is "background" or "foreground".');
    const fg = input.delivery === 'foreground';
    const h = H(ctx);
    const c = chatOf(ctx);
    locked(ctx, c);
    if (c.release && (await escCheck(h, ctx, c))) throw new Error(ESC);
    let note = '';
    if (!said) { said = true; if ((await h.call('ping', {}, ctx.signal)).selfAdmin === true) note = `${SELF_ADMIN}\n`; }

    if (action === 'windows') {
      const list = await windows(h, ctx);
      return note + list.map((w) => `${w.hwnd}  "${w.title}"  ${w.process}  (${w.x},${w.y},${w.w},${w.h})${w.admin ? '  admin' : ''}`).join('\n');
    }
    if (action === 'screenshot') {
      const win = input.window === undefined ? undefined : await find(h, ctx, input.window);
      const r = await shot(h, ctx, c, win, input.marks === true);
      return typeof r === 'string' ? note + r : { ...r, text: note + r.text };
    }
    if (action === 'elements') {
      const w = input.window === undefined ? await front(h, ctx) : await find(h, ctx, input.window);
      const list = await elementsOf(h, ctx, c, w);
      const m = c.map;
      const lines = list.map((e) => `[${e.index}] ${e.type} "${e.name}" (${Math.round((e.x - m.origin.x) * m.scale)},${Math.round((e.y - m.origin.y) * m.scale)},${Math.round(e.w * m.scale)},${Math.round(e.h * m.scale)})${e.value ? ` value="${e.value}"` : ''}`);
      return `${note}${w.title}\n${lines.join('\n')}${cut.has(c) ? '\nThe list was cut.' : ''}`;
    }
    if (action === 'wait') { await sleep((Number(input.seconds) || 1) * 1000, ctx.signal); return `${note}Waited.`; }

    // an acting action
    await holdFor(h, ctx, c);
    try {
      const t = await targetOf(h, ctx, c, input);
      const shown = c.shown;
      c.shown = undefined;
      if (shown && shown.hwnd !== t.hwnd) throw new Error(CHANGED);
      if ((await h.call('elevated', { pid: t.pid }, ctx.signal)).blocked === true) throw new Error(ADMIN);
      const el = input.element === undefined ? undefined : c.els?.list.find((e) => e.index === Number(input.element));
      // Background (the default) never touches the user's mouse, keys or front window: UI Automation, then posted messages, else a refusal.
      const via = async (to?: Pt, key?: string) => {
        const a = { hwnd: t.hwnd, ...(t.pt ?? {}), ...(to ? { x2: to.x, y2: to.y } : {}), ...(el && c.els ? { index: el.index, ehwnd: c.els.hwnd } : {}), button: str(input.button) || 'left', double: input.double === true, dy: Number(input.dy) || 0, text: str(input.text), keys: key ?? str(input.keys) };
        for (const op of ['uia', 'post']) if ((await h.call(op, { kind: action, ...a }, ctx.signal)).done === true) return;
        throw bgRefused(t.title);
      };
      // Foreground: the user's pointer goes back where it was after a click, drag or scroll.
      const was = fg && RESTORES.has(action) ? await h.call('mouse', {}, ctx.signal) : undefined;
      try {
        switch (action) {
          case 'focus':
            if (!fg) throw new Error(BG_FOCUS);
            if ((await h.call('focus', { hwnd: t.hwnd }, ctx.signal)).focused !== true) return `${note}Windows did not bring "${t.title}" to the front.`;
            break;
          case 'click':
            await cursor(h, ctx, c, t.pt!, true);
            if (el?.invoke) await h.call('invoke', { hwnd: c.els!.hwnd, index: el.index }, ctx.signal);
            else if (fg) await h.call('click', { ...t.pt!, button: str(input.button) || 'left', double: input.double === true }, ctx.signal);
            else await via();
            break;
          case 'drag': {
            const to = toScreen(c.map, pt(input.to)?.x ?? NaN, pt(input.to)?.y ?? NaN);
            await cursor(h, ctx, c, t.pt!, true);
            if (fg) await h.call('drag', { x: t.pt!.x, y: t.pt!.y, x2: to.x, y2: to.y }, ctx.signal); else await via(to);
            await cursor(h, ctx, c, to, false);
            break;
          }
          case 'move': await cursor(h, ctx, c, t.pt!, false); if (fg) await h.call('move', { ...t.pt! }, ctx.signal); else await via(); break;
          case 'scroll': await cursor(h, ctx, c, t.pt!, false); if (fg) await h.call('scroll', { ...t.pt!, dy: Number(input.dy) || 0 }, ctx.signal); else await via(); break;
          case 'type': if (fg) await h.call('type', { text: str(input.text) }, ctx.signal); else await via(); break;
          default:
            for (const k of str(input.keys).split(/\s+/).filter(Boolean)) {
              if (fg) await h.call('keys', { keys: k }, ctx.signal);
              else await via(undefined, k);
            }
        }
      } finally {
        if (was) await h.call('move', { x: was.x, y: was.y }).catch(() => {});
      }
      const done = `${note}${verb(input)} in "${t.title}".`;
      if (input.capture_after !== true) return done;
      const r = await shot(h, ctx, c, fg ? undefined : ({ hwnd: t.hwnd } as Win), false); // background: only the window, as PrintWindow sees it
      return typeof r === 'string' ? `${done}\n${r}` : { ...r, text: `${done}\n${r.text}` };
    } catch (e) {
      if ((await escCheck(h, ctx, c)) || c.lock !== undefined) throw new Error(ESC);
      throw e;
    } finally {
      if (c.release) arm(c);
    }
  }

  api.registerTool({
    spec: {
      name: 'computer',
      description: 'Look at and use the computer: screenshots, the open windows and their controls, mouse clicks, typing and keys. Windows only. Take a screenshot first; give x and y in the screenshot\'s pixels.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ACTIONS, description: 'screenshot: the screen, or one window. windows: list them. focus: bring a window to the front. elements: the controls of a window, numbered. click, drag, move, scroll, type, key: act. wait: seconds.' },
          window: { type: 'string', description: 'A window handle or part of its title (screenshot, focus, elements; also click, type, key in background). The front window if not given.' },
          delivery: { type: 'string', enum: ['background', 'foreground'], description: 'Acting actions. background (default) leaves the user\'s mouse, keys and front window alone, and is refused for apps that ignore it (games, browser pages, key chords like ctrl+s, focus). Ask foreground then: it uses the real mouse and keys.' },
          marks: { type: 'boolean', description: 'For screenshot: draw the control numbers on it.' },
          x: { type: 'number', description: 'Pixels from the left of the last screenshot.' },
          y: { type: 'number', description: 'Pixels from the top of the last screenshot.' },
          element: { type: 'integer', description: 'For click or type: a control number from elements.' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double: { type: 'boolean', description: 'For click: a double click.' },
          from: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: 'For drag: where it starts.' },
          to: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: 'For drag: where it ends.' },
          dy: { type: 'number', description: 'For scroll: notches, positive is down.' },
          text: { type: 'string', description: 'For type.' },
          keys: { type: 'string', description: 'For key: for example enter, ctrl+s, alt+tab, win+r. Several keys in turn are separated by a space.' },
          seconds: { type: 'number', description: 'For wait.' },
          capture_after: { type: 'boolean', description: 'Add a screenshot to the answer of an acting action.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      words: 'Computer {action}',
    },
    quiet: (input) => QUIET.has(str(input.action)),
    // The card shows the screen with the target ringed and its window outlined, and records the window; the run refuses if another one is there by then.
    async preview(input, ctx) {
      const action = str(input.action);
      if (process.platform !== 'win32' || !ACTING.has(action)) return undefined;
      const h = H(ctx);
      const c = chatOf(ctx);
      locked(ctx, c);
      const t = await targetOf(h, ctx, c, input);
      const w = (await windows(h, ctx)).find((x) => x.hwnd === t.hwnd);
      const r = await h.call('screenshot', { maxWidth: Number(ctx.setting('computer.maxWidth')) || 1366 }, ctx.signal);
      const ox = r.originX as number, oy = r.originY as number, s = r.scale as number;
      const at = t.pt ? { px: (t.pt.x - ox) * s, py: (t.pt.y - oy) * s } : {};
      const box = w ? { rx: (w.x - ox) * s, ry: (w.y - oy) * s, rw: w.w * s, rh: w.h * s } : {};
      const marked = await h.call('mark', { jpeg: r.jpeg, ...at, ...box }, ctx.signal);
      c.shown = { hwnd: t.hwnd, title: t.title };
      return { text: `${verb(input)} in "${t.title}".`, media: [await ctx.putMedia(Buffer.from(marked.jpeg as string, 'base64'), 'card.jpg')] };
    },
    run: exec,
  });
}
