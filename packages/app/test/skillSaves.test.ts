import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { addSkill, parseSkills, removeSkill, suggestFor } from '../src/skillNames.js';
import { coveredBy, skillNote, skillWords, undoneSeqs, unifiedDiff } from '../src/skillSaves.js';

const row = (seq: number, data: unknown, type = 'note'): LogRow => ({ seq, sessionId: 's', ts: 0, type, data } as LogRow);

describe('the step skills field', () => {
  it('reads and writes the text `a, b`', () => {
    expect(parseSkills(' a , b,, c')).toEqual(['a', 'b', 'c']);
    expect(removeSkill('a, b, c', 'b')).toBe('a, c');
    expect(addSkill('a', 'b')).toEqual({ text: 'a, b' });
    expect(addSkill('', 'b')).toEqual({ text: 'b' });
    expect(addSkill('a, b', 'a')).toEqual({ text: 'a, b' });   // a name already there is not added twice
  });

  it('refuses a bad name and a sixth name, with words', () => {
    expect(addSkill('a', 'Not Valid').error).toMatch(/lowercase/);
    expect(addSkill('a, b, c, d, e', 'f').error).toMatch(/at most 5/);
  });

  it('suggests installed names: typing filters, prefix first, chosen ones left out, at most 8', () => {
    const names = ['csv-report', 'my-csv', 'release', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9'];
    expect(suggestFor(names, [], 'csv')).toEqual(['csv-report', 'my-csv']);
    expect(suggestFor(names, ['csv-report'], 'CSV')).toEqual(['my-csv']);
    expect(suggestFor(names, [], '')).toHaveLength(8);
    expect(suggestFor(names, [], 'zzz')).toEqual([]);
  });
});

describe('the saved skill line', () => {
  it('says Saved for a new skill and Fixed with the file for a change', () => {
    expect(skillWords({ skill: 'csv', action: 'create' })).toBe('Saved skill csv');
    expect(skillWords({ skill: 'csv', action: 'playbook' })).toBe('Saved skill csv');
    expect(skillWords({ skill: 'csv', action: 'patch', file: 'SKILL.md' })).toBe('Fixed skill csv (SKILL.md)');
    expect(skillWords({ skill: 'csv', action: 'file', file: 'references/a.md' })).toBe('Fixed skill csv (references/a.md)');
  });

  it('knows a skill note from other notes, and an undone save by the undo row', () => {
    expect(skillNote(row(1, { text: 'x', skill: 'csv' }))?.skill).toBe('csv');
    expect(skillNote(row(2, { text: 'x' }))).toBeUndefined();
    expect(skillNote(row(3, { skill: 'csv' }, 'engine'))).toBeUndefined();
    expect([...undoneSeqs([row(1, { skill: 'csv' }), row(5, { text: 'Undid', undid: 1 })])]).toEqual([1]);
  });

  it('a review covers the saves it made after the review before it', () => {
    const rows = [
      row(1, { skill: 'old', by: 'review' }), row(2, { review: true, text: 'r1' }),
      row(3, { skill: 'mine', action: 'create' }),   // the chat's own save: not the review's
      row(4, { skill: 'new', by: 'review' }), row(5, { review: true, text: 'r2' }),
    ];
    expect(coveredBy(rows, rows[1]!).map((r) => r.seq)).toEqual([1]);
    expect(coveredBy(rows, rows[4]!).map((r) => r.seq)).toEqual([4]);
  });
});

describe('unifiedDiff', () => {
  it('shows a changed line as removed then added, with context', () => {
    expect(unifiedDiff('a\nb\nc\n', 'a\nB\nc\n')).toBe('@@\n a\n-b\n+B\n c\n');
  });
  it('a new file is all added; a removed one all removed; the same text is no diff', () => {
    expect(unifiedDiff(null, 'a\nb\n')).toBe('@@\n+a\n+b\n');
    expect(unifiedDiff('a\n', null)).toBe('@@\n-a\n');
    expect(unifiedDiff('a\n', 'a\n')).toBe('');
  });
  it('leaves far apart changes with a mark between and drops the long middle', () => {
    const base = Array.from({ length: 20 }, (_, n) => `l${n}`);
    const next = base.map((l, n) => (n === 0 || n === 19 ? `${l}!` : l));
    const d = unifiedDiff(base.join('\n'), next.join('\n'));
    expect(d.match(/@@/g)).toHaveLength(2);
    expect(d).not.toContain(' l10');
  });
});
