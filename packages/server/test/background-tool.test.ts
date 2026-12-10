// W33 J2: the tool reins_background (mod `background`): list and stop this chat's own items through ctx.background.
import { describe, expect, it } from 'vitest';
import activate from '../src/mods/background/index.js';
import type { BgChat, ModApi, ToolDef, ToolRunCtx } from '../src/mods/types.js';

function tool(): ToolDef {
  let def: ToolDef | undefined;
  activate({ registerTool: (t: ToolDef) => { def = t; } } as unknown as ModApi);
  return def!;
}
const item = (o: Partial<ReturnType<BgChat['list']>[number]> = {}) => ({ id: 'b1', kind: 'shell', name: 'npm run dev', state: 'running' as const, startedAt: Date.now() - 65_000, lastLine: 'ready on 3000', log: '/o/bg-b1.log', ...o });
const ctx = (bg?: Partial<BgChat>) => ({ background: bg } as unknown as ToolRunCtx);

describe('reins_background', () => {
  it('is read-only, with list and stop', () => {
    const t = tool();
    expect(t.spec.name).toBe('reins_background');
    expect(t.spec.readOnly).toBe(true);
    expect((t.spec.schema as { properties: { action: { enum: string[] } } }).properties.action.enum).toEqual(['list', 'stop']);
  });

  it('list says id, name, state, elapsed, last line and the log path', async () => {
    const out = await tool().run({ action: 'list' }, ctx({ list: () => [item(), item({ id: 'b2', name: 'build', state: 'ended', exit: 0, endedAt: Date.now(), startedAt: Date.now() - 3000, lastLine: '' })] }));
    expect(out).toContain('b1 npm run dev - running 1m 5s');
    expect(out).toContain('last line: ready on 3000');
    expect(out).toContain('log: /o/bg-b1.log');
    expect(out).toContain('b2 build - ended (exit 0) after 3s');
  });

  it('list with none says so; no registry says so', async () => {
    expect(await tool().run({ action: 'list' }, ctx({ list: () => [] }))).toBe('No background jobs in this chat.');
    expect(await tool().run({ action: 'list' }, ctx())).toContain('not available');
  });

  it('stop calls the registry as the agent; an unknown id and a missing id are said', async () => {
    const calls: Array<[string, string]> = [];
    const bg = { stop: (id: string, by: string) => { calls.push([id, by]); return id === 'b1'; } } as unknown as Partial<BgChat>;
    expect(await tool().run({ action: 'stop', id: 'b1' }, ctx(bg))).toContain('Stopped b1');
    expect(await tool().run({ action: 'stop', id: 'b7' }, ctx(bg))).toContain('There is no running job b7');
    await expect(tool().run({ action: 'stop' }, ctx(bg))).rejects.toThrow(/which job/);
    expect(calls).toEqual([['b1', 'agent'], ['b7', 'agent']]);
  });
});
