import { describe, it, expect, vi, beforeEach } from 'vitest';

const uploadMedia = vi.fn();
const transcribe = vi.fn();
const post = vi.fn();
vi.mock('../src/api.js', () => ({ uploadMedia: (...a: unknown[]) => uploadMedia(...a), transcribe: (...a: unknown[]) => transcribe(...a), post: (...a: unknown[]) => post(...a), speak: vi.fn(), blobUrl: vi.fn(), forgetBlobUrl: vi.fn(), mediaPath: (s: string) => `/api/media/${s}` }));

const { hasMic, record, dictate, micControl } = await import('../src/voice.js');

/** A fake recorder: start does nothing, stop sends one chunk then onstop. */
class FakeRecorder {
  static isTypeSupported = () => true;
  static last: FakeRecorder;
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  started = false;
  constructor(public stream: unknown, public opts?: { mimeType: string }) { FakeRecorder.last = this; }
  start() { this.started = true; }
  stop() { this.ondataavailable?.({ data: new Blob(['abc']) }); this.onstop?.(); }
}
const track = () => ({ stop: vi.fn() });
const env = (tracks = [track()]) => ({ tracks, env: { getUserMedia: vi.fn(async () => ({ getTracks: () => tracks }) as unknown as MediaStream), Recorder: FakeRecorder as unknown as typeof MediaRecorder } });

beforeEach(() => { uploadMedia.mockReset(); transcribe.mockReset(); post.mockReset(); });

describe('voice input', () => {
  it('no mic button without mediaDevices', () => {
    expect(hasMic({})).toBe(false);
    expect(hasMic({ mediaDevices: {} })).toBe(false);
    expect(hasMic(undefined)).toBe(false);
    expect(hasMic({ mediaDevices: { getUserMedia: () => {} } })).toBe(true);
  });

  it('records as opus webm, and stop gives the sound and stops every track', async () => {
    const { tracks, env: e } = env([track(), track()]);
    const done = vi.fn();
    const r = await record(e, done);
    expect(FakeRecorder.last.started).toBe(true);
    expect(FakeRecorder.last.opts).toEqual({ mimeType: 'audio/webm;codecs=opus' });
    expect(tracks[0]!.stop).not.toHaveBeenCalled();
    r.stop();
    expect(tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0]![0].size).toBe(3);
  });

  it('a recorder that fails to start still stops the tracks', async () => {
    const { tracks, env: e } = env();
    class Boom { static isTypeSupported = () => false; constructor() { throw new Error('no recorder'); } }
    await expect(record({ ...e, Recorder: Boom as unknown as typeof MediaRecorder }, vi.fn())).rejects.toThrow('no recorder');
    expect(tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it('uploads as voice.webm, then transcribes it; nothing is posted as a message', async () => {
    uploadMedia.mockResolvedValue({ sha: 'a'.repeat(64) });
    transcribe.mockResolvedValue('  hello there \n');
    const text = await dictate('s1', new Blob(['abc'], { type: 'audio/webm' }));
    expect(text).toBe('hello there');
    expect((uploadMedia.mock.calls[0]![0] as File).name).toBe('voice.webm');
    expect(transcribe).toHaveBeenCalledWith('s1', 'a'.repeat(64));
    expect(post).not.toHaveBeenCalled();
  });

  it('an upload error comes out with its words, and no transcribe call', async () => {
    uploadMedia.mockRejectedValue(new Error('too big'));
    await expect(dictate('s1', new Blob(['x']))).rejects.toThrow('too big');
    expect(transcribe).not.toHaveBeenCalled();
  });

  describe('micControl', () => {
    const calls = () => ({ start: vi.fn(), end: vi.fn(), blob: vi.fn() });
    /** An env whose permission prompt answers when `grant()` is called. */
    const slow = () => {
      const tracks = [track()];
      let grant!: () => void;
      const getUserMedia = vi.fn(() => new Promise<MediaStream>((r) => { grant = () => r({ getTracks: () => tracks } as unknown as MediaStream); }));
      return { tracks, getUserMedia, grant: () => grant(), env: { getUserMedia, Recorder: FakeRecorder as unknown as typeof MediaRecorder } };
    };

    it('a second press while the permission prompt is open opens no second stream', async () => {
      const m = slow(), on = calls();
      const c = micControl(m.env, on);
      const first = c.toggle();
      await c.toggle();
      expect(m.getUserMedia).toHaveBeenCalledOnce();
      m.grant();
      await first;
      expect(on.start).toHaveBeenCalledOnce();
      await c.toggle(); // now it stops
      expect(on.blob).toHaveBeenCalledOnce();
      expect(m.tracks[0]!.stop).toHaveBeenCalledOnce();
    });

    it('closing while the prompt is open stops the late stream and never transcribes', async () => {
      const m = slow(), on = calls();
      const c = micControl(m.env, on);
      const p = c.toggle();
      c.close();
      m.grant();
      await p;
      expect(m.tracks[0]!.stop).toHaveBeenCalledOnce();
      expect(on.start).not.toHaveBeenCalled();
      expect(on.blob).not.toHaveBeenCalled();
      await c.toggle();
      expect(m.getUserMedia).toHaveBeenCalledOnce();
    });

    it('closing while it records stops the mic and drops the sound: nothing is uploaded or charged', async () => {
      const { tracks, env: e } = env(), on = calls();
      const c = micControl(e, on);
      await c.toggle();
      expect(on.start).toHaveBeenCalledOnce();
      c.close();
      expect(tracks[0]!.stop).toHaveBeenCalledOnce();
      expect(on.end).toHaveBeenCalledOnce();
      expect(on.blob).not.toHaveBeenCalled();
    });
  });
});