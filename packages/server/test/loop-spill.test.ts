// W27 T3 (spec 4.1): a tool result over 20,000 characters goes to `<home>/conversations/<session>.out/<call id>.txt`; the agent gets the head, the tail and the path.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME_WORDS } from '../src/loop/paths.js';
import { loneFile } from '../src/loop/shell-guard.js';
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
const pathOf = (answer: string) => /The whole output is in (.+?); Read it with offset/.exec(answer)?.[1] ?? '';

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
    expect(answer).toContain(`${kept.length - 12_000} characters (lines`);
    expect(kept).not.toContain(KEY);
    expect(kept.startsWith('START')).toBe(true);
    expect(kept.endsWith('END')).toBe(true);
    expect(kept.length).toBeGreaterThan(20_000);
    // The event shows the same short text.
    expect(res.events).toContainEqual(expect.objectContaining({ type: 'tool_result', tool: TOOL, output: answer }));
  });

  it('the note is at the cut with right line numbers and Read of them returns the middle', async () => {
    const lines = Array.from({ length: 480 }, (_, i) => (i === 349 ? `FIGLET_FONTDIR marker, line ${i + 1}` : `row ${i + 1} ${'.'.repeat(40)}`));
    const text = lines.join('\n');
    expect(text.length).toBeGreaterThan(21_000);
    const r = await make();
    const cwd = loopTmp('reins-sp-');
    r.push(call('a', TOOL, {}));
    const s = await r.open({ cwd, policy, onAgentTool: async () => text, known: () => true });
    r.push({ text: 'ok' });
    await s.turn('go');
    const answer = toolResults(r.fake.requests[1]!.body)[0]!.content;
    expect(answer).not.toContain('FIGLET_FONTDIR');
    const m = /\[Reins: (\d+) characters \(lines (\d+) to (\d+) of 480\) are not shown here\. The whole output is in (.+?); Read it with offset (\d+) and limit (\d+),/.exec(answer)!;
    expect(m).not.toBeNull();
    const [a, b] = [Number(m[2]), Number(m[3])];
    expect(Number(m[5])).toBe(a);
    expect(Number(m[6])).toBe(b - a + 1);
    expect(a).toBeLessThanOrEqual(350);
    expect(b).toBeGreaterThanOrEqual(350);
    // The note comes before the tail, not after it.
    expect(answer.indexOf('[Reins:')).toBeLessThan(answer.indexOf('row 480'));
    expect(answer.endsWith(lines.at(-1)!)).toBe(true);
    r.push(call('b', 'Read', { file_path: m[4], offset: a, limit: b - a + 1 }), { text: 'done' });
    await s.turn('read the cut');
    expect(toolResults(r.fake.requests[3]!.body).slice(-1)[0]!.content).toContain('FIGLET_FONTDIR marker, line 350');
  });

  it('a shell command that only prints a file gets the Read hint; another command does not', async () => {
    const cwd = loopTmp('reins-sp-');
    fs.writeFileSync(path.join(cwd, 'page.6'), Array.from({ length: 600 }, (_, i) => `row ${i} ${'.'.repeat(40)}`).join('\n'));
    fs.writeFileSync(path.join(cwd, 'z.js'), `process.stdout.write('z\\n'.repeat(12000));`);
    const r = await make();
    const sh = shellToolName(process.platform);
    r.push(call('a', sh, { command: 'cat page.6' }), call('b', sh, { command: `${process.platform === 'win32' ? '& $env:NODE' : '"$NODE"'} 'z.js'` }), { text: 'done' });
    const s = await r.open({ cwd, policy, onApprove: async () => ({ behavior: 'allow' }) });
    await s.turn('go');
    const cat = toolResults(r.fake.requests[1]!.body)[0]!.content;
    const other = toolResults(r.fake.requests[2]!.body).slice(-1)[0]!.content;
    expect(cat).toContain(`This is a file: Read ${path.resolve(cwd, 'page.6')} shows it in pages without a cut.`);
    expect(other).toContain('are not shown here');
    expect(other).not.toContain('This is a file');
  });

  it('loneFile reads a lone file print and nothing else', () => {
    expect(loneFile('cat a.txt')).toEqual(['a.txt']);
    expect(loneFile('cd docs && cat figlet.6 | head -n 900')).toEqual(['docs', 'figlet.6']);
    expect(loneFile("sed -n '10,20p' a.txt")).toEqual(['a.txt']);
    expect(loneFile('less a.txt')).toEqual(['a.txt']);
    for (const no of ['make', 'make 2>&1 | tail -50', 'cat a b', 'cat a > b', 'cat <<EOF\nx\nEOF', 'cat a | grep x', 'sed -n p a.txt', 'cd x && make']) expect(loneFile(no), no).toBeUndefined();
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
    expect(answer).not.toContain('The whole output');
    expect(fs.existsSync(path.join(r.host.home, 'conversations', `${s.sessionId}.out`))).toBe(false);
  });

  /** One shell command that prints `head` a's, MIDDLE and `tail` b's, through the engine: what the agent is told. */
  const printed = async (head: number, tail: number) => {
    const cwd = loopTmp('reins-sp-');
    const r = await make();
    fs.writeFileSync(path.join(cwd, 'z.js'), `process.stdout.write('a'.repeat(${head}) + 'MIDDLE' + 'b'.repeat(${tail}));`);
    r.push(call('a', shellToolName(process.platform), { command: `${process.platform === 'win32' ? '& $env:NODE' : '"$NODE"'} 'z.js'` }), { text: 'done' });
    const s = await r.open({ cwd, policy, onApprove: async () => ({ behavior: 'allow' }) });
    await s.turn('go');
    return toolResults(r.fake.requests[1]!.body)[0]!.content;
  };

  it('80,000 characters of a shell command: the file holds the middle too, and the hidden count is true', async () => {
    const answer = await printed(40_000, 40_000);
    const kept = fs.readFileSync(pathOf(answer), 'utf8');
    expect(kept).toContain('MIDDLE');
    expect(kept.startsWith(`${'a'.repeat(40_000)}MIDDLE${'b'.repeat(40_000)}`)).toBe(true);
    expect(kept.trimEnd().endsWith('exit 0')).toBe(true);
    expect(Number(/\[Reins: (\d+) characters/.exec(answer)![1])).toBe(kept.length - 12_000);
    expect(answer.length).toBeLessThan(13_000);
  });

  it('a shell output over what Reins keeps does not claim the whole is in the file', async () => {
    const answer = await printed(1_500_000, 1_500_000);
    expect(answer).not.toContain('The whole output is in');
    expect(answer).toContain('were not saved');
    const m = /(\d+) more characters from the middle were not saved/.exec(answer)!;
    expect(Number(m[1])).toBe(3_000_006 - 30_000);
    expect(answer.length).toBeLessThan(13_000);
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
    expect(answer).toContain('The whole output');
    expect(answer.length).toBeLessThan(13_000);
  });
});
