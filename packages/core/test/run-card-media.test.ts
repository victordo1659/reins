// W25 G: a steer card can carry media; a text card stays a plain string, in the queue and in the snapshot.
import { describe, expect, it } from 'vitest';
import { FakeEngine, Run, type Media } from '../src/index.js';
import { phase, workflow } from './wf3b.js';

const m: Media = { kind: 'image', mime: 'image/png', name: 'shot.png', size: 10, sha: 'a'.repeat(64), tokens: 1600 };
const make = () => { const engine = new FakeEngine(); return { engine, run: new Run({ workflow: workflow([phase('a')]), engine }) }; };

describe('cards with media', () => {
  it('a steer with media is { text, media } in the queue and the snapshot; a text steer is a string; card_queued logs the media', () => {
    const { run } = make();
    run.queueCard('plain');
    run.queueCard('look', 'steer', 'live', [m]);
    expect(run.snapshot().pendingCards).toEqual(['plain', { text: 'look', media: [m] }]);
    expect(run.getEvents().find((e) => e.type === 'card_queued' && e.data?.card === 'look')?.data?.media).toEqual([m]);
    expect(run.getEvents().find((e) => e.type === 'card_queued' && e.data?.card === 'plain')?.data).not.toHaveProperty('media');
    expect(run.takeCards()).toEqual(['plain', { text: 'look', media: [m] }]);
    expect(run.takeCards()).toEqual([]);
  });

  it('cards waiting at a turn go into its text, and their media go to the engine with it', async () => {
    const { run, engine } = make();
    run.queueCard('look', 'steer', 'live', [m]);
    await run.step();
    expect(engine.receivedMedia[0]).toEqual([m]);
    expect(run.snapshot().pendingCards).toEqual([]);
  });

  it('a turn with no media passes none', async () => {
    const { run, engine } = make();
    run.queueCard('plain');
    await run.step();
    expect(engine.receivedMedia[0]).toBeUndefined();
  });
});
