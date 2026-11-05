// W2 B5: the safety rule for structural edits (D14). Only an error that is new refuses an edit; a new warning applies and is said in the note.
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '@reins/core';
import { CODE_TAB } from '../src/editorState.js';
import { blocked, newErrors, newWarnings } from '../src/safety.js';

const d = (severity: Diagnostic['severity'], message: string, line = 1): Diagnostic => ({ severity, message, pos: { line, col: 1 } as Diagnostic['pos'] });

describe('newErrors', () => {
  it('a new warning is not in it, so the edit applies', () => {
    const after = [d('warning', 'This step has an empty prompt.')];
    expect(newErrors([], after)).toEqual([]);
    expect(newWarnings([], after)).toEqual(['This step has an empty prompt.']);
  });
  it('a new error is in it, so the edit is not applied', () => {
    expect(newErrors([d('warning', 'w')], [d('warning', 'w'), d('error', 'Unknown step: x')])).toEqual(['Unknown step: x']);
  });
  it('a message twice in after and once in before counts once', () => {
    const e = d('error', 'same');
    expect(newErrors([e], [e, { ...e, pos: { line: 9, col: 1 } as Diagnostic['pos'] }])).toEqual(['same']);
    expect(newErrors([e, e], [e, e])).toEqual([]);
  });
  it('an error that was there and moved line is not new', () => {
    expect(newErrors([d('error', 'x', 3)], [d('error', 'x', 7)])).toEqual([]);
  });
});

describe('blocked', () => {
  it('says "Fix it in Code first" (the tab\'s own words) while an error exists', () => {
    expect(blocked([d('warning', 'w'), d('error', 'e')])).toBe(`Fix it in ${CODE_TAB} first`);
    expect(CODE_TAB).toBe('Code');
  });
  it('is undefined with no error', () => {
    expect(blocked([])).toBeUndefined();
    expect(blocked([d('warning', 'w')])).toBeUndefined();
  });
});
