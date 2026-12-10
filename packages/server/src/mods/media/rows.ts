// The media rows (W35 M1a): `media` data mods as rows, which ones are ready, and in what order (spec D1). The loader has checked each manifest.
import fs from 'node:fs';
import path from 'node:path';
import type { LoadedMod } from '../types.js';

export type MediaDoes = 'image' | 'speech' | 'transcribe';
export interface MediaRow {
  id: string;
  label: string;
  does: MediaDoes;
  order: number;
  format: 'native' | 'http' | 'command';
  description: string;
  /** `native`: the provider whose own image tool this row uses. */
  provider?: string;
  url?: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  keys?: Array<{ env: string }>;
  body?: string;
  form?: Record<string, string>;
  answer?: { type: 'bytes' } | { type: 'json'; path: string; as: 'b64' | 'dataUrl' | 'text' };
  edit?: { body: string; imageItem: string };
  program?: string;
  args?: string[];
  output?: 'file' | 'stdout';
  ext?: string;
  srt?: string[];
  defaults?: Record<string, string>;
  price?: { call?: number; perKChars?: number; perMinute?: number };
}

/** A `media` manifest as a row, or undefined when it is not one. */
export function mediaRowOf(id: string, m: Record<string, unknown>): MediaRow | undefined {
  const does = m.does, format = m.format;
  if (does !== 'image' && does !== 'speech' && does !== 'transcribe') return undefined;
  if (format !== 'native' && format !== 'http' && format !== 'command') return undefined;
  const pick = <K extends keyof MediaRow>(...ks: K[]) => Object.fromEntries(ks.filter((k) => m[k as string] !== undefined).map((k) => [k, m[k as string]])) as Partial<MediaRow>;
  return {
    id, does, format, label: typeof m.label === 'string' ? m.label : id, order: typeof m.order === 'number' ? m.order : 100,
    description: typeof m.description === 'string' ? m.description : '',
    ...pick('provider', 'url', 'method', 'headers', 'keys', 'body', 'form', 'answer', 'edit', 'program', 'args', 'output', 'ext', 'srt', 'defaults', 'price'),
  };
}

/** The enabled `media` mods of one job, as the loader loaded them. */
export function rowsOf(loaded: LoadedMod[], does: MediaDoes): MediaRow[] {
  return loaded.flatMap((l) => {
    const m = l.manifest as Record<string, unknown> | undefined;
    if (!m || !l.enabled || l.problems.length || l.kind !== 'media') return [];
    const row = mediaRowOf(l.id, m);
    return row && row.does === does ? [row] : [];
  });
}

/** `{name}` holes of a text filled from `holes`, each value passed through `q` (escaping for where it lands). A hole with no value is left empty. */
export const fillHoles = (s: string, holes: Record<string, string>, q: (v: string) => string = (v) => v): string =>
  s.replace(/\{([A-Za-z0-9]+)\}/g, (_m, n: string) => q(holes[n] ?? ''));

const FOUND = new Map<string, boolean>();
/** Whether `program` is on PATH as an `.exe` or `.com` (no shell runs here, so a `.cmd` cannot start). Looked up once per process per name. */
export function onPath(program: string, o: { path?: string; exists?: (p: string) => boolean; cache?: Map<string, boolean> } = {}): boolean {
  const cache = o.cache ?? FOUND;
  const hit = cache.get(program);
  if (hit !== undefined) return hit;
  const exists = o.exists ?? ((p: string) => fs.existsSync(p) && fs.statSync(p).isFile());
  const dirs = (o.path ?? process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? ['.exe', '.com'].map((e) => program + e) : [program];
  const found = dirs.some((d) => names.some((n) => exists(path.join(d, n))));
  cache.set(program, found);
  return found;
}

export interface ReadyEnv {
  /** The saved key for `<id>:<NAME>`, else the env var `NAME`. Never `ctx.env()`. */
  key(row: MediaRow, name: string): string | undefined;
  /** Whether a provider is installed and on. */
  providerOn(id: string): boolean;
  which(program: string): boolean;
  /** The `media.order` setting: row ids tried first. */
  order?: string[];
}

/** The rows that can run now, in the order they are tried. */
export function readyRows(rows: MediaRow[], env: ReadyEnv): MediaRow[] {
  const ready = rows
    .filter((r) => (r.format === 'native' ? !!r.provider && env.providerOn(r.provider) : r.format === 'command' ? !!r.program && env.which(r.program) : (r.keys ?? []).every((k) => !!env.key(r, k.env))))
    .sort((a, b) => a.order - b.order);
  const firsts = (env.order ?? []).flatMap((id) => ready.filter((r) => r.id === id));
  return [...new Set([...firsts, ...ready])];
}
