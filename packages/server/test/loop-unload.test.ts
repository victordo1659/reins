// W30 3: unloading stale loads at a clear, through the engine with the fake provider. Each scenario runs twice: without `itemOf` (the control, today's
// age-only clearing) and with it, and the two runs are compared. The numbers (requestTokens per call) are printed with UNLOAD_TABLE=1 for the build report.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OpenOptions } from '@reins/core';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { unloadedText } from '../src/loop/compact.js';
import { cleanup } from './http-helpers.js';
import { loopTmp, requestTokens, rig, toolResults, type Rig } from './loop-harness.js';
import type { FakeReply } from './fake-provider.js';

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  await cleanup();
});

const TRIGGER = 50_000;
const SCHEMA = 'S'.repeat(2000);
const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
const LOAD = (i: number, kind = 'mcp'): FakeReply => ({ toolCalls: [call(`L${kind}${i}`, 'reins_load', { id: `${kind}:t${i}` })] });
/** One reply that calls the tools `t<k>` for each k, and optionally also reads the big file. */
const USE = (n: number, ks: number[], read = false): FakeReply => ({
  toolCalls: [...(read ? [call(`R${n}`, 'Read', { file_path: 'big.txt' })] : []), ...ks.map((k) => call(`U${n}-${k}`, 'reins_call', { id: `mcp:t${k}`, input: {} }))],
});
const READ = (n: number): FakeReply => USE(n, [], true);

interface Run { reqs: any[]; breaks: number; first: number; unloaded: string[][] }
const sent = (body: any): string[] => body.messages.filter((m: any) => m.role !== 'system').map((m: any) => JSON.stringify(m, (k, v) => (k === 'cache_control' ? undefined : v)));

/** Runs the replies as one turn; `unload`: the host answers `itemOf` (a skill's load is not unloadable). */
async function run(replies: FakeReply[], unload: boolean): Promise<Run> {
  const r = await rig('anthropic-messages', { host: { settings: { maxCallsPerTurn: 0, clearResultsAt: TRIGGER } }, manifest: { models: [{ id: 'm', context: 200_000, maxOutput: 100 }] } });
  rigs.push(r);
  const cwd = loopTmp('reins-unload-');
  dirs.push(cwd);
  fs.writeFileSync(path.join(cwd, 'big.txt'), `${'z'.repeat(60)}\n`.repeat(200));
  const unloaded: string[][] = [];
  const itemOf: OpenOptions['itemOf'] = (tool, args) => {
    const id = (args as { id?: string } | null)?.id;
    return (tool === 'reins_load' || tool === 'reins_call') && typeof id === 'string' ? { id, load: tool === 'reins_load', unloadable: !id.startsWith('skill:') } : undefined;
  };
  const s = await r.open({
    cwd, policy: () => ({ mode: 'write', guards: [], allowShell: true }),
    agentTools: AGENT_TOOL_SPECS.filter((t) => t.name === 'reins_load' || t.name === 'reins_call'),
    onAgentTool: async (name) => (name === 'reins_load' ? SCHEMA : 'ok'),
    ...(unload ? { itemOf, onUnload: (ids: string[]) => unloaded.push(ids) } : {}),
  });
  for (const x of replies) r.push(x);
  r.push({ text: 'ALL DONE' });
  await s.turn('QUESTION ONE');
  const reqs = r.fake.requests.map((x) => x.body);
  let breaks = 0;
  for (let i = 1; i < reqs.length; i++) if (!sent(reqs[i - 1]).every((x, j) => x === sent(reqs[i])[j])) breaks++;
  const first = reqs.findIndex((b) => JSON.stringify(b.messages).includes('Reins unloaded'));
  return { reqs, breaks, first, unloaded };
}

const whole = (b: any, id: string) => toolResults(b).find((t) => t.id === id)!.content === SCHEMA;
const text = (b: any, id: string) => toolResults(b).find((t) => t.id === id)!.content;
const table = (name: string, c: Run, a: Run) => {
  if (process.env.UNLOAD_TABLE) console.log(`${name}\ncall control after\n${c.reqs.map((b, i) => `${i} ${requestTokens(b)} ${requestTokens(a.reqs[i])}`).join('\n')}`);
};

describe('W30 3: unload what the agent stopped using, at a clear', () => {
  it('S1, early loads used all along: the 2 in use stay whole, 18 carry the note; the control clears all 20; the tool list never changes; same cache breaks', async () => {
    const replies = [...Array.from({ length: 20 }, (_, i) => LOAD(i)), ...Array.from({ length: 30 }, (_, n) => USE(n, [0, 1], true))];
    const control = await run(replies, false);
    const after = await run(replies, true);
    table('S1', control, after);
    const last = (x: Run) => x.reqs.at(-1);
    for (let i = 0; i < 20; i++) expect(text(last(control), `Lmcp${i}`)).toContain('cleared by Reins'); // red today for 0 and 1
    expect(whole(last(after), 'Lmcp0')).toBe(true);
    expect(whole(last(after), 'Lmcp1')).toBe(true);
    for (let i = 2; i < 20; i++) expect(text(last(after), `Lmcp${i}`)).toBe(unloadedText(`mcp:t${i}`, 2000));
    expect(after.breaks).toBe(control.breaks);
    for (const x of [control, after]) for (const b of x.reqs) expect(JSON.stringify(b.tools)).toBe(JSON.stringify(x.reqs[0].tools));
  });

  it('S2, late loads: the control keeps all 20 after the clear; with itemOf the 18 stale go and every later request is smaller; same cache breaks', async () => {
    const replies = [
      ...Array.from({ length: 9 }, (_, n) => READ(n)),
      ...Array.from({ length: 20 }, (_, i) => LOAD(i)),
      ...Array.from({ length: 10 }, (_, n) => USE(100 + n, [0, 1])),
      ...Array.from({ length: 4 }, (_, n) => READ(200 + n)),
    ];
    const control = await run(replies, false);
    const after = await run(replies, true);
    table('S2', control, after);
    expect(control.first).toBe(-1);
    expect(after.first).toBeGreaterThan(0);
    const k = after.first;
    for (let i = 0; i < 20; i++) expect(whole(control.reqs[k], `Lmcp${i}`)).toBe(true); // today: the walk stops before the loads
    expect(whole(after.reqs[k], 'Lmcp0') && whole(after.reqs[k], 'Lmcp1')).toBe(true);
    for (let i = 2; i < 20; i++) expect(text(after.reqs[k], `Lmcp${i}`)).toBe(unloadedText(`mcp:t${i}`, 2000));
    for (let i = k; i < after.reqs.length; i++) expect(requestTokens(control.reqs[i]) - requestTokens(after.reqs[i])).toBeGreaterThanOrEqual(18 * 450);
    expect(after.breaks).toBe(control.breaks);
    // The host hears of exactly the 18 unloaded items, once (a later call over the cleared history tells nothing); the control has no host callback.
    expect(after.unloaded).toEqual([Array.from({ length: 18 }, (_, i) => `mcp:t${i + 2}`)]);
    expect(control.unloaded).toEqual([]);
  });

  it('a skill whose text went into the summary is reported as unloaded; one loaded in the kept part is not', async () => {
    const r = await rig('anthropic-messages');
    rigs.push(r);
    const unloaded: string[][] = [];
    const s = await r.open({
      policy: () => ({ mode: 'write', guards: [], allowShell: true }),
      agentTools: AGENT_TOOL_SPECS.filter((t) => t.name === 'reins_load'),
      onAgentTool: async () => SCHEMA,
      itemOf: (tool, args) => (tool === 'reins_load' ? { id: (args as { id: string }).id, load: true, unloadable: false } : undefined),
      onUnload: (ids) => unloaded.push(ids),
    });
    r.push(LOAD(0, 'skill'), { text: 'one' }, LOAD(1, 'skill'), { text: 'two' }, { text: 'the summary' });
    await s.turn('a'.repeat(2000));
    await s.turn('b'.repeat(2000));
    expect(unloaded).toEqual([]);
    await s.compact!();
    expect(unloaded).toEqual([['skill:t0']]);
  });

  it('a stale skill load inside the protected results is still whole after a clear that unloaded a stale tool load', async () => {
    const replies = [
      ...Array.from({ length: 13 }, (_, n) => READ(n)),
      LOAD(0, 'skill'), LOAD(1),
      ...Array.from({ length: 9 }, (_, n) => ({ toolCalls: [call(`Z${n}`, 'reins_call', { id: 'mcp:t9', input: {} })] })),
      READ(300), READ(301),
    ];
    const after = await run(replies, true);
    expect(after.first).toBeGreaterThan(0);
    const b = after.reqs.at(-1);
    expect(whole(b, 'Lskill0')).toBe(true);
    expect(text(b, 'Lmcp1')).toBe(unloadedText('mcp:t1', 2000));
    expect(after.unloaded.flat()).toEqual(['mcp:t1']);   // the skill is not reported: it stays loaded
  });
});
