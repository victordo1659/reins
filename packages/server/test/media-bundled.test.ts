// W35 R1: the bundled media rows (spec D2, D3, D5) load clean, in the spec's order, with no key in the file.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLED_MODS } from '../src/engines.js';
import { kindOf } from '../src/mods/kinds.js';
import { loadMods } from '../src/mods/loader.js';
import { Registry } from '../src/mods/registry.js';
import { tempHome } from './mods-harness.js';

const ORDER: Record<string, [string, number]> = {
  'image-native-chatgpt': ['image', 10], 'image-openai': ['image', 20], 'image-gemini': ['image', 21],
  'speech-edge': ['speech', 10], 'speech-edge-uv': ['speech', 11], 'speech-openai': ['speech', 20], 'speech-fish': ['speech', 21],
  'transcribe-faster-whisper': ['transcribe', 10], 'transcribe-openai': ['transcribe', 20],
};
const raw = (id: string): Record<string, any> => JSON.parse(fs.readFileSync(path.join(BUNDLED_MODS, id, 'mod.json'), 'utf8'));
const problemsOf = (id: string, r: Record<string, unknown>) => kindOf('media')!.validate(r, { id, registry: new Registry() });

describe('bundled media rows', () => {
  it('all nine load with no problems, once each, in the spec order', async () => {
    const h = tempHome();
    try {
      const mods = await loadMods({ bundledDir: BUNDLED_MODS, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
      const rows = mods.mods.filter((m) => m.kind === 'media');
      expect(rows.map((m) => m.id).sort()).toEqual(Object.keys(ORDER).sort());
      for (const m of rows) {
        expect(m.problems, m.id).toEqual([]);
        const man = m.manifest as { does: string; order: number };
        expect([man.does, man.order], m.id).toEqual(ORDER[m.id]);
      }
    } finally { h.cleanup(); }
  });

  it('chatgpt-sub has the image tool the native row needs', () => {
    expect(raw('chatgpt-sub').nativeImage).toMatchObject({ tool: { type: 'image_generation' }, model: 'gpt-6-luna', usdPerCall: 0 });
    expect(raw('image-native-chatgpt')).toMatchObject({ format: 'native', provider: 'chatgpt-sub' });
  });

  it('no row holds a key, and a key row names its variable', () => {
    for (const id of Object.keys(ORDER)) {
      const text = fs.readFileSync(path.join(BUNDLED_MODS, id, 'mod.json'), 'utf8');
      expect(text, id).not.toMatch(/sk-[A-Za-z0-9]{8}|AIza[A-Za-z0-9_-]{10}|eyJ[A-Za-z0-9]{10}/);
      const r = raw(id);
      if (r.format === 'http') expect(r.keys.length, id).toBeGreaterThan(0);
    }
  });

  it('the edge rows hold --rate={percent} as one item, never split', () => {
    for (const id of ['speech-edge', 'speech-edge-uv']) {
      const r = raw(id);
      expect(r.args, id).toContain('--rate={percent}');
      expect(r.args, id).not.toContain('{percent}');
      expect(problemsOf(id, r)).toEqual([]);
    }
    expect(raw('speech-edge').args).toEqual(['--voice', '{voice}', '--rate={percent}', '-f', '{textFile}', '--write-media', '{out}']);
    expect(raw('speech-edge-uv').args.slice(0, 2)).toEqual(['edge-tts', '--voice']);
    expect(raw('speech-edge').defaults['voice.vi']).toBe('vi-VN-HoaiMyNeural');
  });

  it('faster-whisper is isolated, cpu int8, utf-8, and has an srt variant', () => {
    const r = raw('transcribe-faster-whisper');
    for (const args of [r.args, r.srt]) {
      expect(args.slice(0, 2)).toEqual(['-I', '-c']);
      expect(args.slice(3)).toEqual(['{input}', '{model}', '{lang}']);
      expect(args[2]).toContain("reconfigure(encoding='utf-8')");
      expect(args[2]).toContain("device='cpu',compute_type='int8'");
      expect(args[2]).not.toMatch(/[{}]/);
    }
    expect(r.srt[2]).toContain('-->');
    expect(r.defaults.model).toBe('base');
  });
});
