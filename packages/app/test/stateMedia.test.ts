import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { initial, reduceAll } from '../src/state.js';

const png = { kind: 'image', mime: 'image/png', name: 'shot.png', size: 10, sha: 'a'.repeat(64), tokens: 1600 } as const;
const row = (seq: number, data: object): LogRow => ({ sessionId: 's1', seq, ts: 1000 * seq, type: 'engine', data });

describe('state: tool result media', () => {
  it('keeps the media of a tool result with its result', () => {
    const s = reduceAll(initial(), [row(1, { type: 'tool_call', tool: 'Read', input: {} }), row(2, { type: 'tool_result', tool: 'Read', output: 'ok', media: [png] })], 0).sessions.s1!;
    expect(s.calls[1]).toMatchObject({ result: 'ok', media: [png] });
  });
  it('has no media field when the result has none', () => {
    const s = reduceAll(initial(), [row(1, { type: 'tool_call', tool: 'Read', input: {} }), row(2, { type: 'tool_result', tool: 'Read', output: 'ok' })], 0).sessions.s1!;
    expect('media' in s.calls[1]!).toBe(false);
  });
});