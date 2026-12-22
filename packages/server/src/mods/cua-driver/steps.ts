// The input of the `computer` tool: checked once, then the card and the driver are both made from the same checked value. No I/O.
// The driver's field names are from `cua-driver describe <tool>` (0.76.3).
import { showText } from '@reins/core';

export const ACTIONS = ['windows', 'read', 'zoom', 'open', 'do'] as const;
export const TOOLS = ['click', 'double_click', 'right_click', 'set_value', 'type_text', 'press_key', 'hotkey', 'scroll', 'drag', 'wait_for', 'expect'] as const;
const MAX_STEPS = 20;
const MAX_CARD = 1000; // Discord cuts a card at 1,200
const MAX_TITLE = 100;
const TOO_LONG = 'Too much for one card (1,000 characters). Send fewer steps, or split a long type_text.';

export interface Point { x: number; y: number }
export type Tool = (typeof TOOLS)[number];
export interface Step {
  tool: Tool; role?: string; name?: string; nth?: number; x?: number; y?: number; zoomed?: boolean; value?: string; text?: string; key?: string; keys?: string[];
  direction?: string; amount?: number; from?: Point; to?: Point; gone?: boolean; value_contains?: string; enabled?: boolean; selected?: boolean;
}
export type Call =
  | { action: 'windows' }
  | { action: 'read'; window: number; query?: string; image: boolean }
  | { action: 'zoom'; window: number; box: [number, number, number, number] }
  | { action: 'open'; app: string }
  | { action: 'do'; window: number; steps: Step[]; foreground: boolean };

const TOP: Record<string, string[]> = { windows: [], read: ['window', 'query', 'image'], zoom: ['window', 'box'], open: ['app'], do: ['window', 'steps', 'foreground'] };

const AT = ['role', 'name', 'nth', 'x', 'y'];
const CHECK = ['role', 'name', 'text', 'gone'];
const FIELDS: Record<Tool, string[]> = {
  click: [...AT, 'zoomed'], double_click: [...AT, 'zoomed'], right_click: [...AT, 'zoomed'],
  set_value: ['role', 'name', 'nth', 'value'], type_text: [...AT, 'text'], press_key: [...AT, 'key'], hotkey: [...AT, 'keys'], scroll: [...AT, 'direction', 'amount'],
  drag: ['from', 'to', 'zoomed'], wait_for: CHECK, expect: [...CHECK, 'value', 'value_contains', 'enabled', 'selected'],
};

const bad = (words: string): never => { throw new Error(words); };
const obj = (v: unknown, what: string): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(`${what} is not an object.`));
const str = (v: unknown, what: string): string => (typeof v === 'string' ? v : bad(`${what} is a text.`));
const full = (v: unknown, what: string): string => str(v, what) || bad(`${what} is empty.`);
const num = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : bad(`${what} is a number.`));
const int = (v: unknown, what: string, min: number): number => (Number.isInteger(v) && (v as number) >= min ? (v as number) : bad(`${what} is a whole number, ${min} or more.`));
const bool = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : bad(`${what} is true or false.`));
const windowId = (v: unknown): number => int(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v, 'window (an id from windows)', 1);
const only = (o: Record<string, unknown>, allowed: string[], what: string) => {
  const odd = Object.keys(o).find((k) => !allowed.includes(k));
  if (odd !== undefined) bad(`${what} takes no "${showText(odd.slice(0, 40))}".`);
};
const point = (v: unknown, what: string): Point => {
  const o = obj(v, what);
  only(o, ['x', 'y'], what);
  return { x: num(o.x, `${what}.x`), y: num(o.y, `${what}.y`) };
};

function step(v: unknown, i: number): Step {
  const o = obj(v, `Step ${i + 1}`);
  const tool = o.tool as Tool;
  if (!TOOLS.includes(tool)) bad(`Step ${i + 1}: there is no step "${showText(String(o.tool).slice(0, 40))}". Use ${TOOLS.join(', ')}.`);
  const where = `Step ${i + 1} (${tool})`;
  only(o, ['tool', ...FIELDS[tool]], where);
  const s: Step = { tool };
  for (const k of ['role', 'name'] as const) if (o[k] !== undefined) s[k] = full(o[k], `${where}: ${k}`);
  for (const k of ['value', 'value_contains'] as const) if (o[k] !== undefined) s[k] = str(o[k], `${where}: ${k}`);
  for (const k of ['zoomed', 'gone', 'enabled', 'selected'] as const) if (o[k] !== undefined) s[k] = bool(o[k], `${where}: ${k}`);
  if (o.text !== undefined) s.text = full(o.text, `${where}: text`);
  if (o.nth !== undefined) s.nth = int(o.nth, `${where}: nth`, 0);
  if (o.amount !== undefined) s.amount = int(o.amount, `${where}: amount`, 1);
  if ((o.x === undefined) !== (o.y === undefined)) bad(`${where}: give both x and y.`);
  if (o.x !== undefined) { s.x = num(o.x, `${where}: x`); s.y = num(o.y, `${where}: y`); }
  const named = s.role !== undefined || s.name !== undefined;
  if (named && s.x !== undefined) bad(`${where}: target by role and name, or by x and y, not both.`);
  if (s.nth !== undefined && !named) bad(`${where}: nth goes with role or name.`);
  switch (tool) {
    case 'click': case 'double_click': case 'right_click': if (!named && s.x === undefined) bad(`${where}: say what to click: role and name, or x and y.`); break;
    case 'set_value': if (!named || s.value === undefined) bad(`${where}: needs a role or name, and a value.`); break;
    case 'type_text': if (s.text === undefined) bad(`${where}: needs text.`); break;
    case 'press_key': s.key = full(o.key, `${where}: key`); break;
    case 'hotkey': s.keys = Array.isArray(o.keys) && o.keys.length ? o.keys.map((k) => full(k, `${where}: keys`)) : bad(`${where}: keys is a list, such as ["ctrl","s"].`); break;
    case 'scroll': s.direction = ['up', 'down', 'left', 'right'].includes(o.direction as string) ? (o.direction as string) : bad(`${where}: direction is up, down, left or right.`); break;
    case 'drag': s.from = point(o.from, `${where}: from`); s.to = point(o.to, `${where}: to`); break;
    default: if (!named && s.text === undefined) bad(`${where}: needs a role, name or text to look for.`);
  }
  return s;
}

/** The checked call, or a throw with words the agent reads. */
export function parse(input: Record<string, unknown>): Call {
  const action = input.action as Call['action'];
  if (!ACTIONS.includes(action)) bad(`Say what to do: ${ACTIONS.join(', ')}.`);
  only(input, ['action', ...TOP[action]!], action);
  switch (action) {
    case 'windows': return { action };
    case 'read': return { action, window: windowId(input.window), ...(input.query ? { query: str(input.query, 'query') } : {}), image: input.image === undefined ? true : bool(input.image, 'image') };
    case 'zoom': {
      const b = input.box;
      if (!Array.isArray(b) || b.length !== 4) bad('box is [x1, y1, x2, y2].');
      return { action, window: windowId(input.window), box: (b as unknown[]).map((n) => num(n, 'box')) as [number, number, number, number] };
    }
    case 'open': return { action, app: full(input.app, 'app') };
    default: {
      const list = input.steps;
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_STEPS) bad(`steps is a list of 1 to ${MAX_STEPS} steps.`);
      return { action, window: windowId(input.window), steps: (list as unknown[]).map(step), foreground: input.foreground === undefined ? false : bool(input.foreground, 'foreground') };
    }
  }
}

/** Every text that would be typed or run: each alone, and all of them joined in order, so a key cannot be split over steps. */
export function typed(call: Call): string[] {
  if (call.action === 'open') return [call.app];
  if (call.action !== 'do') return [];
  const list = call.steps.flatMap((s) => [s.text !== undefined && s.tool === 'type_text' ? s.text : undefined, s.value !== undefined && s.tool === 'set_value' ? s.value : undefined, s.key, s.keys?.at(-1)])
    .filter((t): t is string => t !== undefined);
  return [...list, list.join('')];
}

const q = (s: string) => `"${showText(s)}"`;
/** `button "OK"`, `"OK" (number 2)`, `at 3,4`. */
function target(s: Step): string {
  if (s.x !== undefined) return `at ${s.x},${s.y}${s.zoomed ? ' in the zoomed picture' : ''}`;
  return [s.role === undefined ? '' : showText(s.role), s.name === undefined ? '' : q(s.name), s.nth === undefined ? '' : `(number ${s.nth + 1})`].filter(Boolean).join(' ');
}
/** What a wait_for or expect looks for. */
function sought(s: Step): string {
  const who = target(s);
  const thing = s.text === undefined ? who : who ? `${who} with text ${q(s.text)}` : `text ${q(s.text)}`;
  return [`${thing} is ${s.gone ? 'gone' : 'there'}`,
    s.value === undefined ? '' : `with value ${q(s.value)}`,
    s.value_contains === undefined ? '' : `with a value that holds ${q(s.value_contains)}`,
    s.enabled === undefined ? '' : s.enabled ? 'enabled' : 'not enabled',
    s.selected === undefined ? '' : s.selected ? 'selected' : 'not selected',
  ].filter(Boolean).join(', ');
}
function line(s: Step): string {
  const t = target(s);
  const on = (word: string) => (t ? ` ${s.x !== undefined ? '' : `${word} `}${t}` : '');
  switch (s.tool) {
    case 'click': return `Click ${t}`;
    case 'double_click': return `Double click ${t}`;
    case 'right_click': return `Right click ${t}`;
    case 'set_value': return `Set ${t} to ${q(s.value!)}`;
    case 'type_text': return `Type ${q(s.text!)}${on('into')}`;
    case 'press_key': return `Press ${showText(s.key!)}${on('in')}`;
    case 'hotkey': return `Press ${showText(s.keys!.join('+'))}${on('in')}`;
    case 'scroll': return `Scroll ${s.direction}${s.amount === undefined ? '' : ` by ${s.amount}`}${on('on')}`;
    case 'drag': return `Drag from ${s.from!.x},${s.from!.y} to ${s.to!.x},${s.to!.y}${s.zoomed ? ' in the zoomed picture' : ''}`;
    case 'wait_for': return `Wait until ${sought(s)}`;
    default: return `Check that ${sought(s)}`;
  }
}

/** The card of `do` and `open`. `title` is the window's, which another program wrote. Throws when it is too long to show whole. */
export function words(call: Call, title = ''): string {
  let text = '';
  title = title.replace(/[^\S\r\n\t]+/g, ' '); // a run of wide spaces would push the rest to what looks like a new line
  if (call.action === 'open') text = `Open the app ${q(call.app)}`;
  if (call.action === 'do') {
    const where = title ? q(title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE)}...` : title) : `window ${call.window}`;
    text = [`In ${where}, ${call.foreground ? 'with your real mouse and keys' : 'in the background'}:`, ...call.steps.map((s, i) => `${i + 1}. ${line(s)}`)].join('\n');
  }
  return text.length > MAX_CARD ? bad(TOO_LONG) : text;
}

function sent(s: Step): Record<string, unknown> {
  const { tool, zoomed, from, to, ...rest } = s;
  if (tool === 'wait_for') return { wait_for: rest };
  if (tool === 'expect') return { expect: [rest] };
  return {
    tool,
    args: {
      ...rest,
      ...(from ? { from_x: from.x, from_y: from.y, to_x: to!.x, to_y: to!.y } : {}),
      ...(zoomed ? { from_zoom: true } : {}),
      ...(tool === 'type_text' ? { literal: true } : {}), // else the driver drops some trailing tags, and types other than the card says
    },
  };
}

/** The driver tool and its arguments. `foreground_fallback` is never sent: the driver would take the real mouse without the card saying so. */
export function toDriver(call: Call, window?: { pid: number }): { tool: string; args: Record<string, unknown> } {
  switch (call.action) {
    case 'windows': return { tool: 'list_windows', args: {} };
    case 'read': return { tool: 'get_window_state', args: { pid: window!.pid, window_id: call.window, ...(call.query ? { query: call.query } : {}), max_elements: 300 } };
    case 'zoom': { const [x1, y1, x2, y2] = call.box; return { tool: 'zoom', args: { pid: window!.pid, window_id: call.window, x1, y1, x2, y2 } }; }
    case 'open': return { tool: 'launch_app', args: { name: call.app } };
    default: return {
      tool: 'run_steps',
      // `observe` asks for what changed against the last read, which only matches a read with the same max_elements
      args: { pid: window!.pid, window_id: call.window, delivery_mode: call.foreground ? 'foreground' : 'background', steps: call.steps.map(sent), observe: { max_elements: 300 } },
    };
  }
}
