// W33 C5: background delivery is the default. A fake helper records the ops: no real input, no window.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';

const log = vi.hoisted(() => [] as Array<{ op: string; args: Record<string, unknown> }>);
const done = vi.hoisted(() => ({ uia: false, post: false }));
const WIN = { hwnd: 5, title: 'Notepad', pid: 9, process: 'notepad', x: 0, y: 0, w: 800, h: 600, admin: false };
vi.mock('../src/mods/computer/helper.js', () => ({
  createHelper: () => ({
    stop: () => {},
    call: async (op: string, args: Record<string, unknown> = {}) => {
      log.push({ op, args });
      switch (op) {
        case 'windows': return { windows: [WIN] };
        case 'windowAt': return { hwnd: 5, title: 'Notepad', pid: 9 };
        case 'elevated': return { blocked: false };
        case 'ping': return { selfAdmin: false };
        case 'mouse': return { x: 11, y: 22 };
        case 'esc': return { pressed: false };
        case 'uia': return { done: done.uia };
        case 'post': return { done: done.post };
        case 'focus': return { focused: true };
        default: return {};
      }
    },
  }),
}));
const { default: activate } = await import('../src/mods/computer/index.js');

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);

let seq = 0;
const ctx = (cursor = false): ToolRunCtx => ({
  cwd: os.tmpdir(), sessionId: `d${++seq}`, home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => false,
  setting: (k: string) => ({ 'computer.maxWidth': 1366, 'computer.cursor': cursor, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: () => {}, stopChat: () => {}, lastUserSeq: () => 0,
  hold: () => () => {},
}) as unknown as ToolRunCtx;
const run = (input: Record<string, unknown>, c = ctx()) => tool.run(input, c) as Promise<string>;
const ops = () => log.map((l) => l.op);
// every op that moves the real mouse, types on the real keyboard or changes the front window
const REAL = ['click', 'move', 'drag', 'scroll', 'type', 'keys', 'focus'];

beforeEach(() => { log.length = 0; done.uia = false; done.post = false; });

describe.skipIf(process.platform !== 'win32')('background delivery (the default)', () => {
  it('tries UI Automation, then a posted message, and never the real input ops', async () => {
    done.post = true;
    await run({ action: 'click', x: 40, y: 50 });
    expect(ops().filter((o) => o === 'uia' || o === 'post')).toEqual(['uia', 'post']);
    expect(ops().filter((o) => REAL.includes(o))).toEqual([]);
    expect(log.find((l) => l.op === 'uia')!.args).toMatchObject({ kind: 'click', hwnd: 5, x: 40, y: 50, button: 'left' });
  });

  it('stops at UI Automation when it worked', async () => {
    done.uia = true;
    await run({ action: 'click', x: 40, y: 50 });
    expect(ops()).toContain('uia');
    expect(ops()).not.toContain('post');
  });

  it('refuses in words, with a code, when neither path works, and does not fall back to the mouse', async () => {
    const e = await run({ action: 'click', x: 40, y: 50 }).catch((x: Error & { code?: string }) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toBe('Background input does not reach Notepad. Ask with delivery: "foreground" to use the real mouse.');
    expect((e as Error & { code?: string }).code).toBe('background_unavailable');
    expect(ops().filter((o) => REAL.includes(o))).toEqual([]);
  });

  it('types, presses keys, scrolls, drags and moves by the same order, one key at a time', async () => {
    done.post = true;
    await run({ action: 'type', text: 'hi' });
    await run({ action: 'key', keys: 'enter tab' });
    await run({ action: 'scroll', x: 5, y: 6, dy: 2 });
    await run({ action: 'drag', from: { x: 1, y: 2 }, to: { x: 30, y: 40 } });
    await run({ action: 'move', x: 7, y: 8 });
    const posts = log.filter((l) => l.op === 'post').map((l) => l.args.kind);
    expect(posts).toEqual(['type', 'key', 'key', 'scroll', 'drag', 'move']);
    expect(log.filter((l) => l.op === 'post' && l.args.kind === 'key').map((l) => l.args.keys)).toEqual(['enter', 'tab']);
    expect(ops().filter((o) => REAL.includes(o))).toEqual([]);
  });

  it('aims at the window it was given, not the front one', async () => {
    done.uia = true;
    await run({ action: 'type', text: 'x', window: '5' });
    expect(ops()).not.toContain('windowAt');
    expect(log.find((l) => l.op === 'uia')!.args.hwnd).toBe(5);
  });

  it('refuses focus, which is a front-window change', async () => {
    await expect(run({ action: 'focus', window: 'Notepad' })).rejects.toThrow('Ask with delivery: "foreground"');
    expect(ops()).not.toContain('focus');
  });

  it('draws the agent cursor and leaves the real pointer alone', async () => {
    done.uia = true;
    await run({ action: 'click', x: 40, y: 50 }, ctx(true));
    expect(ops()).toContain('cursor');
    expect(ops()).not.toContain('move');
  });

  it('takes only delivery background or foreground', async () => {
    await expect(run({ action: 'click', x: 1, y: 1, delivery: 'sideways' })).rejects.toThrow('delivery is "background" or "foreground"');
  });
});

describe.skipIf(process.platform !== 'win32')('foreground delivery', () => {
  it('uses the real input op, not UI Automation or posts, and puts the user\'s pointer back', async () => {
    await run({ action: 'click', x: 40, y: 50, delivery: 'foreground' });
    expect(ops()).toContain('click');
    expect(ops()).not.toContain('uia');
    expect(ops()).not.toContain('post');
    const last = log[log.length - 1]!;
    expect(last).toEqual({ op: 'move', args: { x: 11, y: 22 } }); // where the mouse was before
    expect(ops().indexOf('click')).toBeLessThan(ops().lastIndexOf('move'));
  });

  it('puts the pointer back after a drag and a scroll too, but a move stays where it was sent', async () => {
    await run({ action: 'scroll', x: 5, y: 6, dy: 1, delivery: 'foreground' });
    expect(log[log.length - 1]).toEqual({ op: 'move', args: { x: 11, y: 22 } });
    log.length = 0;
    await run({ action: 'move', x: 5, y: 6, delivery: 'foreground' });
    expect(log.filter((l) => l.op === 'move')).toEqual([{ op: 'move', args: { x: 5, y: 6 } }]);
  });

  it('brings a window to the front', async () => {
    expect(await run({ action: 'focus', window: 'Notepad', delivery: 'foreground' })).toContain('Bring to the front');
    expect(ops()).toContain('focus');
  });

  it('sends key chords through the real keyboard', async () => {
    await run({ action: 'key', keys: 'ctrl+s', delivery: 'foreground' });
    expect(log.filter((l) => l.op === 'keys').map((l) => l.args.keys)).toEqual(['ctrl+s']);
  });
});

describe('the spec', () => {
  it('names delivery and says background is the default', () => {
    const s = JSON.stringify(tool.spec);
    expect(s).toContain('delivery');
    expect(s).toMatch(/background \(default\)/);
    expect(s).toContain('foreground');
    console.log(`computer spec: ${s.length} chars, ${Math.ceil(s.length / 4)} tokens (chars/4)`);
  });
});
