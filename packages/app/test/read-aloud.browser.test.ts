import { describe, it, expect, vi, beforeEach } from 'vitest';

const speak = vi.fn();
const blobUrl = vi.fn();
const forget = vi.fn();
vi.mock('../src/api.js', () => ({ speak: (...a: unknown[]) => speak(...a), blobUrl: (...a: unknown[]) => blobUrl(...a), mediaPath: (s: string) => `/api/media/${s}`, forgetBlobUrl: (...a: unknown[]) => forget(...a), uploadMedia: vi.fn(), transcribe: vi.fn() }));

const { readAloud, stopReading } = await import('../src/voice.js');

const made: Array<{ src: string; pause: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; onended?: () => void }> = [];
const make = (src: string) => { const a = { src, pause: vi.fn(), play: vi.fn(async () => {}), onended: undefined as undefined | (() => void) }; made.push(a); return a as unknown as HTMLAudioElement; };

beforeEach(() => {
  stopReading();
  made.length = 0;
  speak.mockReset().mockResolvedValue({ sha: 'b'.repeat(64) });
  blobUrl.mockReset().mockResolvedValue('blob:read');
  forget.mockReset();
});

describe('read aloud', () => {
  it('one speak call; plays the blob url read with the token, never /api/media/', async () => {
    await readAloud('s1', 'Good morning', vi.fn(), make);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith('s1', 'Good morning');
    expect(blobUrl).toHaveBeenCalledWith(`/api/media/${'b'.repeat(64)}`);
    expect(made[0]!.src).toBe('blob:read');
    expect(made[0]!.src).not.toContain('/api/media/');
    expect(made[0]!.play).toHaveBeenCalledOnce();
  });

  it('a second press stops it', async () => {
    const end = vi.fn();
    await readAloud('s1', 'hi', end, make);
    stopReading();
    expect(made[0]!.pause).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
  });

  it('another message\'s press stops the first', async () => {
    const first = vi.fn();
    await readAloud('s1', 'one', first, make);
    await readAloud('s1', 'two', vi.fn(), make);
    expect(made[0]!.pause).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledOnce();
    expect(made[1]!.pause).not.toHaveBeenCalled();
  });

  it('when a sound ends, end runs and a later stop does nothing', async () => {
    const end = vi.fn();
    await readAloud('s1', 'hi', end, make);
    made[0]!.onended!();
    stopReading();
    expect(end).toHaveBeenCalledOnce();
    expect(made[0]!.pause).not.toHaveBeenCalled();
  });

  it('a failed speak throws its words and plays nothing', async () => {
    speak.mockRejectedValue(new Error('No speech row is ready.'));
    await expect(readAloud('s1', 'hi', vi.fn(), make)).rejects.toThrow('No speech row is ready.');
    expect(made).toHaveLength(0);
  });

  /** A speak call that answers when `answer(sha)` is called, so answers can come back in any order. */
  const late = () => {
    const answers: Array<(sha: string) => void> = [];
    speak.mockReset().mockImplementation(() => new Promise((r) => { answers.push((sha) => r({ sha: sha.repeat(64) })); }));
    return answers;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('the latest press wins when the answers come back out of order: only it plays, the stale sound is released', async () => {
    const answers = late();
    const endA = vi.fn(), endB = vi.fn();
    const a = readAloud('s1', 'one', endA, make);
    const b = readAloud('s1', 'two', endB, make);
    expect(endA).toHaveBeenCalledOnce(); // A was replaced: its button comes back at once
    answers[1]!('b'); await tick();      // B answers first and plays
    answers[0]!('a');                    // then A answers late
    expect(await b).toBe(true);
    expect(await a).toBe(false);
    expect(made).toHaveLength(1);
    expect(made[0]!.play).toHaveBeenCalledOnce();
    expect(forget).toHaveBeenCalledWith(`/api/media/${'a'.repeat(64)}`);
    expect(forget).not.toHaveBeenCalledWith(`/api/media/${'b'.repeat(64)}`);
    expect(endB).not.toHaveBeenCalled();
  });

  it('stop while the sound is still being made plays nothing, ends the request and releases the sound', async () => {
    const answers = late();
    const end = vi.fn();
    const p = readAloud('s1', 'one', end, make);
    stopReading();
    expect(end).toHaveBeenCalledOnce();
    answers[0]!('c');
    expect(await p).toBe(false);
    expect(made).toHaveLength(0);
    expect(forget).toHaveBeenCalledWith(`/api/media/${'c'.repeat(64)}`);
    expect(end).toHaveBeenCalledOnce();
  });

  it('a stale request that fails after it was stopped is quiet; a current one still throws', async () => {
    let fail!: (e: Error) => void;
    speak.mockReset().mockImplementation(() => new Promise((_, rej) => { fail = rej; }));
    const p = readAloud('s1', 'one', vi.fn(), make);
    stopReading();
    fail(new Error('late boom'));
    expect(await p).toBe(false);
  });

  it('the object url is released when the sound ends or is stopped', async () => {
    await readAloud('s1', 'hi', vi.fn(), make);
    made[0]!.onended!();
    expect(forget).toHaveBeenCalledWith(`/api/media/${'b'.repeat(64)}`);
    forget.mockReset();
    await readAloud('s1', 'again', vi.fn(), make);
    stopReading();
    expect(forget).toHaveBeenCalledOnce();
  });
});