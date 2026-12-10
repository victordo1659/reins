// W33 P2: the last chat to close ends the computer helper, or its pipes keep `reins ask` alive after "Closing Reins".
import { describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';

const made: Array<{ stopped: number }> = [];
vi.mock('../src/mods/computer/helper.js', () => ({
  createHelper: () => {
    const h = { stopped: 0 };
    made.push(h);
    return { call: async (op: string) => (op === 'windows' ? { windows: [] } : {}), stop: () => { h.stopped++; } };
  },
}));
const { default: activate } = await import('../src/mods/computer/index.js');

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);

describe.skipIf(process.platform !== 'win32')('the computer helper and a chat close', () => {
  it('stops when the last chat closes, and starts again for the next one', async () => {
    const closers: Array<() => void> = [];
    const ctx = (id: string) => ({ cwd: os.tmpdir(), sessionId: id, signal: new AbortController().signal, env: () => process.env, onClose: (f: () => void) => closers.push(f), hold: () => () => {}, setting: () => undefined, has: () => false }) as unknown as ToolRunCtx;
    await tool.run({ action: 'windows' }, ctx('a'));
    await tool.run({ action: 'windows' }, ctx('b'));
    expect(made).toHaveLength(1);
    closers[0]!();
    expect(made[0]!.stopped).toBe(0); // chat b is still open
    closers[1]!();
    expect(made[0]!.stopped).toBe(1);
    await tool.run({ action: 'windows' }, ctx('c'));
    expect(made).toHaveLength(2);
  });
});
