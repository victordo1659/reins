import { describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Feed, Knot } from '../src/feed.js';
import { hitCmds, knotOf, type Hit } from '../src/find.js';

const row = (seq: number): LogRow => ({ sessionId: 's', seq, ts: seq, runId: 'r', type: 'message', data: {} });
const knot = (key: string, seqs: number[]): Knot => ({
  key, type: 'step', title: key, depth: 0, pass: 1, state: 'done', asking: false, running: false, start: 0, cost: 0, tools: { count: 0 }, beads: seqs.map(row), first: seqs[0] ?? 0,
});
const hit = (o: Partial<Hit> = {}): Hit => ({ sessionId: 'a', seq: 7, ts: 1, who: 'you', title: 'Chat A', snippet: 'a purple otter', at: 9, ...o });

describe('hitCmds', () => {
  it('makes one line per hit: id, group, snippet label, title and speaker hint', () => {
    const openAt = vi.fn();
    const cmds = hitCmds([hit(), hit({ sessionId: 'b', seq: 3, who: 'ai', title: 'Chat B', snippet: 'otters are fine' })], openAt);
    expect(cmds.map((c) => [c.id, c.group, c.label, c.hint])).toEqual([
      ['h:a:7', 'In chats', 'a purple otter', 'Chat A · you'],
      ['h:b:3', 'In chats', 'otters are fine', 'Chat B · AI'],
    ]);
    // a chat nobody named goes by its first words; markdown signs are left out (W64)
    expect(hitCmds([hit({ title: '', snippet: '...**Style:** `format` | adds commas |' })], openAt, () => 'fix the tips')[0]).toMatchObject({ label: '...Style: format | adds commas |', hint: 'fix the tips · you' });
    expect(hitCmds([hit({ snippet: 'a | b || c src/**/*.ts | x | |---|:--| y' })], openAt)[0]!.label).toBe('a | b || c src/**/*.ts | x | y');
    cmds[1]!.run();
    expect(openAt).toHaveBeenCalledWith('b', 3);
  });
});

describe('knotOf', () => {
  const f: Feed = {
    cards: new Map(), asked: new Map(),
    pieces: [
      { type: 'note', row: row(1) },
      { type: 'run', runId: 'r', workflow: 'w', newest: true, state: 'done', items: [{ knot: knot('r:1', [2, 3]) }, { row: row(4) }, { knot: knot('r:2', [5]) }], end: [] },
      { type: 'turn', knot: knot('turn:6', [6, 7]) },
    ],
  };
  it('finds the knot whose beads hold the seq', () => {
    expect(knotOf(f, 3)?.key).toBe('r:1');
    expect(knotOf(f, 5)?.key).toBe('r:2');
    expect(knotOf(f, 7)?.key).toBe('turn:6');
  });
  it('gives undefined for a plain row', () => {
    expect(knotOf(f, 1)).toBeUndefined();
    expect(knotOf(f, 4)).toBeUndefined();
    expect(knotOf(f, 99)).toBeUndefined();
  });
});
