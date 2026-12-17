import { describe, expect, it } from 'vitest';
import * as W from '../src/learn-words.js';

const now = new Date(2026, 11, 17, 18, 0).getTime();
const today = new Date(2026, 11, 17, 14, 2).getTime();
const before = new Date(2026, 11, 16, 9, 30).getTime();

describe('W40 learn words', () => {
  it('the chat lines of spec 2.10', () => {
    expect(W.learned(W.ruleAdded('user', 'Use pnpm, not npm.'), '3f9a')).toBe('Learned a rule in About you: "Use pnpm, not npm." (Undo: /learned 3f9a)');
    expect(W.ruleAdded('project', 'x')).toBe('a rule in This project: "x"');
    expect(W.ruleChanged('user', 'a', 'b')).toBe('a changed rule in About you: "a" is now "b"');
    expect(W.skillFix('release-notes', 'SKILL.md')).toBe('a fix to the skill release-notes (SKILL.md)');
    expect(W.newSkill('skill', 'knockback')).toBe('a new skill knockback');
    expect(W.newSkill('playbook', 'ship')).toBe('a new playbook ship');
    expect(W.learnedElsewhere('user', 'x', 'pdf', '3f9a'))
      .toBe('Learned a rule in About you: "x" (the skill pdf is not in your Reins skills, so Reins did not change it). (Undo: /learned 3f9a)');
    expect(W.dayCapLine(5)).toBe('Reins did not save more lessons today: it already made 5. Change the limit on the Memory page, under Learning.');
    expect(W.DAY_LIMIT).toBe("Reins did not look for lessons in this chat: today's limit for learning is reached.");
    expect(W.PRICED).toBe("Reins did not look for lessons in this chat: it would use this chat's model, which costs more. Give the Judge role a cheap model to turn this on.");
    expect(W.failed(W.BAD_ANSWER)).toBe('Reins could not look for lessons in this chat: the answer was not in the expected form');
  });

  it('the /learned list', () => {
    const rows = [
      { code: '3f9a', at: today, what: 'a rule in About you: "Use pnpm, not npm."', by: 'learn', kind: 'memory', signal: 'model', quote: 'no man, pnpm not npm' },
      { code: 'a1c0', at: before, what: 'a fix to the skill release-notes (SKILL.md)', by: 'learn', kind: 'skill', signal: 'rule', quote: 'new entries go at the top', undone: true },
    ];
    expect(W.learnedList(rows, now)).toBe([
      'What Reins changed about itself, newest first:',
      '3f9a  Today 14:02  a rule in About you: "Use pnpm, not npm."  Why: you said "no man, pnpm not npm"',
      'a1c0  Dec 16 09:30  a fix to the skill release-notes (SKILL.md)  Why: you said "new entries go at the top"  (undone)',
      'Undo one with /learned and its code.',
      'Memory changes made elsewhere (kept notes, tidy) are on the Memory page.',
    ].join('\n'));
    const many = Array.from({ length: 18 }, () => rows[0]!);
    const out = W.learnedList(many, now).split('\n');
    expect(out.filter((l) => l.startsWith('3f9a'))).toHaveLength(15);
    expect(out).toContain('And 3 more on the Memory page.');
    expect(W.learnedList([], now)).toBe('Reins has not changed anything about itself yet.');
  });

  it('why words', () => {
    expect(W.why({ by: 'learn', kind: 'memory', signal: 'stop', quote: 'q' })).toBe('Why: you stopped it and said "q"');
    expect(W.why({ by: 'agent', kind: 'skill' })).toBe('Why: the agent saved it in a chat');
    expect(W.why({ by: 'review', kind: 'skill' })).toBe('Why: the chat review saved it');
    expect(W.why({ by: 'agent', kind: 'knowl' })).toBe('Why: the agent saved it in a chat  (undo on the Memory page)');
  });

  it('the answers to /learned <code>', () => {
    expect(W.undone('a new skill x')).toBe('Undone: a new skill x.');
    expect(W.undone('a rule in This project: "x."')).toBe('Undone: a rule in This project: "x."');
    expect(W.unknownCode('zzzz')).toBe('There is no change with the code zzzz. Type /learned to see the codes.');
  });

  it('no string has an em dash or a "{"', () => {
    const row = { code: 'c', at: today, what: 'w', by: 'learn', kind: 'knowl', signal: 'model', quote: 'q', undone: true };
    const all: string[] = Object.values(W).map((v) => (typeof v === 'string' ? v : ''));
    all.push(
      W.learned('w', 'c'), W.ruleAdded('user', 't'), W.ruleChanged('project', 'o', 't'), W.skillFix('n', 'f'), W.newSkill('skill', 'n'),
      W.learnedElsewhere('project', 't', 'n', 'c'), W.dayCapLine(1), W.failed('why'), W.why(row), W.learnedList(Array(16).fill(row), now),
      W.learnedList([], now), W.undone('w'), W.unknownCode('c'),
    );
    for (const s of all) expect(s).not.toMatch(/[—{]/);
  });
});
