// The rule checks of the job-rules block as plain data in, words out: the two-field form and the "each card has a hit near it" form,
// on numbers shaped like the mart01 episode's real props (cards in seconds under `mcards`) and cue list (a top-level array with kinds).
import { describe, expect, it } from 'vitest';
import { ruleReview } from '../src/mods/job-rules/review.js';

const cards = { mcards: [{ rule: 1, kind: 'state', start: 8.892 }, { rule: 2, kind: 'state', start: 12.474 }, { rule: 3, kind: 'state', start: 43.238 }] };
const cues = [{ rule: 0, kind: 'choice', start: 69.117 }, { rule: 1, kind: 'state', start: 8.892 }, { rule: 2, kind: 'state', start: 12.474 }, { rule: 3, kind: 'state', start: 43.238 }];
const rule = (check: unknown) => JSON.stringify([{ id: 'scare', instruction: 'Hit the sound when the rule card shows', appliesTo: ['Scene', 'Sound'], check }]);
const near = { each: { file: 'props.json', list: 'mcards', at: 'start' }, near: { file: 'cues.json', where: { kind: 'state' }, at: 'start' }, fps: 30, within: 1 };
const review = (files: Record<string, unknown>) => ruleReview(['rules.json'], ['props.json', 'cues.json'], 'preview.mp4', (f) => (typeof files[f] === 'string' ? files[f] as string : JSON.stringify(files[f])));

describe('job rule checks', () => {
  it('passes when every card has a hit within the tolerance, and says how many', () => {
    const r = review({ 'rules.json': rule(near), 'props.json': cards, 'cues.json': cues });
    expect(r.blocked).toBe(false);
    expect(r.text).toContain('Passed: all 3 at frames 267, 374, 1297 have a match within 1 frame.');
  });

  it('fails on the first card with no hit near it, naming its frame and the nearest hit', () => {
    const late = cues.map((c) => (c.rule === 2 ? { ...c, start: 12.474 + 0.5 } : c));
    const r = review({ 'rules.json': rule(near), 'props.json': cards, 'cues.json': late });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Failed: frame 374 in props.json has no match in cues.json within 1 frame (nearest 389).');
  });

  it('ignores hits the filter leaves out (a choice cue is not a card hit)', () => {
    const onlyChoice = [{ rule: 0, kind: 'choice', start: 8.892 }];
    const r = review({ 'rules.json': rule(near), 'props.json': { mcards: [cards.mcards[0]] }, 'cues.json': onlyChoice });
    expect(r.text).toContain('Failed: frame 267 in props.json has no match in cues.json within 1 frame (nearest none).');
  });

  it('blocks with missing evidence when a list or a time is not there', () => {
    const r = review({ 'rules.json': rule(near), 'props.json': { cards: [] }, 'cues.json': cues });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Missing evidence: props.json needs a nonempty list mcards with a number start in each item.');
  });

  it('refuses a check that names a file outside the inputs, or a bad tolerance', () => {
    expect(() => review({ 'rules.json': rule({ ...near, near: { ...near.near, file: 'other.json' } }) })).toThrow(/Invalid check for scare/);
    expect(() => review({ 'rules.json': rule({ ...near, within: -1 }) })).toThrow(/Invalid check for scare/);
  });

  it('keeps the two-field form as it was', () => {
    const r = review({ 'rules.json': rule({ file: 'cues.json', fields: ['card', 'hit'] }), 'cues.json': { card: 267, hit: 267 }, 'props.json': {} });
    expect(r.text).toContain('Passed: card and hit at frame 267.');
  });
});
