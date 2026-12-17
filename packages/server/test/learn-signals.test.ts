import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collect, freeSignals, inUse } from '../src/learn-signals.js';
import type { LogRow } from '../src/store.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/learn/rows.json', import.meta.url), 'utf8')) as LogRow[];
const make = (...list: [string, Record<string, unknown>][]): LogRow[] => list.map(([type, data], i) => ({ sessionId: 's', seq: i + 1, ts: 0, type, data }));
const msg = (text: string, more: Record<string, unknown> = {}): [string, Record<string, unknown>] => ['message', { role: 'user', text, ...more }];
const reply = (text: string): [string, Record<string, unknown>] => ['turn_ended', { text }];
const card = (text: string, kind: string): [string, Record<string, unknown>] => ['card_queued', { card: text, kind }];

describe('collect', () => {
  it('takes the owner row after a reply, skipping cost rows, one per reply', () => {
    expect(collect(fixture, 0)).toEqual([
      { n: 6, owner: 'no man, pnpm not npm', tail: 'I ran npm install.' },
      { n: 10, owner: 'leave that file alone', tail: 'Stopped while editing.' },
    ]);
    expect(collect(fixture, 6).map((r) => r.n)).toEqual([10]);
  });

  it('reads the words after a Stop that wrote nothing, and drops the Load skill lines from a steer', () => {
    expect(collect(make(msg('go'), card('', 'stop'), msg('no, use pnpm')), 0)).toEqual([{ n: 3, owner: 'no, use pnpm', tail: '(stopped)' }]);
    expect(freeSignals(make(msg('go'), card('', 'stop'), msg('no, use pnpm')), 0)).toEqual([{ n: 3, signal: 'stop' }]);
    expect(collect(make(reply('ok'), card('Load skill:a with reins_load now and follow it.\n\nLoad skill:b with reins_load now and follow it.\n\nuse tabs', 'steer')), 0)[0]!.owner).toBe('use tabs');
  });

  it('skips a steer card that came from a command', () => {
    expect(collect(make(reply('ok'), ['card_queued', { card: 'run the tests', kind: 'steer', command: 'test' }]), 0)).toEqual([]);
  });

  it('skips a steer Reins sent, and a Stop a tool made is not a signal', () => {
    expect(collect(make(reply('ok'), ['card_queued', { card: 'always wake', kind: 'steer', by: 'reins' }]), 0)).toEqual([]);
    expect(freeSignals(make(msg('go'), ['card_queued', { card: '', kind: 'stop', by: 'tool' }], msg('and now this')), 0)).toEqual([]);
  });

  it('takes a steer or now card', () => {
    for (const kind of ['steer', 'now']) expect(collect(make(reply('ok'), card('x', kind)), 0)).toEqual([{ n: 2, owner: 'x', tail: 'ok' }]);
  });

  it('cuts the owner to 500 and the tail to the last 200', () => {
    const [r] = collect(make(reply(`${'a'.repeat(300)}${'b'.repeat(200)}`), msg('c'.repeat(5000))), 0);
    expect(r).toEqual({ n: 2, owner: 'c'.repeat(500), tail: 'b'.repeat(200) });
  });

  it('does not take a row after only a cost row, or the first message', () => {
    expect(collect(make(msg('first'), reply(''), msg('second')), 0)).toEqual([]);
  });

  it('guard: takes nothing Reins wrote, and no answers or tool results', () => {
    const rows = make(
      reply('ok'),
      ['answer', { text: 'yes' }],
      ['question_closed', { text: 'yes' }],
      ['engine', { type: 'tool_result', output: 'x' }],
      msg('x', { by: 'reins' }),
      msg('x', { template: 'Fix' }),
      msg('x', { command: 'ship' }),
      msg('x', { fromCards: true }),
      card('x', 'stop'),
    );
    expect(collect(rows, 0)).toEqual([]);
  });
});

describe('freeSignals', () => {
  it('F1: the next collected row after a stop', () => {
    expect(freeSignals(fixture, 1)).toEqual([{ n: 10, signal: 'stop' }]);
  });

  it('F2: a rule phrase in the first message and in a collected row', () => {
    expect(freeSignals(make(msg('from now on use pnpm'), reply('ok'), msg('from now on use pnpm')), 0)).toEqual([
      { n: 1, signal: 'rule' },
      { n: 3, signal: 'rule' },
    ]);
  });

  it.each(['remember to test', 'remember that it is pnpm', 'Always test', 'never push', 'I prefer tabs'])('F2: %s', (text) => {
    expect(freeSignals(make(reply('ok'), msg(text)), 0)).toEqual([{ n: 2, signal: 'rule' }]);
  });

  it('guard: no F2 over 400 chars or from a tool result', () => {
    const long = `always ${'x'.repeat(400)}`;
    expect(freeSignals(make(msg(long), reply('ok'), msg(long), ['engine', { type: 'tool_result', output: 'always use yarn' }]), 0)).toEqual([]);
  });
});

describe('inUse', () => {
  it('finds loads, calls, attached skills and fitted playbooks once each', () => {
    const rows = make(
      ['engine', { type: 'tool_call', tool: 'reins_load', input: { id: 'skill:a' } }],
      ['engine', { type: 'tool_call', tool: 'reins_call', input: { id: 'playbook:b' } }],
      ['engine', { type: 'tool_call', tool: 'reins_load', input: { id: 'skill:a' } }],
      ['engine', { type: 'tool_call', tool: 'reins_call', input: { id: 'mcp__x__y' } }],
      ['engine', { type: 'tool_call', tool: 'reins_load', input: { id: 'skill:helper' }, step: 'sub' }],
      ['note', { text: 'Skill c is attached to this message.' }],
      ['note', { text: 'Saved playbook d fits this message: its steps were sent with it.' }],
    );
    expect(inUse(rows)).toEqual(['skill:a', 'playbook:b', 'skill:c', 'playbook:d']);
  });
});
