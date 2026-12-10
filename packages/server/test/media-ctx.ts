// W35 M1b: a fake tool ctx for the media tools: a project folder, a Reins home, a media store, rows read from the bundled mod.json files.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sniff, type Media } from '@reins/core';
import { BUNDLED_MODS } from '../src/engines.js';
import type { LoadedMod, ToolRunCtx } from '../src/mods/types.js';

export const bundledRow = (id: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(BUNDLED_MODS, id, 'mod.json'), 'utf8'));
export const asLoaded = (kind: string, id: string, manifest: Record<string, unknown>): LoadedMod => ({ id, kind, enabled: true, problems: [], manifest } as unknown as LoadedMod);
export const bundledLoaded = (...ids: string[]): LoadedMod[] => ids.map((id) => asLoaded('media', id, bundledRow(id)));

export interface Fake {
  ctx: ToolRunCtx;
  cwd: string;
  home: string;
  asks: Array<Parameters<ToolRunCtx['ask']>[0]>;
  charges: Array<number | undefined>;
  store: Map<string, Buffer>;
  settings: Record<string, unknown>;
  cleanup(): void;
}

export function fakeCtx(o: { media: LoadedMod[]; providers?: LoadedMod[]; settings?: Record<string, unknown>; raw?: unknown; signal?: AbortSignal }): Fake {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mt-')));
  const cwd = path.join(base, 'project'), home = path.join(base, 'home');
  fs.mkdirSync(cwd); fs.mkdirSync(home);
  const store = new Map<string, Buffer>();
  const asks: Fake['asks'] = [], charges: Fake['charges'] = [];
  const settings = { ...(o.settings ?? {}) };
  const ctx = {
    cwd, home, sessionId: 's1', provider: 'claude-sub', signal: o.signal ?? new AbortController().signal, outDir: path.join(base, 'out'),
    redact: (s: string) => s, has: () => false,
    putMedia: async (buf: Buffer, name: string): Promise<Media> => {
      const sha = createHash('sha256').update(buf).digest('hex');
      store.set(sha, buf);
      const t = sniff(buf.subarray(0, 64));
      return { kind: t.kind, mime: t.mime, name, size: buf.length, sha, tokens: 0 };
    },
    accepts: () => true,
    setting: (k: string) => settings[k],
    loaded: (kind: string) => (kind === 'media' ? o.media : kind === 'provider' ? o.providers ?? [] : []),
    ask: async (a: Parameters<ToolRunCtx['ask']>[0]) => { asks.push(a); return { text: '', model: a.model ?? 'x', ...(o.raw !== undefined ? { raw: o.raw } : {}) }; },
    charge: (u: number | undefined) => { charges.push(u); },
    capCheck: () => {},
    mediaPath: (sha: string) => { const b = store.get(sha); if (!b) return undefined; const p = path.join(base, `${sha}.bin`); fs.writeFileSync(p, b); return p; },
    stopChat: () => {}, lastUserSeq: () => 0, onClose: () => {}, hold: () => () => {},
    env: () => ({ ...process.env }),
  } as unknown as ToolRunCtx;
  return { ctx, cwd, home, asks, charges, store, settings, cleanup: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}

/** A command row that runs this node with a script (never edge-tts, python or ffmpeg). Prints an mp3 head, then the argv as JSON. */
export const NODE_SPEECH = (extra: Record<string, unknown> = {}): LoadedMod => asLoaded('media', 'speech-test', {
  does: 'speech', format: 'command', label: 'Test voice', order: 1, program: process.execPath, output: 'stdout', ext: 'mp3',
  args: ['-e', "process.stdout.write(Buffer.concat([Buffer.from('ID3\\x03\\x00\\x00\\x00\\x00\\x00\\x00'), Buffer.from(JSON.stringify(process.argv.slice(1)))]))", '--', '{voice}', '--rate={percent}'],
  defaults: { voice: 'DEF', 'voice.vi': 'VI', 'voice.en': 'EN' }, ...extra,
});

/** Same, for transcribing: prints what it was given (the file's text) or a long text. */
export const NODE_TRANSCRIBE = (script: string, extra: Record<string, unknown> = {}): LoadedMod => asLoaded('media', 'transcribe-test', {
  does: 'transcribe', format: 'command', label: 'Test ears', order: 1, program: process.execPath, output: 'stdout',
  args: ['-e', script, '--', '{input}', '{lang}'], ...extra,
});
