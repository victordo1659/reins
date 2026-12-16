// The rule checks of the job-rules block as plain data in, words out: the two-field form and the "each card has a hit near it" form,
// on numbers shaped like the mart01 episode's real props (cards in seconds under `mcards`) and cue list (a top-level array with kinds).
import { describe, expect, it } from 'vitest';
import { ruleReview } from '../src/mods/job-rules/review.js';

const cards = { mcards: [{ rule: 1, kind: 'state', start: 8.892 }, { rule: 2, kind: 'state', start: 12.474 }, { rule: 3, kind: 'state', start: 43.238 }] };
const cues = [{ rule: 0, kind: 'choice', start: 69.117 }, { rule: 1, kind: 'state', start: 8.892 }, { rule: 2, kind: 'state', start: 12.474 }, { rule: 3, kind: 'state', start: 43.238 }];
const rule = (check: unknown) => JSON.stringify([{ id: 'scare', instruction: 'Hit the sound when the rule card shows', appliesTo: ['Scene', 'Sound'], check }]);
const near = { each: { file: 'props.json', list: 'mcards', at: 'start' }, near: { file: 'cues.json', where: { kind: 'state' }, at: 'start' }, fps: 30, within: 1 };
const review = (files: Record<string, unknown>) => ruleReview(['rules.json'], ['props.json', 'cues.json'], 'preview.mp4', { read: (f) => (typeof files[f] === 'string' ? files[f] as string : JSON.stringify(files[f])) });

describe('job rule checks', () => {
  it('passes when every card has a hit within the tolerance, and says how many', async () => {
    const r = await review({ 'rules.json': rule(near), 'props.json': cards, 'cues.json': cues });
    expect(r.blocked).toBe(false);
    expect(r.text).toContain('Passed: all 3 at frames 267, 374, 1297 have a match within 1 frame.');
  });

  it('fails on the first card with no hit near it, naming its frame and the nearest hit', async () => {
    const late = cues.map((c) => (c.rule === 2 ? { ...c, start: 12.474 + 0.5 } : c));
    const r = await review({ 'rules.json': rule(near), 'props.json': cards, 'cues.json': late });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Failed: frame 374 in props.json has no match in cues.json within 1 frame (nearest 389).');
  });

  it('ignores hits the filter leaves out (a choice cue is not a card hit)', async () => {
    const onlyChoice = [{ rule: 0, kind: 'choice', start: 8.892 }];
    const r = await review({ 'rules.json': rule(near), 'props.json': { mcards: [cards.mcards[0]] }, 'cues.json': onlyChoice });
    expect(r.text).toContain('Failed: frame 267 in props.json has no match in cues.json within 1 frame (nearest none).');
  });

  it('blocks with missing evidence when a list or a time is not there', async () => {
    const r = await review({ 'rules.json': rule(near), 'props.json': { cards: [] }, 'cues.json': cues });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Missing evidence: props.json needs a nonempty list mcards with a number start in each item.');
  });

  it('refuses a check that names a file outside the inputs, or a bad tolerance', async () => {
    await expect(review({ 'rules.json': rule({ ...near, near: { ...near.near, file: 'other.json' } }) })).rejects.toThrow(/Invalid check for scare/);
    await expect(review({ 'rules.json': rule({ ...near, within: -1 }) })).rejects.toThrow(/Invalid check for scare/);
  });

  it('keeps the two-field form as it was', async () => {
    const r = await review({ 'rules.json': rule({ file: 'cues.json', fields: ['card', 'hit'] }), 'cues.json': { card: 267, hit: 267 }, 'props.json': {} });
    expect(r.text).toContain('Passed: card and hit at frame 267.');
  });
});

const heard = { heard: 'mix.wav', cues: { file: 'cues.json', at: 'start' }, fps: 30, within: 3 };
const listen = (check: unknown, list: unknown = [{ start: 0.6 }]) => ruleReview(['rules.json'], ['mix.wav', 'cues.json'], 'preview.mp4', { read: (f) => JSON.stringify(f === 'rules.json' ? JSON.parse(rule(check)) : list) });

describe('the heard check, before anything is measured', () => {
  it.each([
    ['a file that is neither an input nor the preview', { ...heard, heard: 'other.wav' }],
    ['within under 0', { ...heard, within: -1 }],
    ['floor over 0', { ...heard, floor: 5 }],
    ['no fps', { ...heard, fps: undefined }],
    ['rise, which is not built', { ...heard, rise: 2 }],
    ['a second kind of check', { ...heard, each: near.each }],
  ])('refuses %s', async (_name, check) => {
    await expect(listen(check)).rejects.toThrow(/Invalid check for scare/);
  });

  it('refuses over 300 cues', async () => {
    await expect(listen(heard, Array.from({ length: 301 }, (_, i) => ({ start: i })))).rejects.toThrow('Use at most 300 cues in one sound check.');
  });

  it('accepts the preview, and blocks when there is no file to measure', async () => {
    const r = await listen({ ...heard, heard: 'preview.mp4' });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Missing evidence: preview.mp4 was not measured.');
  });
});
