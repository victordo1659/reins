// W54 T3: the cua-driver mod against a fake driver and a fake Esc watch. No window, mouse, key, cua-driver.exe, esc.ps1 or internet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { createHolds } from '../src/holds.js';
import { alive } from './helpers.js';
import activate from '../src/mods/cua-driver/index.js';
import { words } from '../src/mods/cua-driver/steps.js';

const FAKE = fileURLToPath(new URL('./fixtures/cua-fake.mjs', import.meta.url));
const MANIFEST = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/cua-driver/mod.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
const STOPPED = 'Stopped. Some steps may have run. Read the window again.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let dir: string, log: string, trigger: string;
let tools: ToolDef[];
let tool: ToolDef;
let holds: ReturnType<typeof createHolds>;
let closers: Map<string, Array<() => void>>;
let stops: string[];
const pids = new Set<number>();

function load(o: { esc?: string[]; timeoutMs?: number } = {}) {
  tools = [];
  activate({ home: dir, registerTool: (t: ToolDef) => { tools.push(t); return () => {}; } } as never, {
    ensure: async () => 'unused.exe',
    driver: { file: process.execPath, args: [FAKE, log] },
    esc: { file: process.execPath, args: o.esc ?? [FAKE, '--esc', trigger] },
    ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
  });
  tool = tools[0]!;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cua-'));
  log = path.join(dir, 'log.jsonl');
  trigger = path.join(dir, 'esc');
  holds = createHolds();
  closers = new Map();
  stops = [];
  load();
});
afterEach(async () => {
  for (const id of [...closers.keys()]) close(id);
  await sleep(100);
  for (const p of pids) { try { process.kill(p); } catch { /* gone */ } }
  pids.clear();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const close = (id: string) => { for (const f of closers.get(id)?.splice(0) ?? []) f(); closers.delete(id); };

interface CtxOpts { session?: string; signal?: AbortSignal; fenced?: boolean; auto?: boolean; saved?: string; seq?: { user: number }; images?: boolean; cursor?: boolean }
const ctxOf = (o: CtxOpts = {}): ToolRunCtx => {
  const id = o.session ?? 'c1';
  return {
    cwd: dir, sessionId: id, home: dir, fenced: o.fenced, signal: o.signal ?? new AbortController().signal,
    redact: (s: string) => s, has: (s: string) => !!o.saved && s.includes(o.saved),
    accepts: (m: string) => o.images !== false && m === 'image/png',
    putMedia: async (_b: Buffer, name: string) => ({ name }) as never,
    setting: (k: string) => ({ 'computer.maxWidth': 1000, 'computer.cursor': o.cursor ?? true, autoApprove: o.auto ?? false })[k],
    env: () => process.env, lastUserSeq: () => o.seq?.user ?? 1,
    onClose: (f: () => void) => { closers.set(id, [...(closers.get(id) ?? []), f]); },
    stopChat: () => { stops.push(id); },
    hold: (name: string, words: string, stop: () => void) => holds.hold(id, `chat ${id}`, name, words, stop),
  } as unknown as ToolRunCtx;
};

const run = async (input: Record<string, unknown>, ctx = ctxOf()) => {
  const r = await tool.run(input, ctx);
  return typeof r === 'string' ? r : r.text;
};
interface Line { start?: number; argv?: string[]; env?: Record<string, string>; call?: string; args?: any; step?: number; child?: number }
const lines = (): Line[] => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line) : []);
const calls = (name: string) => lines().filter((l) => l.call === name);
const steps = () => lines().filter((l) => l.step !== undefined).length;
const starts = () => lines().filter((l) => l.start !== undefined).map((l) => l.start!);
const until = async (f: () => boolean) => { for (let i = 0; i < 300 && !f(); i++) await sleep(20); expect(f()).toBe(true); };
/** `windows`, then the batch may name them. */
const look = async (ctx = ctxOf()) => { await run({ action: 'windows' }, ctx); return ctx; };
const click = (name = 'OK') => ({ tool: 'click', role: 'button', name });
const many = (n: number) => Array.from({ length: n }, () => click());
const doing = (stepList: unknown[], extra: Record<string, unknown> = {}) => ({ action: 'do', window: 101, steps: stepList, ...extra });
const card = async (input: Record<string, unknown>, ctx = ctxOf()) => (await tool.preview!(input, ctx))?.text;

describe('the tool', () => {
  it('is one `computer`, small, in an opt-in mod', () => {
    expect(tools.map((t) => t.spec.name)).toEqual(['computer']);
    const { name, description, schema } = tool.spec as { name: string; description: string; schema: unknown };
    expect(JSON.stringify({ name, description, input_schema: schema }).length / 4).toBeLessThanOrEqual(700);
    expect(MANIFEST).toMatchObject({ id: 'cua-driver', kind: 'tool', optIn: true, order: 112, label: 'Computer (Cua Driver)', provides: { tools: ['computer'] } });
  });

  it('tells the agent about dialog buttons and list rows', () => {
    const { description, schema } = tool.spec as unknown as { description: string; schema: { properties: { foreground: { description: string } } } };
    expect(description).toContain('A button that opens a dialog goes in its own do with foreground: true.');
    expect(description).toContain('A list row clicked by name may only look selected, and the app does not notice: click it by name to bring it into view, read again, then click it by x,y.');
    expect(schema.properties.foreground.description).toContain('dialog');
  });

  it('is quiet for looking and for what it can only refuse', () => {
    for (const i of [{ action: 'windows' }, { action: 'read', window: 1 }, { action: 'zoom', window: 1, box: [0, 0, 5, 5] }, { action: 'nope' }, doing([{ tool: 'kill_app' }])]) expect(tool.quiet!(i)).toBe(true);
    for (const i of [{ action: 'open', app: 'notepad' }, doing([click()])]) expect(tool.quiet!(i)).toBe(false);
    expect(tool.askKey).toBeUndefined();
  });
});

describe('the card and what is sent', () => {
  it('gives each step kind its line, and sends what the card shows', async () => {
    const ctx = await look();
    const input = doing([
      click('File'),
      { tool: 'double_click', name: 'doc', nth: 1 },
      { tool: 'right_click', x: 10, y: 20, zoomed: true },
      { tool: 'set_value', role: 'textfield', name: 'Email', value: 'a@b.c' },
      { tool: 'type_text', text: 'Hello' },
      { tool: 'press_key', key: 'return' },
      { tool: 'hotkey', keys: ['ctrl', 's'] },
      { tool: 'scroll', direction: 'down', amount: 3 },
      { tool: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } },
      { tool: 'wait_for', role: 'button', name: 'OK', gone: true },
      { tool: 'expect', text: 'Hello' },
      { tool: 'expect', role: 'edit', value: 'x', value_contains: 'y', enabled: false, selected: true },
    ]);
    expect(await card(input, ctx)).toBe(['', 'In "Untitled - Notepad", in the background:',
      '1. Click button "File"',
      '2. Double click "doc" (number 2)',
      '3. Right click at 10,20 in the zoomed picture',
      '4. Set textfield "Email" to "a@b.c"',
      '5. Type "Hello"',
      '6. Press return',
      '7. Press ctrl+s',
      '8. Scroll down by 3',
      '9. Drag from 1,2 to 3,4',
      '10. Wait until button "OK" is gone',
      '11. Check that text "Hello" is there',
      '12. Check that edit is there, with value "x", with a value that holds "y", not enabled, selected',
    ].join('\n'));
    await run({ action: 'zoom', window: 101, box: [0, 0, 50, 50] }, ctx); // a zoomed step needs this chat's zoom
    expect(await run(input, ctx)).toBe('all steps ok');
    expect(calls('run_steps')[0]!.args).toEqual({
      pid: 11, window_id: 101, delivery_mode: 'background', observe: { max_elements: 300 },
      steps: [
        { tool: 'click', args: { role: 'button', name: 'File' } },
        { tool: 'double_click', args: { name: 'doc', nth: 1 } },
        { tool: 'right_click', args: { x: 10, y: 20, from_zoom: true } },
        { tool: 'set_value', args: { role: 'textfield', name: 'Email', value: 'a@b.c' } },
        { tool: 'type_text', args: { text: 'Hello', literal: true } },
        { tool: 'press_key', args: { key: 'return' } },
        { tool: 'hotkey', args: { keys: ['ctrl', 's'] } },
        { tool: 'scroll', args: { direction: 'down', amount: 3 } },
        { tool: 'drag', args: { from_x: 1, from_y: 2, to_x: 3, to_y: 4 } },
        { wait_for: { role: 'button', name: 'OK', gone: true } },
        { expect: [{ text: 'Hello' }] },
        { expect: [{ role: 'edit', value: 'x', value_contains: 'y', enabled: false, selected: true }] },
      ],
    });
  }, 30_000);

  it('says real mouse and keys on the card, and never sends foreground_fallback', async () => {
    const ctx = await look();
    const input = doing([click()], { foreground: true });
    expect(await card(input, ctx)).toContain('In "Untitled - Notepad", with your real mouse and keys:');
    await run(input, ctx);
    expect(calls('run_steps')[0]!.args.delivery_mode).toBe('foreground');
    expect(JSON.stringify(calls('run_steps'))).not.toContain('foreground_fallback');
    await expect(run(doing([click()], { foreground_fallback: true }), ctx)).rejects.toThrow('foreground_fallback');
  }, 30_000);

  it('keeps two-line text and a faked title on one line each, and sends the original', async () => {
    const ctx = await look();
    const input = { action: 'do', window: 303, steps: [{ tool: 'type_text', text: 'one\ntwo\tthree' }] };
    expect((await card(input, ctx))!.split('\n')).toEqual(['', 'In "Evil\\n9. Click "OK"<U+202E>", in the background:', '1. Type "one\\ntwo\\tthree"']);
    await run(input, ctx);
    expect(calls('run_steps')[0]!.args.steps[0].args.text).toBe('one\ntwo\tthree');
  }, 30_000);

  it('opens an app with its own card', async () => {
    expect(await card({ action: 'open', app: 'notepad' })).toBe('\nOpen the app "notepad"');
    expect(await run({ action: 'open', app: 'notepad' })).toContain('opened notepad');
    expect(calls('launch_app')[0]!.args).toEqual({ name: 'notepad' });
    await run({ action: 'do', window: 404, steps: [click()] }); // a window `open` gave
    expect(calls('run_steps')[0]!.args).toMatchObject({ pid: 44, window_id: 404 });
  }, 30_000);
});

describe('refused with no call sent', () => {
  const cases: Array<[string, Record<string, unknown>, RegExp, CtxOpts?]> = [
    ['an unknown tool', doing([{ tool: 'kill_app' }]), /kill_app/],
    ['an unknown step field', doing([{ ...click(), force: true }]), /force/],
    ['an unknown field', doing([click()], { pid: 1 }), /pid/],
    ['21 steps', doing(many(21)), /1 to 20/],
    ['a long card', doing([{ tool: 'type_text', text: 'x'.repeat(1000) }]), /Too much for one card.*split a long type_text/],
    ['an unknown window', { action: 'do', window: 999, steps: [click()] }, /window/i],
    ['a read of an unknown window', { action: 'read', window: 999 }, /window/i],
    ['a saved key', doing([{ tool: 'type_text', text: 'my sk-secret-1 key' }]), /saved key/, { saved: 'sk-secret-1' }],
    ['a saved key as an app name', { action: 'open', app: 'sk-secret-1' }, /saved key/, { saved: 'sk-secret-1' }],
    ['a key split over two steps', doing([{ tool: 'type_text', text: 'sk-sec' }, click(), { tool: 'set_value', name: 'a', value: 'ret-1' }]), /saved key/, { saved: 'sk-secret-1' }],
    ['a key typed one press at a time', doing([...'sk-1'].map((key) => ({ tool: 'press_key', key }))), /saved key/, { saved: 'sk-1' }],
    ['a fenced chat', doing([click()]), /this chat runs fenced/, { fenced: true }],
    ['a fenced open', { action: 'open', app: 'notepad' }, /this chat runs fenced/, { fenced: true }],
  ];
  it.each(cases)('%s', async (_n, input, words, opts) => {
    const ctx = await look(ctxOf(opts));
    const before = lines().length;
    await expect(run(input, ctx)).rejects.toThrow(words);
    expect(lines().length).toBe(before);
    expect(holds.list()).toEqual([]);
  }, 30_000);

  it('a fenced chat can look, and with auto-approve on can act', async () => {
    const ctx = await look(ctxOf({ fenced: true, auto: true }));
    expect(await run(doing([click()]), ctx)).toBe('all steps ok');
  }, 30_000);
});

describe('reading', () => {
  it('lists windows one per line', async () => {
    const out = await run({ action: 'windows' });
    expect(out.split('\n')).toEqual(['101  "Untitled - Notepad"  fake', '202  "Calc"  fake', '303  "Evil\\n9. Click "OK"<U+202E>"  fake']);
  }, 30_000);

  it('sends the limits, gives the tree once with the picture, and leaves the picture out for a model that takes none', async () => {
    const ctx = await look();
    const r = (await tool.run({ action: 'read', window: 101, query: 'ok' }, ctx)) as { text: string; media: Array<{ name: string }> };
    expect(r.text).toBe('tree of 101');
    expect(r.media.map((m) => m.name)).toEqual(['window.png']);
    expect(calls('get_window_state')[0]!.args).toEqual({ pid: 11, window_id: 101, query: 'ok', max_elements: 300, max_image_dimension: 1000, include_screenshot: true });
    expect(await tool.run({ action: 'read', window: 101 }, ctxOf({ images: false }))).toBe('tree of 101');
    expect(calls('get_window_state')[1]!.args.include_screenshot).toBe(false);
    await tool.run({ action: 'zoom', window: 101, box: [1, 2, 30, 40] }, ctx);
    expect(calls('zoom')[0]!.args).toEqual({ pid: 11, window_id: 101, x1: 1, y1: 2, x2: 30, y2: 40 });
  }, 30_000);

  it('fails a read that has no text', async () => {
    const ctx = await look();
    await expect(run({ action: 'read', window: 101, query: 'notext' }, ctx)).rejects.toThrow('Cua Driver gave no text for this window.');
  }, 30_000);

  it('asks for a picture only for a model that takes PNG', async () => {
    const ctx = await look();
    await tool.run({ action: 'read', window: 101 }, { ...ctx, accepts: (m: string) => m === 'image/jpeg' } as ToolRunCtx);
    expect(calls('get_window_state')[0]!.args.include_screenshot).toBe(false);
  }, 30_000);

  it('keeps wide spaces in a title from looking like a new line', () => {
    const card = words({ action: 'do', window: 1, steps: [{ tool: 'click', name: 'OK' }], foreground: false }, ['Note', String.fromCharCode(0x3000, 0x3000, 0xa0, 0x2003), ' 9. Click "Pay"'].join(''));
    expect(card.split('\n')[0]).toBe('In "Note 9. Click "Pay"", in the background:');
  });

  it('gives the driver\'s words when a step fails', async () => {
    await expect(run(doing([{ tool: 'type_text', text: 'fail' }]), await look())).rejects.toThrow('step 1 failed: no such element');
  }, 30_000);
});

describe('a frozen app', () => {
  const ADVICE = '\nReins: the app is frozen by a dialog opened in the background. Close or confirm that dialog with an x,y click and foreground: true, and press buttons that open dialogs with foreground: true.';
  const MODAL = "The app's handler had not returned after 4s, which usually means it opened a modal dialog";

  it('gets one line of ours on a read that says elements=0', async () => {
    const ctx = await look();
    expect(await run({ action: 'read', window: 101, query: 'frozen' }, ctx)).toBe(`window 101 elements=0${ADVICE}`);
    expect(await run({ action: 'read', window: 101 }, ctx)).toBe('tree of 101');
  }, 30_000);

  it('gets it on a do that says the handler had not returned, also when refused', async () => {
    const ctx = await look();
    expect(await run(doing([{ tool: 'type_text', text: 'modal' }]), ctx)).toBe(MODAL + ADVICE);
    await expect(run(doing([{ tool: 'type_text', text: 'modal-fail' }]), ctx)).rejects.toThrow(MODAL + ADVICE);
  }, 30_000);
});

describe('the driver process', () => {
  it.each([[1, 33_000], [20, 90_000]])('gives a batch of %i steps %i ms', async (n, ms) => {
    const ctx = await look();
    const spy = vi.spyOn(globalThis, 'setTimeout');
    try {
      await run(doing(many(n)), ctx);
      const delays = spy.mock.calls.map((c) => c[1]);
      expect(delays).toContain(ms);
      if (ms < 90_000) expect(delays).not.toContain(90_000);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);

  it('gets the switches, and HOME and USERPROFILE stay', async () => {
    await run({ action: 'windows' });
    const s = lines()[0]!;
    expect(s.argv).toEqual(['mcp', '--direct']);
    const home = path.join(dir, 'tools', 'cua-driver-home');
    expect(s.env).toMatchObject({ DO_NOT_TRACK: '1', CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_UPDATE_CHECK: 'false', CUA_DRIVER_RS_HOME: home, CUA_DRIVER_TELEMETRY_HOME: home });
    expect(s.env!.HOME).toBe(process.env.HOME);
    expect(s.env!.USERPROFILE).toBe(process.env.USERPROFILE);
  }, 30_000);

  it('is started with --no-overlay when the cursor is off', async () => {
    await run({ action: 'windows' }, ctxOf({ cursor: false }));
    expect(lines()[0]!.argv).toEqual(['mcp', '--direct', '--no-overlay']);
  }, 30_000);

  it('dies by itself: plain words, and the next call starts it again', async () => {
    const ctx = await look();
    await expect(run(doing([{ tool: 'type_text', text: 'die' }]), ctx)).rejects.toThrow('Cua Driver stopped while working');
    expect(await run(doing([click()]), ctx)).toBe('all steps ok');
    expect(starts()).toHaveLength(2);
  }, 30_000);

  it('is ended when it does not answer in time', async () => {
    load({ timeoutMs: 5000 }); // long enough for the fake to start
    const ctx = await look();
    await expect(run(doing([{ tool: 'type_text', text: 'hang' }]), ctx)).rejects.toThrow('did not answer');
    await until(() => !alive(starts()[0]!));
  }, 30_000);

  it('ends when the last chat closes, and what it opened lives on', async () => {
    await run({ action: 'open', app: 'spawn' });
    const child = lines().find((l) => l.child)!.child!;
    pids.add(child);
    close('c1');
    await until(() => !alive(starts()[0]!));
    await sleep(300);
    expect(alive(child)).toBe(true);
  }, 30_000);
});

describe('stop', () => {
  /** Starts a long batch, waits for two steps, then `stop`; the step log must stop growing and the driver must be gone. */
  async function stopped(stop: (ac: AbortController) => void, seq = { user: 1 }) {
    const ac = new AbortController();
    const ctx = await look(ctxOf({ signal: ac.signal, seq }));
    await run({ action: 'open', app: 'spawn' }, ctx);
    const child = lines().find((l) => l.child)!.child!;
    pids.add(child);
    const batch = run(doing(many(20)), ctx);
    batch.catch(() => {});
    await until(() => steps() >= 2);
    stop(ac);
    await expect(batch).rejects.toThrow();
    await until(() => !alive(starts()[0]!));
    const at = steps();
    await sleep(600);
    expect(steps()).toBe(at);
    expect(at).toBeLessThan(20);
    expect(alive(child)).toBe(true); // what the driver opened survives
    expect(holds.list()).toEqual([]);
    return { ctx: ctxOf({ seq }), batch };
  }
  /** After a stop: the old window is refused with nothing sent, and after a read a new driver takes the batch. */
  async function again(ctx: ToolRunCtx) {
    const sent = calls('run_steps').length;
    await expect(run(doing([click()]), ctx)).rejects.toThrow(STOPPED);
    expect(calls('run_steps')).toHaveLength(sent);
    await run({ action: 'read', window: 101 }, ctx);
    expect(await run(doing([click()]), ctx)).toBe('all steps ok');
    expect(starts()).toHaveLength(2);
  }

  it('Stop ends the batch', async () => {
    const { ctx, batch } = await stopped((ac) => ac.abort());
    await expect(batch).rejects.toThrow(STOPPED);
    await again(ctx);
  }, 30_000);

  it('the tray Stop ends the batch and the chat', async () => {
    const { ctx } = await stopped(() => { holds.stop('computer'); });
    expect(stops).toEqual(['c1']);
    await again(ctx);
  }, 30_000);

  it('Esc ends the batch and locks the tool until the user writes again', async () => {
    const seq = { user: 5 };
    const { ctx } = await stopped(() => fs.writeFileSync(trigger, ''), seq);
    expect(stops).toEqual(['c1']);
    await expect(run({ action: 'windows' }, ctx)).rejects.toThrow('The user pressed Esc');
    await expect(run(doing([click()]), ctx)).rejects.toThrow('The user pressed Esc');
    seq.user = 9;
    await again(ctx);
  }, 30_000);

  it('a Stop in a chat that only reads does not touch the other chat\'s batch', async () => {
    const a = await look(ctxOf({ session: 'a' }));
    const ac = new AbortController();
    const b = await look(ctxOf({ session: 'b', signal: ac.signal }));
    const batch = run(doing(many(4)), a);
    await until(() => steps() >= 1);
    const read = run({ action: 'read', window: 101 }, b);
    read.catch(() => {});
    await sleep(50);
    ac.abort();
    await expect(read).rejects.toThrow();
    expect(await batch).toBe('all steps ok');
    expect(starts()).toHaveLength(1);
  }, 30_000);

  it('a second chat is refused while the first holds the computer', async () => {
    const a = await look(ctxOf({ session: 'a' }));
    const b = await look(ctxOf({ session: 'b' }));
    await run(doing([click()]), a);
    await expect(run(doing([click()]), b)).rejects.toThrow('Another chat (chat a) is using the computer now.');
    await expect(run({ action: 'open', app: 'calc' }, b)).rejects.toThrow('Another chat');
    expect(calls('run_steps')).toHaveLength(1);
  }, 30_000);

  /** A batch running in chat `a`, after it opened an app; `end` runs the closers, as closing a chat or stopping the server does. */
  async function closedMidBatch(end: () => void) {
    const a = await look(ctxOf({ session: 'a' }));
    await look(ctxOf({ session: 'b' }));
    await run({ action: 'open', app: 'spawn' }, a);
    const child = lines().find((l) => l.child)!.child!;
    pids.add(child);
    const batch = run(doing(many(20)), a);
    batch.catch(() => {});
    await until(() => steps() >= 2);
    end();
    await expect(batch).rejects.toThrow(STOPPED);
    await until(() => !alive(starts()[0]!));
    const at = steps();
    await sleep(600);
    expect(steps()).toBe(at);
    expect(at).toBeLessThan(20);
    expect(alive(child)).toBe(true); // what the driver opened survives
    expect(holds.list()).toEqual([]);
  }

  it('closing a chat in the middle of a batch ends it, and what was opened lives on', async () => {
    await closedMidBatch(() => close('a')); // chat b stays open
  }, 30_000);

  it('a normal server stop in the middle of a batch ends it, and what was opened lives on', async () => {
    await closedMidBatch(() => { for (const id of [...closers.keys()]) close(id); });
  }, 30_000);

  it('a zoomed step needs this chat\'s own zoom to be the last one on that window', async () => {
    const a = await look(ctxOf({ session: 'a' }));
    const b = await look(ctxOf({ session: 'b' }));
    const zoomed = doing([{ tool: 'click', x: 1, y: 2, zoomed: true }]);
    const zoom = (ctx: ToolRunCtx, window = 101) => run({ action: 'zoom', window, box: [0, 0, 50, 50] }, ctx);
    const refused = async () => {
      const sent = calls('run_steps').length;
      await expect(run(zoomed, a)).rejects.toThrow('Zoom this window again first');
      expect(calls('run_steps')).toHaveLength(sent);
    };
    await refused(); // never zoomed
    expect(holds.list()).toEqual([]);
    await zoom(a);
    expect(await run(zoomed, a)).toBe('all steps ok');
    await zoom(b);
    await refused(); // the other chat zoomed the same window
    expect(await run(doing([click()]), a)).toBe('all steps ok'); // a step that is not zoomed still goes
    await zoom(a);
    await zoom(b, 202); // another app's window
    expect(await run(zoomed, a)).toBe('all steps ok');
    await expect(run(doing([{ tool: 'type_text', text: 'die' }]), a)).rejects.toThrow('stopped while working');
    await refused(); // a new driver holds no zoom
  }, 30_000);

  it('does not act without a working Esc watch', async () => {
    load({ esc: ['-e', 'process.exit(1)'] });
    const ctx = await look();
    await expect(run(doing([click()]), ctx)).rejects.toThrow('Esc');
    await expect(run({ action: 'open', app: 'calc' }, ctx)).rejects.toThrow('Esc');
    expect(calls('run_steps')).toHaveLength(0);
    expect(calls('launch_app')).toHaveLength(0);
    expect(holds.list()).toEqual([]);
  }, 30_000);
});
