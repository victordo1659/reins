// The card of a computer action names the window the action lands in. A fake helper with two windows records the ops: no real input, no window.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';

const log = vi.hoisted(() => [] as Array<{ op: string; args: Record<string, unknown> }>);
const at = vi.hoisted(() => ({ hwnd: 6 }));
vi.mock('../src/mods/computer/helper.js', () => {
  const win = (hwnd: number, title: string) => ({ hwnd, title, pid: hwnd, process: 'p', x: 0, y: 0, w: 800, h: 600, admin: false });
  const wins = [win(5, 'Notes'), win(6, 'Bank')];
  return {
    createHelper: () => ({
      stop: () => {},
      call: async (op: string, args: Record<string, unknown> = {}) => {
        log.push({ op, args });
        switch (op) {
          case 'windows': return { windows: wins };
          case 'windowAt': return wins.find((w) => w.hwnd === at.hwnd);
          case 'elements': return { elements: [{ index: 3, name: 'Send', type: 'Button', invoke: true, value: null, x: 10, y: 10, w: 20, h: 20 }, { index: 4, name: 'Text', type: 'Edit', invoke: false, value: null, x: 10, y: 40, w: 20, h: 20 }] };
          case 'screenshot': return { jpeg: '', originX: 0, originY: 0, scale: 1, width: 800, height: 600 };
          case 'mark': return { jpeg: '' };
          case 'mouse': return { x: 0, y: 0 };
          case 'uia': return { done: true };
          default: return {};
        }
      },
    }),
  };
});
const { default: activate } = await import('../src/mods/computer/index.js');

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);
let seq = 0;
const ctx = () => ({
  cwd: os.tmpdir(), sessionId: `w${++seq}`, home: os.tmpdir(), signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: () => false, putMedia: async () => ({}),
  setting: (k: string) => ({ 'computer.maxWidth': 1366, 'computer.cursor': false, autoApprove: true })[k],
  loaded: () => [], env: () => process.env, onClose: () => {}, stopChat: () => {}, lastUserSeq: () => 0, hold: () => () => {},
}) as unknown as ToolRunCtx;
const landed = () => log.filter((l) => ['invoke', 'uia', 'post', 'click', 'type'].includes(l.op));

beforeEach(() => { log.length = 0; at.hwnd = 6; });

describe.skipIf(process.platform !== 'win32')('an element and the window of the card', () => {
  const WORDS = 'Element 3 is from "Notes", not from "Bank". Ask for the elements of "Bank" first, or leave window out.';
  it('an element of one window with another window named gets no card and does not run', async () => {
    const c = ctx();
    await tool.run({ action: 'elements', window: '5' }, c);
    const input = { action: 'click', element: 3, window: '6' };
    await expect(tool.preview!(input, c)).rejects.toThrow(WORDS);
    await expect(tool.run(input, c)).rejects.toThrow(WORDS);
    await expect(tool.run({ action: 'type', element: 4, window: 'Bank', text: 'x' }, c)).rejects.toThrow('Element 4 is from "Notes"');
    expect(landed()).toEqual([]);
  });

  it('foreground: a control pressed without the mouse is named by its own window, also under another one', async () => {
    const c = ctx();
    await tool.run({ action: 'elements', window: '5' }, c);
    const input = { action: 'click', element: 3, delivery: 'foreground' };
    expect((await tool.preview!(input, c))?.text).toBe('Click element 3 in "Notes".');
    await tool.run(input, c);
    expect(landed()).toEqual([{ op: 'invoke', args: { hwnd: 5, index: 3 } }]);
  });

  it('foreground: the real keys go to the front window, so the card names that one', async () => {
    const c = ctx();
    await tool.run({ action: 'elements', window: '6' }, c); // Notes is in front
    const typed = { action: 'type', element: 4, text: 'x', delivery: 'foreground' };
    await expect(tool.preview!(typed, c)).rejects.toThrow('Element 4 is in "Bank", but the input would land in "Notes".');
    await expect(tool.run(typed, c)).rejects.toThrow('would land in "Notes"');
    expect(landed()).toEqual([]);
    expect((await tool.preview!({ action: 'type', x: 5, y: 5, text: 'x', delivery: 'foreground' }, c))?.text).toBe('Type "x" in "Notes".');
  });

  it('foreground: a window that covers the element is not clicked, and is not on the card', async () => {
    const c = ctx();
    await tool.run({ action: 'elements', window: '5' }, c);
    const input = { action: 'click', element: 4, delivery: 'foreground' };
    await expect(tool.preview!(input, c)).rejects.toThrow('Element 4 is in "Notes", but the input would land in "Bank". Bring "Notes" to the front first.');
    await expect(tool.run(input, c)).rejects.toThrow('would land in "Bank"');
    await expect(tool.run({ action: 'click', element: 3, window: '6', delivery: 'foreground' }, c)).rejects.toThrow(WORDS);
    expect(landed()).toEqual([]);
  });

  it('elements read again from another window after the card do not run under the old card', async () => {
    const c = ctx();
    await tool.run({ action: 'elements', window: '5' }, c);
    expect((await tool.preview!({ action: 'click', element: 3 }, c))?.text).toBe('Click element 3 in "Notes".');
    await tool.run({ action: 'elements', window: '6' }, c);
    await expect(tool.run({ action: 'click', element: 3 }, c)).rejects.toThrow('The screen changed since the card');
    expect(landed()).toEqual([]);
  });

  it('the right window works by number, by title and left out, in both deliveries', async () => {
    const c = ctx();
    at.hwnd = 5;
    await tool.run({ action: 'elements', window: '5' }, c);
    for (const more of [{}, { window: '5' }, { window: 'notes' }, { delivery: 'foreground' }, { window: '5', delivery: 'foreground' }]) {
      log.length = 0;
      const input = { action: 'click', element: 3, ...more };
      expect((await tool.preview!(input, c))?.text).toBe('Click element 3 in "Notes".');
      expect(await tool.run(input, c)).toBe('Click element 3 in "Notes".');
      expect(landed()).toEqual([{ op: 'invoke', args: { hwnd: 5, index: 3 } }]);
    }
  });
});
