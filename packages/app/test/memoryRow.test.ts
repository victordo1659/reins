import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { memoryText, render } from '../src/rows/memory.js';

const row = (data: Record<string, unknown>): LogRow => ({ sessionId: 's', seq: 1, ts: 1001, runId: 'r1', type: 'memory', data });
const sess = { id: 's', cwd: '/w' } as Sess;
const ctx = { sess, act: { answer: () => Promise.resolve(), resume: () => undefined } } as Ctx;

describe('memory row', () => {
  it('memoryText gives the words of spec 4.5 for each kind of row', () => {
    expect(memoryText({ op: 'recall', backend: 'b', items: [{ id: '1', kind: 'k', title: 'T' }], tokens: 410, ms: 31 })).toBe('Recalled 1 note, 410 tokens, 31 ms');
    expect(memoryText({ op: 'recall', backend: 'b', items: [{ id: '1', kind: 'k', title: 'T' }, { id: '2', kind: 'k', title: 'U' }], tokens: 820, ms: 12 })).toBe('Recalled 2 notes, 820 tokens, 12 ms');
    expect(memoryText({ op: 'recall', backend: 'b', items: [], tokens: 0, ms: 5 })).toBe('No notes for this');
    expect(memoryText({ op: 'recall', backend: 'b', skipped: 'Memory is starting.' })).toBe('No memory for this reply: Memory is starting.');
    expect(memoryText({ op: 'store', by: 'reins', backend: 'b', skipped: 'Another run of this playbook wrote its note first.' })).toBe('Not remembered: Another run of this playbook wrote its note first.');
    expect(memoryText({ op: 'store', by: 'reins', backend: 'b', items: [{ kind: 'k', title: 'Playbook upload-retry finished' }] })).toBe('Remembered: Playbook upload-retry finished');
    expect(memoryText({ op: 'store', by: 'agent', backend: 'b', agent: 'Sonnet', tool: 'Write' })).toBe('Sonnet wrote to memory (Write)');
    expect(memoryText({ op: 'feedback', by: 'reins', backend: 'b', useful: false, items: [{ kind: '', title: 'T' }] })).toBe('Marked not useful: T');
    expect(memoryText({ op: 'recall', backend: 'b', error: 'boom' })).toBe('Memory failed: boom');
  });

  it('memoryText says the preferences sent (P16)', () => {
    const it1 = { id: '1', kind: 'k', title: 'T' };
    expect(memoryText({ op: 'recall', backend: 'b', items: [it1], tokens: 410, ms: 31, prefs: 2 })).toBe('Recalled 1 note, 410 tokens, 31 ms, 2 preferences');
    expect(memoryText({ op: 'recall', backend: 'b', items: [it1], tokens: 410, ms: 31, prefs: 1 })).toBe('Recalled 1 note, 410 tokens, 31 ms, 1 preference');
    expect(memoryText({ op: 'recall', backend: 'b', tokens: 9, ms: 1, prefs: 1 })).toBe('Sent 1 preference, 9 tokens');
    expect(memoryText({ op: 'recall', backend: 'b', items: [], tokens: 9, ms: 1, prefs: 1 })).toBe('Sent 1 preference, 9 tokens');
    expect(memoryText({ op: 'recall', backend: 'b', tokens: 9, ms: 1, prefs: 3 })).toBe('Sent 3 preferences, 9 tokens');
    expect(memoryText({ op: 'recall', backend: 'b', skipped: 'Memory is starting.', prefs: 1 })).toBe('No memory for this reply: Memory is starting.; sent 1 preference');
    expect(memoryText({ op: 'recall', backend: 'b', error: 'boom', prefs: 2 })).toBe('Memory failed: boom; sent 2 preferences');
  });

  it('a recall row with feedback has a Useful and a Not useful button per item with an id, none for an item without one', () => {
    const html = renderToStaticMarkup(render(row({ op: 'recall', backend: 'b', feedback: true, items: [{ id: 'a1', kind: 'k', title: 'T' }, { kind: 'k', title: 'L0' }], tokens: 5, ms: 1 }), ctx));
    expect(html.match(/>Useful<\/button>/g)).toHaveLength(1);
    expect(html.match(/>Not useful<\/button>/g)).toHaveLength(1);
    expect(html).toContain('class="row mem-row"');
    expect(html).not.toContain('style=');
  });

  it('without feedback the row has no buttons', () => {
    const html = renderToStaticMarkup(render(row({ op: 'recall', backend: 'b', items: [{ id: 'a1', kind: 'k', title: 'T' }], tokens: 5, ms: 1 }), ctx));
    expect(html).not.toContain('</button>');
    expect(html).toContain('class="row mem-row"');
  });

  it('the recall row lists the preferences sent', () => {
    const none = renderToStaticMarkup(render(row({ op: 'recall', backend: 'b', tokens: 9, ms: 1, prefs: 2 }), ctx));
    expect(none).not.toContain('<details>');
    const only = renderToStaticMarkup(render(row({ op: 'recall', backend: 'b', tokens: 9, ms: 1, prefs: 2, prefItems: [{ id: 'p1', title: 'always use two decimals' }, { id: 'p2', title: 'no tabs' }] }), ctx));
    expect(only).toContain('<details>');
    expect(only).toContain('always use two decimals');
    expect(only).toContain('no tabs');
    const both = renderToStaticMarkup(render(row({ op: 'recall', backend: 'b', items: [{ id: 'a1', kind: 'k', title: 'A note' }], tokens: 9, ms: 1, prefs: 1, prefItems: [{ id: 'p1', title: 'always use two decimals' }] }), ctx));
    expect(both).toContain('A note');
    expect(both).toContain('always use two decimals');
  });

  it('a memory file row says each change in the words of the spec', () => {
    const file = (changes: unknown[]) => ({ op: 'file', by: 'agent', changes }) as never;
    expect(memoryText(file([{ target: 'user', op: 'add', text: 'Uses tabs.' }]))).toBe('Saved to your profile: Uses tabs.');
    expect(memoryText(file([{ target: 'project', op: 'add', text: 'Tests use vitest.' }]))).toBe('Saved to project memory: Tests use vitest.');
    expect(memoryText(file([{ target: 'project', op: 'replace', old: 'Uses npm.', text: 'Uses pnpm.' }]))).toBe('Changed in project memory: Uses npm. to Uses pnpm.');
    expect(memoryText(file([{ target: 'user', op: 'replace', old: 'a', text: 'b' }]))).toBe('Changed in your profile: a to b');
    expect(memoryText(file([{ target: 'project', op: 'remove', old: 'Uses npm.' }]))).toBe('Removed from project memory: Uses npm.');
    expect(memoryText(file([{ target: 'user', op: 'remove', old: 'x' }]))).toBe('Removed from your profile: x');
  });

  it('a file row with several changes draws one line each, in one row', () => {
    const h = renderToStaticMarkup(render(row({ op: 'file', by: 'agent', changes: [{ target: 'user', op: 'add', text: 'A.' }, { target: 'project', op: 'remove', old: 'B.' }] }), ctx));
    expect(h).toContain('class="row mem-row"');
    expect(h).toContain('Saved to your profile: A.');
    expect(h).toContain('Removed from project memory: B.');
    expect(h).not.toContain('</button>');
  });

  it('an old row with prefs still draws as before', () => {
    expect(memoryText({ op: 'recall', backend: 'b', tokens: 9, ms: 1, prefs: 2 })).toBe('Sent 2 preferences, 9 tokens');
  });

  // Served words of Knowl 5.28.1 (plan section 0): none may be a quoted literal in the row file.
  const SERVED = ['fact', 'decision', 'goal', 'constraint', 'architecture', 'state', 'skill', 'active', 'deprecated', 'rejected', 'archived', 'superseded'];
  const bites = (text: string) => /knowl/i.test(text) || SERVED.some((w) => new RegExp(`(['"\`])${w}\\1`).test(text));
  it('the row file holds no Knowl word and no served word as a quoted literal', () => {
    expect(bites(readFileSync(new URL('../src/rows/memory.tsx', import.meta.url), 'utf8'))).toBe(false);
  });
  it('the served-word check bites on planted text and passes clean text', () => {
    expect(bites("const c = 'active';")).toBe(true);
    expect(bites('// Knowl stores it')).toBe(true);
    expect(bites("const c = 'ok';")).toBe(false);
  });
});
