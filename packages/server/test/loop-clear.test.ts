// W29 C: mid-turn clearing of old tool results (compact.ts clearOldResults, called by the engine before every model call).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLEAR_KEEP_TOKENS, clearedText, clearOldResults, clearPoint, MEDIA_CLEARED, nextClear, tokensOf, unloadedText, type LoadInfo } from '../src/loop/compact.js';
import type { Msg } from '../src/loop/types.js';
import { SETTINGS } from '../src/settings.js';
import { cleanup } from './http-helpers.js';
import { loopTmp, requestTokens, rig, toolResults, WIRES, type Rig } from './loop-harness.js';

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

  it('the oldest images go too, though their text is one short line', () => {
    const shot = (id: string): Msg => ({ role: 'user', blocks: [{ type: 'tool_result', id, content: 'Read a.png', media: [{ sha: 'a'.repeat(64), mime: 'image/png', name: 'a.png', size: 9, tokens: 1500 }] }] } as Msg);
    const m: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'Q' }] }, ...Array.from({ length: 100 }, (_, i) => [call(`c${i}`), shot(`c${i}`)]).flat()];
    const out = clearOldResults(m, 50_000);
    expect(tokensOf(out)).toBeLessThan(50_000);
    expect(out[2]!.blocks[0]).toEqual({ type: 'tool_result', id: 'c0', content: `Read a.png\n${MEDIA_CLEARED}` });
    expect(out.at(-1)).toBe(m.at(-1));
  });

  it('a short result and a small history are left alone: nothing before the protected stretch', () => {
    const m = long(1);
    expect(clearOldResults(m, 1000)).toEqual(m); // one result, always inside the protected newest ones
    const two = bodies(clearOldResults(long(2), 1000)); // the protected part is 20% of the trigger (200 tokens): the newest result only
    expect(two).toEqual([clearedText(40_000), 'r'.repeat(40_000)]);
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

  it('W30 2: the clear point is the smaller of the setting and 75% of a known window; 0 stays off', () => {
    expect(clearPoint(150_000, 100_000)).toBe(75_000);
    expect(clearPoint(150_000, 1_000_000)).toBe(150_000);
    expect(clearPoint(150_000, undefined)).toBe(150_000);
    expect(clearPoint(0, 100_000)).toBe(0);
    expect(clearPoint(50_000, 100_000)).toBe(50_000);
    expect(clearPoint(150_000, 200_000)).toBe(150_000);
    // the request's max output also has to fit: window - max output - 2,000 margin
    expect(clearPoint(150_000, 200_000, 64_000)).toBe(134_000);
    expect(clearPoint(150_000, 1_000_000, 64_000)).toBe(150_000);
    expect(clearPoint(150_000, 200_000, undefined)).toBe(150_000);
    expect(clearPoint(0, 200_000, 64_000)).toBe(0);
    expect(clearPoint(150_000, 100_000, 100_000)).toBe(75_000);   // a max output as big as the window leaves no room: that rule is skipped
  });

  it('W30 2: the protected newest results scale with the trigger: 9.6k tokens at 48k, 30k at 150k', () => {
    // A reported size far over the estimate asks for more than can be cut, so only the protected results are left whole.
    const m = long(20);
    const seen = { real: 2_000_000, est: tokensOf(m) };
    const whole = (trigger: number) => bodies(clearOldResults(m, trigger, seen)).filter((x) => x.startsWith('r')).length;
    expect(whole(150_000)).toBe(3); // 30k tokens: unchanged
    expect(whole(48_000)).toBe(1); // 9.6k tokens: the one result that crosses it
  });

  it('a chat whose own words are over the trigger clears now and then, not at every call: each clear sends the whole chat uncached', () => {
    const run = (room: boolean) => {
      // 200k tokens of messages, which a clear never touches, then 60 calls of 10k each
      let h: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'w'.repeat(800_000) }] }];
      let left = 0, clears = 0, most = 0;
      for (let i = 0; i < 60; i++) {
        h = [...h, call(`c${i}`), res(`c${i}`, 40_000)];
        const out = clearOldResults(h, 150_000, undefined, false, undefined, room ? nextClear(150_000, left, 1_000_000, 64_000) : undefined);
        if (out !== h) { clears++; left = tokensOf(out); }
        h = out;
        most = Math.max(most, tokensOf(h));
      }
      return { clears, most };
    };
    expect(run(false).clears).toBeGreaterThan(50);
    expect(run(true).clears).toBeLessThan(12);
    expect(run(true).most).toBeLessThan(320_000);
  });

  it('nextClear: the point itself before the first clear and when a clear got under it, room to grow after that, never past the window', () => {
    expect(nextClear(150_000, 0, 1_000_000)).toBe(150_000);
    expect(nextClear(150_000, 80_000, 1_000_000)).toBe(150_000);
    expect(nextClear(150_000, 200_000, 1_000_000)).toBe(267_500);
    expect(nextClear(150_000, 200_000, 200_000)).toBe(clearPoint(150_000, 200_000));
    expect(nextClear(150_000, 200_000)).toBe(150_000);
    expect(nextClear(0, 200_000, 1_000_000)).toBe(0);
  });

  it('the default trigger is 150,000 tokens; 0 is allowed', () => {
    expect(SETTINGS.clearResultsAt.default).toBe(150_000);
    expect(SETTINGS.clearResultsAt.valid(0)).toBe(true);
    expect(SETTINGS.clearResultsAt.valid(-1)).toBe(false);
  });
});

// ---- unloading stale loads (W30 3) --------------------------------------------------------------------------------------------------------------
const info = new Map<string, LoadInfo>();
const loadMsgs = (i: number, kind = 'mcp', unloadable = true): Msg[] => {
  info.set(`l${i}`, { id: `${kind}:t${i}`, load: true, unloadable });
  return [
    { role: 'assistant', blocks: [{ type: 'tool_call', id: `l${i}`, name: 'reins_load', args: { id: `${kind}:t${i}` } }] },
    res(`l${i}`, 2000),
  ];
};
/** A round that calls the tool `t<k>` (a short answer). */
const useMsgs = (n: number, k: number): Msg[] => {
  info.set(`u${n}`, { id: `mcp:t${k}`, load: false, unloadable: true });
  return [{ role: 'assistant', blocks: [{ type: 'tool_call', id: `u${n}`, name: 'reins_call', args: { id: `mcp:t${k}` } }] }, res(`u${n}`, 30)];
};
const bigRound = (n: number): Msg[] => [call(`c${n}`), res(`c${n}`, 40_000)];
const ask = (): Msg => ({ role: 'user', blocks: [{ type: 'text', text: 'Q' }] });
const whole = (m: Msg[], id: string) => (bodies(m.filter((x) => x.blocks.some((b) => b.type === 'tool_result' && b.id === id))) as string[])[0]!.startsWith('r');
const body = (m: Msg[], id: string) => bodies(m.filter((x) => x.blocks.some((b) => b.type === 'tool_result' && b.id === id)))[0]!;

describe('clearOldResults unloads stale loads (W30 3)', () => {
  // 20 loads, then 20 rounds of a big read and a call of t0 and t1 each: 200k tokens of reads
  const s1 = (): Msg[] => [ask(), ...Array.from({ length: 20 }, (_, i) => loadMsgs(i)).flat(), ...Array.from({ length: 20 }, (_, n) => [...bigRound(n), ...useMsgs(2 * n, 0), ...useMsgs(2 * n + 1, 1)]).flat()];

  it('S1: the two loads in use stay whole, the 18 others carry the note with their id; without items every load is cleared (red today)', () => {
    const m = s1();
    const control = clearOldResults(m, 150_000);
    for (let i = 0; i < 20; i++) expect(body(control, `l${i}`)).toBe(clearedText(2000));
    const out = clearOldResults(m, 150_000, undefined, false, info);
    expect(whole(out, 'l0')).toBe(true);
    expect(whole(out, 'l1')).toBe(true);
    for (let i = 2; i < 20; i++) expect(body(out, `l${i}`)).toBe(unloadedText(`mcp:t${i}`, 2000));
  });

  it('S2: loads that sit after the big reads are never reached by the walk, yet the 18 stale ones are unloaded and the 2 in use stay', () => {
    const reads = Array.from({ length: 10 }, (_, n) => bigRound(n)).flat();
    const uses = Array.from({ length: 10 }, (_, n) => [...useMsgs(2 * n, 0), ...useMsgs(2 * n + 1, 1)]).flat();
    const tail = Array.from({ length: 5 }, (_, n) => bigRound(10 + n)).flat();
    const m = [ask(), ...reads, ...Array.from({ length: 20 }, (_, i) => loadMsgs(i)).flat(), ...uses, ...tail]; // 150k of reads, 10k of loads
    const control = clearOldResults(m, 140_000);
    for (let i = 0; i < 20; i++) expect(whole(control, `l${i}`)).toBe(true); // today: the walk stops before the loads
    const out = clearOldResults(m, 140_000, undefined, false, info);
    expect(whole(out, 'l0') && whole(out, 'l1')).toBe(true);
    for (let i = 2; i < 20; i++) expect(body(out, `l${i}`)).toBe(unloadedText(`mcp:t${i}`, 2000));
    expect(tokensOf(out)).toBeLessThan(tokensOf(control) - 18 * 450);
  });

  it('a load used three assistant messages ago is not unloaded, though it is the oldest result', () => {
    info.clear();
    const m = [ask(), ...loadMsgs(0), ...Array.from({ length: 17 }, (_, n) => bigRound(n)).flat(), ...useMsgs(0, 0), ...bigRound(17), ...bigRound(18)];
    expect(whole(clearOldResults(m, 150_000), 'l0')).toBe(false); // today
    const out = clearOldResults(m, 150_000, undefined, false, info);
    expect(whole(out, 'l0')).toBe(true);
    expect(body(out, 'c0')).toBe(clearedText(40_000)); // the clear itself still ran
  });

  it('a stale skill inside the protected results is whole after a clear where unloading ran; a stale tool load there is unloaded', () => {
    info.clear();
    const m = [ask(), ...Array.from({ length: 18 }, (_, n) => bigRound(n)).flat(), ...loadMsgs(0, 'skill', false), ...loadMsgs(1), ...Array.from({ length: 9 }, (_, n) => [call(`s${n}`), res(`s${n}`, 20)]).flat()];
    const out = clearOldResults(m, 150_000, undefined, false, info);
    expect(body(out, 'c0')).toBe(clearedText(40_000)); // the walk cut: unloading ran
    expect(whole(out, 'l0')).toBe(true); // the skill, quiet for over 8 messages, is read and not called
    expect(body(out, 'l1')).toBe(unloadedText('mcp:t1', 2000));
  });

  it('a skill or playbook loaded at the start stays whole in a long chat; of two loads of the same one only the newest stays (W67)', () => {
    info.clear();
    const again = loadMsgs(1, 'skill', false);
    info.set('l1', { id: 'skill:t0', load: true, unloadable: false });
    (again[0]!.blocks[0] as { args: unknown }).args = { id: 'skill:t0' };
    const reads = (from: number) => Array.from({ length: 10 }, (_, n) => bigRound(from + n)).flat();
    const m = [ask(), ...loadMsgs(0, 'skill', false), ...loadMsgs(2, 'playbook', false), ...reads(0), ...again, ...reads(10)];
    const out = clearOldResults(m, 150_000, undefined, false, info);
    expect(body(out, 'c0')).toBe(clearedText(40_000));
    expect(whole(out, 'l2')).toBe(true);
    expect(whole(out, 'l1')).toBe(true);
    expect(body(out, 'l0')).toBe(clearedText(2000));
  });

  it('a clear where the walk cuts nothing leaves stale loads as they are, and the same array comes back', () => {
    info.clear();
    // A long first message makes the history big; the only big result is inside the protected newest ones.
    const m: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'Q'.repeat(8000) }] }, ...loadMsgs(0), ...Array.from({ length: 9 }, (_, n) => [call(`s${n}`), res(`s${n}`, 20)]).flat()];
    expect(tokensOf(m)).toBeGreaterThan(2000);
    expect(clearOldResults(m, 2000, undefined, false, info)).toBe(m);
    expect(whole(m, 'l0')).toBe(true);
  });

  it('under the trigger nothing changes: the same array', () => {
    const m = s1();
    expect(clearOldResults(m, 10_000_000, undefined, false, info)).toBe(m);
  });
});

// ---- through the engine -------------------------------------------------------------------------------------------------------------------------
const TRIGGER = 50_000;
const make = async (wire: (typeof WIRES)[number], at: number, dropOldThinking = false, context = 200_000) => {
  const r = await rig(wire, { host: { settings: { maxCallsPerTurn: 0, clearResultsAt: at } }, manifest: { ...(dropOldThinking ? { dropOldThinking } : {}), models: [{ id: 'm', context, maxOutput: 100 }] } });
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

  it('W30 1: requestTokens counts the whole body (system, tools, messages), tool results only are fewer', async () => {
    expect(requestTokens({ a: 'xxxx' })).toBe(3); // {"a":"xxxx"} is 12 characters
    const { reqs } = await run(0, 1);
    const body = reqs[1]!;
    expect(requestTokens(body)).toBe(Math.ceil(JSON.stringify(body).length / 4));
    expect(requestTokens(body)).toBeGreaterThan(tokens(body)); // system prompt, tools and the call count too
  });

  it('W30 2: a 100k window clears at 75k although the setting is 150k', async () => {
    const r = await make(wire, 150_000, false, 100_000);
    const s = await r.open({ cwd: bigDir() });
    for (let i = 0; i < 40; i++) r.push(READ(i)); // about 3k tokens a round: 120k in all
    r.push({ text: 'ALL DONE' });
    await s.turn('QUESTION ONE');
    const reqs = r.fake.requests.map((x) => x.body);
    const first = reqs.findIndex((b) => JSON.stringify(b.messages).includes('cleared by Reins'));
    expect(first).toBeGreaterThan(0);
    expect(requestTokens(reqs[first]!)).toBeLessThan(75_000);
    expect(Math.max(...reqs.map(tokens))).toBeLessThan(75_000);
  });

  it('W30 2: a 64k window with a long run of Reads clears only a few times', async () => {
    const r = await make(wire, 150_000, false, 64_000);
    const s = await r.open({ cwd: bigDir() });
    for (let i = 0; i < 30; i++) r.push(READ(i)); // about 90k tokens: two or three cycles of growth to 48k and back to 26k
    r.push({ text: 'ALL DONE' });
    await s.turn('QUESTION ONE');
    const reqs = r.fake.requests.map((x) => x.body);
    let breaks = 0;
    for (let i = 1; i < reqs.length; i++) {
      const a = sent(reqs[i - 1]!);
      const b = sent(reqs[i]!);
      if (!a.every((x, j) => x === b[j])) breaks++;
    }
    expect(breaks).toBeGreaterThanOrEqual(1);
    expect(breaks).toBeLessThanOrEqual(4);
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
