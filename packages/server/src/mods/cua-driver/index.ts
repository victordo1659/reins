// The computer tool on Cua Driver (W54): one tool, `computer`, over `cua-driver.exe mcp --direct`. Off until added; while on it covers the built-in one.
// The driver is spawned directly and ended with `kill()`, which ends that one process: what it opened for the user lives on. A hard kill of the server
// ends a direct child too. It cannot be told to stop in the middle of a batch, so Stop, tray Stop and Esc end it.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { showText, type Media } from '@reins/core';
import { openClient, type Answer, type Client } from '../../mcp/client.js';
import { chooseShell } from '../../loop/shell.js';
import { spawnHeld, stopHeld } from '../../proc.js';
import type { ModApi, ToolRunCtx } from '../types.js';
import { ensureDriver } from './download.js';
import { ACTIONS, TOOLS, parse, toDriver, typed, words, type Call } from './steps.js';

const FENCED = 'The computer needs auto-approve or a person to say yes; this chat runs fenced.';
const ESC = 'The user pressed Esc to take the computer back. Ask before you use it again.';
const STOPPED = 'Stopped. Some steps may have run. Read the window again.';
const DIED = 'Cua Driver stopped while working. Some steps may have run. Read the window again.';
const ENDED = 'Cua Driver was stopped. Try again.';
const NO_WINDOW = 'That window id is not one this chat got. Use windows first.';
const HOLD_MS = 60_000;
const CALL_MS = 90_000; // a frozen app must not block every chat
const batchMs = (steps: number) => Math.min(CALL_MS, 30_000 + 3_000 * steps);
// The driver's words (0.76.3) for an app that a dialog, opened by a background press, has frozen.
const FROZEN = /\belements=0\b|handler had not returned/;
const THAW = 'Reins: the app is frozen by a dialog opened in the background. Close or confirm that dialog with an x,y click and foreground: true, and press buttons that open dialogs with foreground: true.';
const ESC_READY_MS = 15_000;
const ESC_SCRIPT = fileURLToPath(new URL('./esc.ps1', import.meta.url));

interface Prog { file: string; args: string[] }
/** For tests: fakes for what would reach the internet or the desktop. */
export interface Options { ensure?: typeof ensureDriver; driver?: Prog; esc?: Prog; timeoutMs?: number }
interface Win { pid: number; title: string; stale?: boolean }
/** Per chat: the windows it was given, the hold, the Esc lock, the acting calls in flight, and how often it was halted (a call that sees a new number was stopped). */
interface Chat { windows: Map<number, Win>; halts: number; busy: number; ctx?: ToolRunCtx; release?: () => void; timer?: ReturnType<typeof setTimeout>; lock?: number }
interface Driver { child: ChildProcess; ac: AbortController; client: Promise<Client> }
interface Watch { ready: Promise<void>; quit(): void }

// Module level: a mod reload runs `activate` again, and must not start a second driver or lose the Esc lock.
const chats = new Map<string, Chat>();
// The driver's zoom is shared by every chat, so a `zoomed` point is only sent when this chat's zoom was the last one.
// Kept by app (pid), which may be wider than the driver needs: it never lets another window's zoom through.
const zooms = new Map<number, { chat: Chat; window: number; ok: boolean }>();
let driver: Driver | undefined;
let watch: Watch | undefined;
let holder: Chat | undefined;

function endDriver(why = ENDED) {
  const d = driver;
  if (!d) return;
  driver = undefined;
  zooms.clear();
  d.child.kill(); // this process only, never its tree
  d.ac.abort(new Error(why));
  for (const s of [d.child.stdin, d.child.stdout, d.child.stderr]) s?.destroy(); // an app it opened may still hold the other ends
}

function startDriver(prog: Prog, env: NodeJS.ProcessEnv): Driver {
  const child = spawn(prog.file, prog.args,{ env, windowsHide: true, stdio: 'pipe' });
  const ac = new AbortController();
  const d: Driver = { child, ac, client: openClient(child as Parameters<typeof openClient>[0], ac.signal, { stopped: DIED }) };
  d.client.catch(() => { if (driver === d) endDriver(); });
  child.on('error', () => {});
  child.on('exit', () => {
    if (driver === d) { driver = undefined; zooms.clear(); }
    setTimeout(() => ac.abort(new Error(DIED)), 200).unref(); // for a pipe something else still holds, so `close` never comes
  });
  return (driver = d);
}

function freeHold(c: Chat) {
  clearTimeout(c.timer);
  if (holder === c) holder = undefined;
  c.release?.();
  c.release = undefined;
}

/** Stop, tray Stop and Esc: the driver ends at once, the chat must read again, and the computer is free. */
function halt(c: Chat) {
  c.halts++;
  for (const w of c.windows.values()) w.stale = true;
  endDriver();
  freeHold(c);
}

function onEsc() {
  const c = holder;
  if (!c?.ctx) return; // armed only while the computer is held
  const ctx = c.ctx;
  c.lock = ctx.lastUserSeq();
  halt(c);
  ctx.stopChat();
}

/** esc.ps1, under the holder. It stays until the last chat closes, because it takes seconds to start. */
function startWatch(prog: Prog | undefined, env: NodeJS.ProcessEnv): Watch {
  if (!prog) {
    const sh = chooseShell(process.platform, fs.existsSync, process.env.SystemRoot ?? 'C:\\Windows');
    if (process.platform !== 'win32' || !sh) throw new Error('The computer tool works on Windows (x64) for now.');
    prog = { file: sh.file, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ESC_SCRIPT] };
  }
  const h = spawnHeld(prog,{ cwd: path.dirname(ESC_SCRIPT), env });
  let cancel = () => {};
  let buf = '';
  let err = '';
  let up = false;
  const me: Watch = { ready: Promise.resolve(), quit: () => { if (watch === me) watch = undefined; h.child.stdin.end(); cancel = stopHeld(h, () => env); } };
  me.ready = new Promise<void>((ok, no) => {
    const timer = setTimeout(() => { no(new Error('it did not start in time')); me.quit(); }, ESC_READY_MS);
    h.child.stdout.setEncoding('utf8');
    h.child.stdout.on('data', (d: string) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line === 'ready') { up = true; clearTimeout(timer); ok(); }
        if (line === 'esc') onEsc();
      }
    });
    h.child.stderr.setEncoding('utf8');
    h.child.stderr.on('data', (d: string) => (err = (err + d).slice(-500)));
    h.child.stdin.on('error', () => {});
    h.child.on('error', () => {});
    h.child.on('close', () => {
      clearTimeout(timer);
      cancel();
      no(new Error(err.trim() || 'it ended'));
      if (watch !== me) return;
      watch = undefined;
      if (up && holder) halt(holder); // it died while armed: no Esc, no acting
    });
  });
  me.ready.catch(() => {});
  return me;
}

/** Waits for a shared promise; `signal` ends only this wait. */
function until<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((ok, no) => {
    const stop = () => no(new Error('Interrupted.'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    void p.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
  });
}

export default function activate(api: ModApi, o: Options = {}): void {
  const ensure = o.ensure ?? ensureDriver;
  const home = api.home;
  if (!o.ensure) ensure(home).catch(() => {}); // the download starts now; the first call waits for it, and tries again if it failed

  const chatOf = (ctx: ToolRunCtx): Chat => {
    let c = chats.get(ctx.sessionId);
    if (c) return c;
    const mine: Chat = (c = { windows: new Map(), halts: 0, busy: 0 });
    chats.set(ctx.sessionId, mine);
    ctx.onClose(() => {
      if (mine.busy) halt(mine); else freeHold(mine);
      if (chats.get(ctx.sessionId) === mine) chats.delete(ctx.sessionId);
      if (chats.size === 0) { endDriver(); watch?.quit(); }
    });
    return c;
  };

  /** One driver call. A halt of this chat while it waits or runs answers with the stop words. */
  async function drive(ctx: ToolRunCtx, c: Chat, was: number, tool: string, args: Record<string, unknown>, atSend?: () => void): Promise<Answer> {
    const check = () => {
      if (c.halts !== was) throw new Error(c.lock === undefined ? STOPPED : ESC);
      if (ctx.signal.aborted) throw new Error('Interrupted.');
    };
    check();
    const exe = driver ? '' : await ensure(home, ctx.signal);
    check();
    const env = { ...ctx.env() };
    const ours = path.join(home, 'tools', 'cua-driver-home');
    Object.assign(env, { DO_NOT_TRACK: '1', CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_UPDATE_CHECK: 'false', CUA_DRIVER_RS_HOME: ours, CUA_DRIVER_TELEMETRY_HOME: ours });
    const prog = o.driver ?? { file: exe, args: [] };
    const d = driver ?? startDriver({ file: prog.file, args: [...prog.args,'mcp', '--direct', ...(ctx.setting('computer.cursor') === false ? ['--no-overlay'] : [])] }, env);
    const ms = o.timeoutMs ?? (tool === 'run_steps' ? batchMs((args.steps as unknown[]).length) : CALL_MS);
    const slow = setTimeout(() => { if (driver === d) endDriver(`Cua Driver did not answer in ${Math.round(ms / 1000)} s and was stopped. Read the window again.`); }, ms);
    try {
      const client = await until(d.client, ctx.signal);
      check();
      atSend?.(); // nothing is awaited between this and the send
      const r = await client.call(tool, args, AbortSignal.any([ctx.signal, d.ac.signal]));
      check();
      return r;
    } catch (e) {
      check();
      throw e;
    } finally {
      clearTimeout(slow);
    }
  }

  const textOf = (r: Answer) => r.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
  /** The driver's text once (never its structured copy too), and its picture when this model takes it. */
  async function answer(ctx: ToolRunCtx, r: Answer, mayFreeze: boolean): Promise<string | { text: string; media: Media[] }> {
    let text = textOf(r);
    if (mayFreeze && FROZEN.test(text)) text += `\n${THAW}`;
    if (r.isError) throw new Error(text || 'Cua Driver refused it.');
    const media: Media[] = [];
    for (const b of r.content) {
      if (b.type !== 'image' || !b.data || !ctx.accepts(b.mimeType ?? '')) continue;
      media.push(await ctx.putMedia(Buffer.from(b.data, 'base64'), 'window.png')); // the store reads the type from the bytes
    }
    return media.length ? { text, media } : text;
  }
  const keep = (c: Chat, list: unknown) => {
    const seen = (Array.isArray(list) ? list : []) as Array<{ window_id?: number; pid?: number; title?: string; app_name?: string }>;
    for (const w of seen) if (typeof w.window_id === 'number' && typeof w.pid === 'number') c.windows.set(w.window_id, { pid: w.pid, title: w.title ?? '', stale: c.windows.get(w.window_id)?.stale ?? false });
    return seen;
  };

  /** The window a call names, from the ones this chat was given. */
  const windowOf = (c: Chat, call: Call): Win | undefined => {
    if (!('window' in call)) return undefined;
    const w = c.windows.get(call.window);
    if (call.action === 'do' && w?.stale) throw new Error(STOPPED);
    if (!w) throw new Error(NO_WINDOW);
    return w;
  };

  async function exec(input: Record<string, unknown>, ctx: ToolRunCtx): Promise<string | { text: string; media: Media[] }> {
    const call = parse(input);
    const c = chatOf(ctx);
    if (c.lock !== undefined) {
      if (ctx.lastUserSeq() <= c.lock) throw new Error(ESC);
      c.lock = undefined;
    }
    const acting = call.action === 'do' || call.action === 'open';
    if (acting && ctx.fenced && ctx.setting('autoApprove') !== true) throw new Error(FENCED);
    if (typed(call).some((t) => ctx.has(t))) throw new Error('That text holds a saved key, so it is not typed.');
    const win = windowOf(c, call);
    if (acting) words(call, win?.title); // too long for a card is refused with auto-approve too
    const zoomed = call.action === 'do' && call.steps.some((s) => s.zoomed);
    const ownZoom = () => {
      if (!zoomed) return;
      const z = zooms.get(win!.pid);
      if (!z?.ok || z.chat !== c || z.window !== call.window) throw new Error('Zoom this window again first: the last zoom of this app is not this chat\'s own zoom of it.');
    };
    ownZoom(); // before the hold is taken; again at the send, for a zoom that came in between
    const was = c.halts;
    // Only the chat that holds the computer ends the driver with its Stop; another one just stops waiting.
    const onStop = () => { if (c.release) halt(c); };
    if (ctx.signal.aborted) throw new Error('Interrupted.');
    ctx.signal.addEventListener('abort', onStop, { once: true });
    if (acting) c.busy++;
    try {
      const { tool, args } = toDriver(call, win);
      if (acting) {
        clearTimeout(c.timer);
        c.release ??= ctx.hold('computer', 'controlling the computer', () => { halt(c); ctx.stopChat(); });
        holder = c;
        c.ctx = ctx;
        try {
          watch ??= startWatch(o.esc, ctx.env());
          await until(watch.ready, ctx.signal);
        } catch (e) {
          if (c.halts !== was || ctx.signal.aborted) throw new Error(STOPPED);
          freeHold(c);
          throw new Error(`Reins could not start its Esc watch, so it does not act: ${(e as Error).message}`);
        }
      }
      if (call.action === 'read') args.include_screenshot = call.image && ctx.accepts('image/png');
      if (call.action === 'read') args.max_image_dimension = Number(ctx.setting('computer.maxWidth')) || 1366;
      let mine: { chat: Chat; window: number; ok: boolean } | undefined;
      const atSend = call.action === 'zoom' ? () => { zooms.set(win!.pid, (mine = { chat: c, window: call.window, ok: false })); } : ownZoom;
      const r = await drive(ctx, c, was, tool, args, atSend);
      if (mine && !r.isError) mine.ok = true;
      if (call.action === 'read' && !r.isError && !textOf(r)) throw new Error('Cua Driver gave no text for this window.');
      const out = await answer(ctx, r, call.action === 'read' || call.action === 'do');
      const found = (r.structuredContent ?? {}) as { windows?: unknown };
      if (call.action === 'windows') {
        const list = keep(c, found.windows).filter((w) => w.title);
        return list.length ? list.map((w) => `${w.window_id}  "${showText(w.title!)}"  ${showText(w.app_name ?? '')}`).join('\n') : out;
      }
      if (call.action === 'open') {
        const list = keep(c, found.windows);
        const ids = list.map((w) => `window ${w.window_id}  "${showText(w.title ?? '')}"`).join('\n');
        return `${typeof out === 'string' ? out : out.text}${ids ? `\n${ids}` : ''}`;
      }
      if (call.action === 'read') win!.stale = false;
      return out;
    } finally {
      ctx.signal.removeEventListener('abort', onStop);
      // 60 s after the last action; a read neither extends the hold nor starts a second timer
      if (acting && --c.busy === 0 && c.release) { clearTimeout(c.timer); c.timer = setTimeout(() => freeHold(c), HOLD_MS); c.timer.unref?.(); }
    }
  }

  api.registerTool({
    spec: {
      name: 'computer',
      description: 'See and use the apps on this computer. Use it only for app windows; for web pages use the browser tool.\n'
        + '1. windows, then read one window once. 2. Plan the whole job and send it as one do: steps run in order and stop at the first failure. Target by role and name from the read; x,y (pixels of that window\'s picture) only when there is no name. 3. End with an expect that proves the result. 4. For a small target, zoom first and use its x,y with zoomed: true. After a failure or a stop, read again before you act.\n'
        + 'Steps: click, double_click, right_click, set_value (value), type_text (text), press_key (key), hotkey (keys), scroll (direction, amount), drag (from, to), wait_for, expect (gone, value, value_contains, enabled, selected).\n'
        + 'A button that opens a dialog goes in its own do with foreground: true. A list row clicked by name may only look selected, and the app does not notice: click it by name to bring it into view, read again, then click it by x,y.\n'
        + 'One card holds 1000 characters: split a long type_text.',
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: [...ACTIONS] },
          window: { type: 'integer', description: 'Id from windows, read or open (read, zoom, do).' },
          query: { type: 'string', description: 'read: only controls that match.' },
          image: { type: 'boolean', description: 'read: false leaves the picture out.' },
          box: { type: 'array', items: { type: 'number' }, description: 'zoom: [x1,y1,x2,y2].' },
          app: { type: 'string', description: 'open: the app name.' },
          steps: { type: 'array', description: 'do: 1 to 20.', items: { type: 'object', properties: { tool: { type: 'string', enum: [...TOOLS] }, role: { type: 'string' }, name: { type: 'string' }, nth: { type: 'integer' } }, required: ['tool'] } },
          foreground: { type: 'boolean', description: 'do: use the real mouse and keys, only for a dialog or when the background fails.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      words: 'Computer {action}',
    },
    quiet: (input) => {
      try {
        const a = parse(input).action;
        return a !== 'do' && a !== 'open';
      } catch {
        return true; // it can only be refused
      }
    },
    // The card: the same checked steps that are sent. A throw leaves the card without them, and the run refuses.
    async preview(input, ctx) {
      const call = parse(input);
      if (call.action !== 'do' && call.action !== 'open') return undefined;
      return { text: `\n${words(call, windowOf(chatOf(ctx), call)?.title)}` };
    },
    run(input, ctx) {
      return exec(input, ctx);
    },
  });
}
