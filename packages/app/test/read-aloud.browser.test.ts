import { describe, it, expect, vi, beforeEach } from 'vitest';

const speak = vi.fn();
const blobUrl = vi.fn();
vi.mock('../src/api.js', () => ({ speak: (...a: unknown[]) => speak(...a), blobUrl: (...a: unknown[]) => blobUrl(...a), mediaPath: (s: string) => `/api/media/${s}`, uploadMedia: vi.fn(), transcribe: vi.fn() }));

const { readAloud, stopReading } = await import('../src/voice.js');

const made: Array<{ src: string; pause: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; onended?: () => void }> = [];
const make = (src: string) => { const a = { src, pause: vi.fn(), play: vi.fn(async () => {}), onended: undefined as undefined | (() => void) }; made.push(a); return a as unknown as HTMLAudioElement; };

beforeEach(() => {
  stopReading();
  made.length = 0;
  speak.mockReset().mockResolvedValue({ sha: 'b'.repeat(64) });
  blobUrl.mockReset().mockResolvedValue('blob:read');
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
});
