// W27 T3 (spec 4.1): a tool result over 20,000 characters goes to `<home>/conversations/<session>.out/<call id>.txt`; the agent gets the head, the tail and the path.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME_WORDS } from '../src/loop/paths.js';
import { shellToolName } from '../src/loop/tools.js';
import { KEY, loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

const policy = () => ({ mode: 'write' as const, guards: [], allowShell: true });
const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
const make = async () => {
  const r = await rig('anthropic-messages', { strictPairs: true, host: { shellEnv: () => ({ ...process.env, NODE: process.execPath }) } });
  rigs.push(r);
  return r;
};
const call = (id: string, name: string, args: unknown) => ({ toolCalls: [{ id, name, args: JSON.stringify(args) }] });
const TOOL = 'mcp__fake__echo';
/** 25,000 characters: a start mark, the key in the middle, an end mark. */
const BIG = `START${'x'.repeat(12_000)}${KEY}${'y'.repeat(12_980)}END`;
const pathOf = (answer: string) => /is in (.+?)\. Read it with offset and limit, or Grep it\.\]/.exec(answer)?.[1] ?? '';

describe('spill of a big result', () => {
  it('goes to a file with the key redacted; the agent gets head, tail and the path', async () => {
    const cwd = loopTmp('reins-sp-');
    const r = await make();
    r.push(call('a', TOOL, {}), { text: 'done' });
    const s = await r.open({ cwd, policy, onAgentTool: async () => BIG, known: (n) => n === TOOL });
    const res = await s.turn('go');
    const answer = toolResults(r.fake.requests[1]!.body)[0]!.content;
    expect(answer.length).toBeLessThan(13_000);
    expect(answer.startsWith('START')).toBe(true);
    expect(answer).toContain('END');
    const file = pathOf(answer);
    expect(file).toBe(path.join(r.host.home, 'conversations', `${s.sessionId}.out`, 'a.txt'));
    const kept = fs.readFileSync(file, 'utf8');
    expect(answer).toContain(`the whole output, ${kept.length} characters,`);
    expect(kept).not.toContain(KEY);
    expect(kept.startsWith('START')).toBe(true);
    expect(kept.endsWith('END')).toBe(true);
    expect(kept.length).toBeGreaterThan(20_000);
    // The event shows the same short text.
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'tool_result', tool: TOOL, output: answer }));
  });

  it('a result under the bound is as it was, and no folder is made', async () => {
    const r = await make();
    r.push(call('a', TOOL, {}), { text: 'done' });
    const s = await r.open({ cwd: loopTmp('reins-sp-'), policy, onAgentTool: async () => 'x'.repeat(19_990), known: () => true });
    await s.turn('go');
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toBe('x'.repeat(19_990));
    expect(fs.existsSync(path.join(r.host.home, 'conversations', `${s.sessionId}.out`))).toBe(false);
  });

  it('Read of the path works with no card and no home words; Write to it gets the home words', async () => {
    const cwd = loopTmp('reins-sp-');
    const r = await make();
    r.push(call('a', TOOL, {}));
    const asked: string[] = [];
    const open = { cwd, policy, onApprove: async (q: { tool: string }) => { asked.push(q.tool); return { behavior: 'allow' as const }; }, onAgentTool: async () => BIG, known: () => true };
    const s = await r.open(open);
    r.push({ text: 'ok' });
    await s.turn('go');
    const file = pathOf(toolResults(r.fake.requests[1]!.body)[0]!.content);
    asked.length = 0;
    r.push(call('b', 'Read', { file_path: file, offset: 1, limit: 1 }), call('c', 'Write', { file_path: file, content: 'no' }), { text: 'done' });
    await s.turn('read it, then write it');
    const read = toolResults(r.fake.requests[3]!.body).slice(-1)[0]!;
    expect(read.content).toContain('START');
    expect(read.content).not.toContain('belongs to Reins');
    expect(asked).toEqual([]);
    expect(toolResults(r.fake.requests[4]!.body).slice(-1)[0]!.content).toBe(HOME_WORDS);
    expect(fs.readFileSync(file, 'utf8')).toContain('START');
  });

  it('Grep of the path finds a line in it (the file or its folder)', async () => {
    const cwd = loopTmp('reins-sp-');
    const r = await make();
    r.push(call('a', TOOL, {}));
    const s = await r.open({ cwd, policy, onAgentTool: async () => `${'INFO ok\n'.repeat(3000)}ERR-7731 link failed\n${'INFO ok\n'.repeat(10)}`, known: () => true });
    r.push({ text: 'ok' });
    await s.turn('go');
    const file = pathOf(toolResults(r.fake.requests[1]!.body)[0]!.content);
    r.push(call('b', 'Grep', { pattern: 'ERR-\\d+', path: file }), call('c', 'Grep', { pattern: '^(?!INFO ok)\\S', path: path.dirname(file) }), { text: 'done' });
    await s.turn('grep it');
    const got = toolResults(r.fake.requests[4]!.body).map((x) => x.content);
    expect(got.slice(-2)[0]).toContain('ERR-7731');
    expect(got.slice(-1)[0]).toContain('ERR-7731');
  });

  it('a 30k Read is not spilled (Read pages itself)', async () => {
    const cwd = loopTmp('reins-sp-');
    fs.writeFileSync(path.join(cwd, 'big.txt'), Array.from({ length: 3000 }, () => 'ab'.repeat(5)).join('\n'));
    const r = await make();
    r.push(call('a', 'Read', { file_path: 'big.txt' }), { text: 'done' });
    const s = await r.open({ cwd, policy });
    await s.turn('go');
    const answer = toolResults(r.fake.requests[1]!.body)[0]!.content;
    expect(answer.length).toBeGreaterThan(30_000);
    expect(answer).not.toContain('the whole output');
    expect(fs.existsSync(path.join(r.host.home, 'conversations', `${s.sessionId}.out`))).toBe(false);
  });

  it('a shell result over the bound also spills (one rule)', async () => {
    const cwd = loopTmp('reins-sp-');
    const r = await make();
    fs.writeFileSync(path.join(cwd, 'z.js'), `process.stdout.write('z'.repeat(25000));`);
    const cmd = `${process.platform === 'win32' ? '& $env:NODE' : '"$NODE"'} 'z.js'`;
    r.push(call('a', shellToolName(process.platform), { command: cmd }), { text: 'done' });
    const s = await r.open({ cwd, policy, onApprove: async () => ({ behavior: 'allow' }) });
    await s.turn('go');
    const answer = toolResults(r.fake.requests[1]!.body)[0]!.content;
    expect(answer).toContain('the whole output');
    expect(answer.length).toBeLessThan(13_000);
  });
});
