// W29 C: mid-turn clearing of old tool results (compact.ts clearOldResults, called by the engine before every model call).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLEAR_KEEP_TOKENS, clearedText, clearOldResults, tokensOf } from '../src/loop/compact.js';
import type { Msg } from '../src/loop/types.js';
import { SETTINGS } from '../src/settings.js';
import { cleanup } from './http-helpers.js';
import { loopTmp, rig, toolResults, WIRES, type Rig } from './loop-harness.js';

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  await cleanup();
});

// ---- the pure function --------------------------------------------------------------------------------------------------------------------------
const call = (id: string): Msg => ({ role: 'assistant', blocks: [{ type: 'text', text: `calling ${id}` }, { type: 'tool_call', id, name: 'Read', args: { file_path: id } }] });
const res = (id: string, n: number): Msg => ({ role: 'user', blocks: [{ type: 'tool_result', id, content: 'r'.repeat(n) }] });
/** A user message, then `n` rounds of 40,000 characters (10k tokens) each. */
const long = (n: number): Msg[] => [{ role: 'user', blocks: [{ type: 'text', text: 'Q' }] }, ...Array.from({ length: n }, (_, i) => [call(`c${i}`), res(`c${i}`, 40_000)]).flat()];
const bodies = (m: Msg[]) => m.flatMap((x) => x.blocks.flatMap((b) => (b.type === 'tool_result' ? [b.content] : [])));

describe('clearOldResults', () => {
  it('is the same array when under the trigger or when the trigger is 0', () => {
    const m = long(5);
    expect(clearOldResults(m, 100_000)).toBe(m);
    expect(clearOldResults(m, 0)).toBe(m);
  });

  it('clears the oldest results down to the target, keeps the newest ~30k tokens, ids and pairing and every other block', () => {
    const m = long(20); // about 200k tokens
    const out = clearOldResults(m, 150_000);
    expect(out).not.toBe(m);
    expect(tokensOf(out)).toBeLessThanOrEqual(Math.floor(150_000 * 0.55) + 10_000); // the target, to within one result
    expect(tokensOf(out)).toBeLessThan(150_000);
    const b = bodies(out);
    expect(b[0]).toBe(clearedText(40_000));
    expect(b.at(-1)).toBe('r'.repeat(40_000));
    expect(b.at(-2)).toBe('r'.repeat(40_000));
    expect(b.at(-3)).toBe('r'.repeat(40_000)); // 30k tokens = 3 results of 10k
    // cleared ones are the oldest: no whole result sits before a cleared one
    const firstWhole = b.findIndex((x) => x.startsWith('r'));
    expect(b.slice(firstWhole).every((x) => x.startsWith('r'))).toBe(true);
    expect(out.length).toBe(m.length);
    out.forEach((x, i) => {
      expect(x.role).toBe(m[i]!.role);
      expect(x.blocks.map((k) => k.type)).toEqual(m[i]!.blocks.map((k) => k.type));
      x.blocks.forEach((k, j) => {
        const o = m[i]!.blocks[j]!;
        if (k.type === 'tool_result') expect(k.id).toBe((o as typeof k).id);
        else expect(k).toEqual(o); // user text, assistant text and tool calls untouched
      });
    });
    expect(m[1 + 1]!.blocks[0]).toEqual({ type: 'tool_result', id: 'c0', content: 'r'.repeat(40_000) }); // the input is not changed
  });

  it('the stub says the result was cleared and the tool can be run again', () => {
    expect(clearedText(9)).toMatch(/cleared.*run the tool again/);
  });

  it('a short result and a small history are left alone: nothing before the protected stretch', () => {
    const m = long(2);
    expect(clearOldResults(m, 1000)).toEqual(m); // 20k tokens, all inside the newest 30k
    expect(CLEAR_KEEP_TOKENS).toBe(30_000);
  });

  it('W29 C2: a reported size over the trigger clears although the estimate is under it; the cut is measured in real tokens', () => {
    const m = long(14); // estimate about 140k, under 150k
    expect(clearOldResults(m, 150_000)).toBe(m);
    // the last call reported 1.35x the estimate, 10k tokens ago in the estimate
    const est = tokensOf(m) - 10_000;
    const seen = { real: Math.round(est * 1.35), est };
    const out = clearOldResults(m, 150_000, seen);
    expect(out).not.toBe(m);
    const realAfter = seen.real + (tokensOf(out) - est); // the reported size, less what the cut removed in real tokens
    expect(tokensOf(out) * 1.35).toBeLessThanOrEqual(150_000 * 0.55 + 10_000 * 1.35);
    expect(realAfter).toBeGreaterThan(0);
    // a reported size under the trigger, or under the estimate, changes nothing
    expect(clearOldResults(m, 150_000, { real: 100, est: 100 })).toBe(m);
  });

  it('W29 C3: a turn of big Bash heredoc inputs (tiny results) is cleared by stubbing old call inputs, keys and pairing kept, newest window whole', () => {
    const heredoc = (i: number) => `cat > f${i}.go <<'EOF'\n${'x := 1\n'.repeat(6_000)}EOF`; // 42k chars, 10k tokens
    const think: Msg = { role: 'assistant', blocks: [{ type: 'thinking', text: 't'.repeat(900), signature: 'sig' } as any, { type: 'tool_call', id: 'h0', name: 'Bash', args: { command: heredoc(0), description: 'write' } }] };
    const rounds = (n: number): Msg[] => Array.from({ length: n }, (_, i): Msg[] => [i === 0 ? think : { role: 'assistant', blocks: [{ type: 'tool_call', id: `h${i}`, name: 'Bash', args: { command: heredoc(i), description: 'write' } }] }, res(`h${i}`, 20)]).flat();
    const m: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'Q' }] }, ...rounds(20)]; // about 200k tokens
    const out = clearOldResults(m, 150_000);
    expect(tokensOf(out)).toBeLessThanOrEqual(Math.floor(150_000 * 0.55) + 10_000);
    const calls = (x: Msg[]) => x.flatMap((k) => k.blocks.filter((b) => b.type === 'tool_call')) as { id: string; args: Record<string, string> }[];
    const c = calls(out);
    expect(c.map((x) => x.id)).toEqual(calls(m).map((x) => x.id));
    expect(Object.keys(c[0]!.args)).toEqual(['command', 'description']);
    expect(c[0]!.args.command).toBe(`[cleared by Reins, was ${heredoc(0).length.toLocaleString('en-US')} characters; first line: cat > f0.go <<'EOF']`);
    expect(c[0]!.args.description).toBe('write');
    expect(c.at(-1)!.args.command).toBe(heredoc(19)); // the newest window stays whole
    expect(c.at(-3)!.args.command).toBe(heredoc(17));
    expect(out[1]!.blocks[0]).toEqual(think.blocks[0]); // thinking untouched, signature included
    expect(out.map((k) => k.blocks.map((b) => b.type))).toEqual(m.map((k) => k.blocks.map((b) => b.type)));
    expect(JSON.stringify(m[1])).toContain('x := 1'); // the input is not changed
  });

  it('W29 T: with dropThinking, thinking of the cleared old rounds goes, the newest keep theirs; without it nothing is dropped', () => {
    const rounds: Msg[] = Array.from({ length: 20 }, (_, i): Msg[] => [{ role: 'assistant', blocks: [{ type: 'thinking', text: `t${i}`, signature: `sig${i}` } as any, { type: 'tool_call', id: `h${i}`, name: 'Read', args: { file_path: `f${i}` } }] }, res(`h${i}`, 40_000)]).flat();
    const m: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'Q' }] }, ...rounds];
    const sigs = (x: Msg[]) => x.flatMap((k) => k.blocks.flatMap((b) => (b.type === 'thinking' ? [b.signature] : [])));
    expect(sigs(clearOldResults(m, 150_000))).toHaveLength(20);
    expect(sigs(clearOldResults(m, 10_000_000, undefined, true))).toHaveLength(20); // no cut, no drop
    const out = clearOldResults(m, 150_000, undefined, true);
    const kept = sigs(out);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(20);
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => `sig${20 - kept.length + i}`)); // the newest, in order
    expect(out.flatMap((k) => k.blocks.filter((b) => b.type === 'tool_call').map((b: any) => b.id))).toHaveLength(20); // calls stay
    expect(out[1]!.blocks.map((b) => b.type)).toEqual(['tool_call']);
    expect(out.at(-2)!.blocks.map((b) => b.type)).toEqual(['thinking', 'tool_call']);
    expect(JSON.stringify(m[1])).toContain('sig0'); // the input is not changed
  });

  it('the default trigger is 150,000 tokens; 0 is allowed', () => {
    expect(SETTINGS.clearResultsAt.default).toBe(150_000);
    expect(SETTINGS.clearResultsAt.valid(0)).toBe(true);
    expect(SETTINGS.clearResultsAt.valid(-1)).toBe(false);
  });
});

// ---- through the engine -------------------------------------------------------------------------------------------------------------------------
const TRIGGER = 50_000;
const make = async (wire: (typeof WIRES)[number], at: number, dropOldThinking = false) => {
  const r = await rig(wire, { host: { settings: { maxCallsPerTurn: 0, clearResultsAt: at } }, manifest: { ...(dropOldThinking ? { dropOldThinking } : {}), models: [{ id: 'm', context: 200_000, maxOutput: 100 }] } });
  rigs.push(r);
  return r;
};
/** A file of 200 lines of 60 characters: a Read of it is about 3,000 tokens. */
const bigDir = () => {
  const d = loopTmp('reins-clear-');
  dirs.push(d);
  fs.writeFileSync(path.join(d, 'big.txt'), `${'z'.repeat(60)}\n`.repeat(200));
  return d;
};
const READ = (n: number) => ({ toolCalls: [{ id: `c${n}`, name: 'Read', args: JSON.stringify({ file_path: 'big.txt' }) }] });
/** The messages without cache markers, one string each, with the system prompt out. */
const sent = (body: any): string[] => body.messages.filter((m: any) => m.role !== 'system').map((m: any) => JSON.stringify(m, (k, v) => (k === 'cache_control' ? undefined : v)));
const tokens = (body: any) => toolResults(body).reduce((n, t) => n + Math.ceil(t.content.length / 4), 0);

describe.each(WIRES)('the engine clears old results in a long turn (%s)', (wire) => {
  const run = async (at: number, calls = 25) => {
    const r = await make(wire, at);
    const s = await r.open({ cwd: bigDir() });
    for (let i = 0; i < calls; i++) r.push(READ(i));
    r.push({ text: 'ALL DONE' });
    const out = await s.turn('QUESTION ONE');
    return { r, s, out, reqs: r.fake.requests.map((x) => x.body) };
  };

  it('the context sent stays under the trigger, old results are stubs, the newest whole, pairing intact, user and assistant text untouched', async () => {
    const { reqs, out } = await run(TRIGGER);
    expect(out.text).toBe('ALL DONE');
    expect(reqs).toHaveLength(26);
    for (const b of reqs) expect(tokens(b)).toBeLessThan(TRIGGER);
    const last = reqs.at(-1)!;
    const results = toolResults(last);
    expect(results).toHaveLength(25);
    expect(results[0]!.content).toContain('cleared by Reins');
    expect(results.at(-1)!.content).toContain('zzzz');
    expect(results.at(-1)!.content).not.toContain('cleared by Reins');
    expect(results.map((x) => x.id)).toEqual(Array.from({ length: 25 }, (_, i) => `c${i}`));
    const text = JSON.stringify(last.messages);
    expect(text).toContain('QUESTION ONE');
    for (let i = 0; i < 25; i++) expect(text).toContain(`c${i}`); // every call is still there
  });

  it('cache friendly: between two cuts each call sends the previous one as its prefix, and there are only a few cuts', async () => {
    const { reqs } = await run(TRIGGER);
    let breaks = 0;
    for (let i = 1; i < reqs.length; i++) {
      const a = sent(reqs[i - 1]);
      const b = sent(reqs[i]);
      if (!a.every((x, j) => x === b[j])) breaks++;
    }
    expect(breaks).toBeGreaterThanOrEqual(1);
    expect(breaks).toBeLessThanOrEqual(4);
  });

  it('W29 C2: clears when the provider-reported size crosses the trigger, though the estimate stays under it', async () => {
    const r = await make(wire, 100_000);
    const s = await r.open({ cwd: bigDir() });
    // each call reports 7,000 tokens per round so far: about 2.3x the chars/4 estimate of this history
    const usage = (n: number) => (wire === 'openai-chat' ? { prompt_tokens: 7000 * (n + 1), completion_tokens: 5 } : { input_tokens: 7000 * (n + 1), output_tokens: 5 });
    for (let i = 0; i < 25; i++) r.push({ ...READ(i), usage: usage(i) });
    r.push({ text: 'ALL DONE' });
    await s.turn('QUESTION ONE');
    const reqs = r.fake.requests.map((x) => x.body);
    expect(Math.max(...reqs.map(tokens))).toBeLessThan(100_000); // the estimate alone never reaches the trigger
    const first = reqs.findIndex((b) => JSON.stringify(b.messages).includes('cleared by Reins'));
    expect(first).toBeGreaterThan(10); // after the reported size passed 100k (call 15), not before
    expect(first).toBeLessThanOrEqual(16);
  });

  it.runIf(wire === 'anthropic-messages')('W29 T: old thinking is dropped only at a cut, only from cleared rounds, the newest kept', async () => {
    const r = await make(wire, TRIGGER, true);
    const s = await r.open({ cwd: bigDir() });
    for (let i = 0; i < 25; i++) r.push({ ...READ(i), thinking: { text: `think ${i}`, signature: `sig-${i}` } });
    r.push({ text: 'ALL DONE' });
    await s.turn('QUESTION ONE');
    const reqs = r.fake.requests.map((x) => x.body);
    const sigs = (b: any): string[] => b.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((c: any) => c.type === 'thinking').map((c: any) => c.signature) : []));
    expect(sigs(reqs[0]!)).toHaveLength(0);
    let drops = 0;
    for (let i = 1; i < reqs.length; i++) {
      const a = sigs(reqs[i - 1]!);
      const b = sigs(reqs[i]!);
      if (b.length < a.length + (i > 1 ? 1 : 0)) drops++; // each call adds one block; fewer than that means a cut
      if (!sent(reqs[i - 1]!).every((x, j) => x === sent(reqs[i]!)[j])) continue; // a cut: the prefix changed
      expect(b.slice(0, a.length)).toEqual(a); // no cut: only appended
    }
    expect(drops).toBeGreaterThanOrEqual(1);
    expect(drops).toBeLessThanOrEqual(4);
    const last = sigs(reqs.at(-1)!);
    expect(last.length).toBeLessThan(25);
    expect(last.at(-1)).toBe('sig-24');
    // the dropped ones are the oldest: what is left is a run ending at the newest
    expect(last).toEqual(Array.from({ length: last.length }, (_, i) => `sig-${25 - last.length + i}`));
    // the call and result of a round whose thinking went are still there
    expect(JSON.stringify(reqs.at(-1)!.messages)).toContain('c0');
  });

  // The same wire under a provider that did not set dropOldThinking (a MiniMax-like one): results are cleared, no thinking block is touched.
  it.runIf(wire === 'anthropic-messages')('W29 FX: without the provider flag no thinking is dropped, whatever the wire', async () => {
    const r = await make(wire, TRIGGER);
    const s = await r.open({ cwd: bigDir() });
    for (let i = 0; i < 25; i++) r.push({ ...READ(i), thinking: { text: `think ${i}`, signature: `sig-${i}` } });
    r.push({ text: 'ALL DONE' });
    await s.turn('QUESTION ONE');
    const last = r.fake.requests.at(-1)!.body as any;
    expect(JSON.stringify(last.messages)).toContain('cleared by Reins');
    const sigs: string[] = last.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((c: any) => c.type === 'thinking').map((c: any) => c.signature) : []));
    expect(sigs).toEqual(Array.from({ length: 25 }, (_, i) => `sig-${i}`));
  });

  it('a trigger of 0 is off: nothing is cleared', async () => {
    const { reqs } = await run(0);
    expect(JSON.stringify(reqs.at(-1)!.messages)).not.toContain('cleared by Reins');
    expect(tokens(reqs.at(-1)!)).toBeGreaterThan(TRIGGER);
  });

  it('the file keeps the whole results, and a resumed chat works after a cut', async () => {
    const { r, s } = await run(TRIGGER);
    const id = s.sessionId;
    await s.close();
    const file = fs.readFileSync(path.join(r.host.home, 'conversations', `${id}.jsonl`), 'utf8');
    expect(file).not.toContain('cleared by Reins');
    expect(file).toContain('zzzz');
    const again = await r.open({ cwd: bigDir(), sessionId: id });
    r.push({ text: 'AFTER RESUME' });
    const out = await again.turn('QUESTION TWO');
    expect(out.text).toBe('AFTER RESUME');
    const body = r.fake.requests.at(-1)!.body;
    expect(tokens(body)).toBeLessThan(TRIGGER);
    expect(JSON.stringify(body.messages)).toContain('QUESTION ONE');
    expect(JSON.stringify(body.messages)).toContain('QUESTION TWO');
    expect(JSON.stringify(body.messages)).toContain('cleared by Reins');
  });
});
