// The `heard` rule check: the measure and its words without ffmpeg, then the check on small files ffmpeg makes here, in a folder with spaces and
// Vietnamese letters.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ruleReview } from '../src/mods/job-rules/review.js';
import { heardVerdict, measureSound, parseLevels, windowsOf } from '../src/mods/job-rules/sound.js';

const NO_BIN = 'ffmpeg-not-here-w38';
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } })();
if (!hasFfmpeg) console.warn('ffmpeg is not on PATH: the sound checks on real files were not run.');

/** A review of one `heard` rule over `file`, with cues at these seconds. */
const review = (file: string, seconds: number[], o: { abs?: (rel: string) => string; bin?: string } = {}, extra: Record<string, unknown> = {}) => {
  const rules = [{ id: 'hit', instruction: 'Each card has its effect', appliesTo: ['Sound'], check: { heard: file, cues: { file: 'cues.json', at: 'start' }, fps: 30, within: 3, ...extra } }];
  return ruleReview(['rules.json'], [file, 'cues.json'], 'preview.mp4', { read: (f) => JSON.stringify(f === 'rules.json' ? rules : seconds.map((start) => ({ start }))), ...o });
};

describe('the sound measure, without ffmpeg', () => {
  it('reads levels, takes -inf as silence and drops a broken group', () => {
    const out = [
      'frame:0    pts:24000   pts_time:0.5', 'lavfi.astats.Overall.Peak_level=-61.060774', 'lavfi.astats.Overall.RMS_level=-78.121847',
      'frame:1    pts:24480   pts_time:0.51', 'lavfi.astats.Overall.Peak_level=-inf', 'lavfi.astats.Overall.RMS_level=-inf',
      'frame:2    pts:24960   pts_time:0.52', 'lavfi.astats.Overall.Peak_level=-18.0', '',
    ].join('\r\n');
    expect(parseLevels(out)).toEqual([{ t: 0.5, peak: -61.060774, rms: -78.121847 }, { t: 0.51, peak: -Infinity, rms: -Infinity }]);
  });

  it('makes a window around each cue frame, cut at 0, and merges those that touch', () => {
    const w = windowsOf([63, 1, 18, 24], 30, 3);
    expect(w.cues[2]).toEqual([15 / 30, 22 / 30]);
    expect(w.ranges).toEqual([[0, 5 / 30], [15 / 30, 28 / 30], [2, 67 / 30]]);
  });

  it('says each verdict in plain words', () => {
    const o = { fps: 30, within: 3, floor: -45 };
    const at = (t: number, peak: number) => ({ t, peak, rms: peak });
    const say = (...a: Parameters<typeof heardVerdict> extends [string, ...infer R] ? R : never) => heardVerdict('out/preview.mp4', ...a).result;
    expect(say([63, 18], { levels: [at(0.6, -18), at(2.1, -21)] }, o)).toBe('Passed: sound at all 2 cues in out/preview.mp4 (frames 18, 63), quietest peak -21 dB.');
    expect(say([36], { levels: [at(1.2, -Infinity)] }, o)).toBe('Failed: frame 36 in out/preview.mp4 is under the floor (peak silent, floor -45 dB).');
    expect(say([36], { levels: [at(1.2, -58)] }, o)).toBe('Failed: frame 36 in out/preview.mp4 is under the floor (peak -58 dB, floor -45 dB).');
    expect(say([150], { levels: [at(1.2, -18)] }, o)).toBe('Failed: frame 150 is past the end of out/preview.mp4.');
    expect(say([18], { fail: 'not-found' }, o)).toBe('Missing evidence: ffmpeg not found.');
    expect(say([18], { fail: 'unreadable' }, o)).toBe('Missing evidence: ffmpeg could not read a sound track in out/preview.mp4.');
    expect(say([18], { fail: 'timeout' }, o)).toBe('Missing evidence: ffmpeg took over 120 s on out/preview.mp4.');
    expect(say([18], { fail: 'timeout' }, { ...o, timeoutMs: 1 })).toBe('Missing evidence: ffmpeg took over 1 ms on out/preview.mp4.');
  });

  it('blocks when ffmpeg is not there', async () => {
    expect(await measureSound(path.resolve('mix.wav'), [[0, 1]], { bin: NO_BIN })).toEqual({ fail: 'not-found' });
    const r = await review('mix.wav', [0.6], { abs: (f) => path.resolve(f), bin: NO_BIN });
    expect(r.blocked).toBe(true);
    expect(r.text).toContain('Missing evidence: ffmpeg not found.');
  });
});

describe.skipIf(!hasFfmpeg)('the sound check on real files', () => {
  let dir = '';
  const abs = (f: string) => path.join(dir, f);
  const make = (name: string, ...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args, abs(name)], { windowsHide: true });
  /** `seconds` of sound where `expr` is the signal. */
  const tone = (expr: string, seconds: number) => ['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${seconds}`];
  const hits = '0.125*sin(2*PI*1000*t)*(between(t,0.5,0.7)+between(t,2,2.2))';
  const video = ['-f', 'lavfi', '-i', 'color=s=64x64:r=30:d=4'];

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w38 sound Truyện Người Que-'));
    make('cues.mp4', ...video, ...tone(hits, 4), '-c:v', 'mpeg4', '-c:a', 'aac');
    make('sfx.wav', ...tone(hits, 4));                                       // the effects stem: nothing at 1.2 s
    make('mix.wav', ...tone(`${hits}+0.05*sin(2*PI*220*t)`, 4));            // the same under a bed, as a final mix
    make('long.wav', ...tone(hits, 61));
    make('noaudio.mp4', ...video, '-c:v', 'mpeg4');
    fs.writeFileSync(abs('fake.mp4'), 'not a film');
  }, 60_000);
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('passes on the tones, fails on the silence and past the end', async () => {
    const ok = await review('cues.mp4', [0.6, 2.1], { abs });
    expect(ok.blocked).toBe(false);
    expect(ok.text).toMatch(/Passed: sound at all 2 cues in cues\.mp4 \(frames 18, 63\), quietest peak -1[78](\.\d)? dB\./);
    expect((await review('cues.mp4', [0.6, 2.1, 1.2], { abs })).text).toContain('Failed: frame 36 in cues.mp4 is under the floor (peak silent, floor -45 dB).');
    expect((await review('cues.mp4', [5], { abs })).text).toContain('Failed: frame 150 is past the end of cues.mp4.');
  }, 60_000);

  it('finds a missing effect on the effects stem, which the final mix hides', async () => {
    expect((await review('sfx.wav', [0.6, 2.1], { abs })).blocked).toBe(false);
    const stem = await review('sfx.wav', [0.6, 2.1, 1.2], { abs });
    expect(stem.blocked).toBe(true);
    expect(stem.text).toContain('Failed: frame 36 in sfx.wav is under the floor (peak silent, floor -45 dB).');
    expect((await review('mix.wav', [0.6, 2.1, 1.2], { abs })).blocked).toBe(false);
  }, 60_000);

  it('measures 300 separate cues in one run', async () => {
    const seconds = Array.from({ length: 300 }, (_, i) => i / 5);
    expect((await review('long.wav', seconds, { abs }, { within: 0 })).text).toContain('Failed: frame 0 in long.wav is under the floor');
  }, 60_000);

  it('blocks on a file with no sound track to read', async () => {
    for (const file of ['fake.mp4', 'noaudio.mp4']) {
      const r = await review(file, [0.6], { abs });
      expect(r.blocked).toBe(true);
      expect(r.text).toContain(`Missing evidence: ffmpeg could not read a sound track in ${file}.`);
    }
  }, 60_000);
});
