// Media in a chat or a tool result: one small REF type. The bytes live once, by sha256, in the server's store; rows, the conversation file and
// the history hold refs only. What a model can take is `Accepts` (mime lists), data in a mod or the catalog, never a branch in core.

export type MediaKind = 'image' | 'file' | 'audio';
export interface Media { kind: MediaKind; mime: string; name: string; size: number; sha: string; tokens: number }
/** The mimes a model takes in a user message and in a tool result. A missing list takes nothing. */
export interface Accepts { user?: string[]; result?: string[] }

/** A stored file's name: 64 lower case hex characters, the only thing that is ever joined into a path. */
export const SHA_RULE = /^[0-9a-f]{64}$/;

const TEXT = 'text/plain';
const OTHER = 'application/octet-stream';
const codes = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** One row per file type: every `[offset, bytes]` must match the head. The server, Read, the store check and `checkAccepts` all read this table. */
export const SNIFF: Array<{ mime: string; kind: MediaKind; magic: Array<[number, number[]]> }> = [
  { mime: 'image/png', kind: 'image', magic: [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]] },
  { mime: 'image/jpeg', kind: 'image', magic: [[0, [0xff, 0xd8, 0xff]]] },
  { mime: 'image/gif', kind: 'image', magic: [[0, codes('GIF8')]] },
  { mime: 'image/webp', kind: 'image', magic: [[0, codes('RIFF')], [8, codes('WEBP')]] },
  { mime: 'application/pdf', kind: 'file', magic: [[0, codes('%PDF')]] },
  { mime: 'audio/mpeg', kind: 'audio', magic: [[0, codes('ID3')]] },
  { mime: 'audio/mpeg', kind: 'audio', magic: [[0, [0xff, 0xfb]]] },
  { mime: 'audio/mpeg', kind: 'audio', magic: [[0, [0xff, 0xf3]]] },
  { mime: 'audio/mpeg', kind: 'audio', magic: [[0, [0xff, 0xf2]]] },
  { mime: 'audio/wav', kind: 'audio', magic: [[0, codes('RIFF')], [8, codes('WAVE')]] },
  { mime: 'audio/ogg', kind: 'audio', magic: [[0, codes('OggS')]] },
  { mime: 'audio/flac', kind: 'audio', magic: [[0, codes('fLaC')]] },
  { mime: 'audio/mp4', kind: 'audio', magic: [[4, codes('ftyp')], [8, codes('M4A ')]] },
  // ponytail: video webm and mkv share this head and will show as a player; add a video kind when a user asks.
  { mime: 'audio/webm', kind: 'audio', magic: [[0, [0x1a, 0x45, 0xdf, 0xa3]]] },
  ...['isom', 'iso2', 'mp41', 'mp42', 'avc1'].map((brand) => ({ mime: 'video/mp4', kind: 'file' as const, magic: [[4, codes('ftyp')], [8, codes(brand)]] as Array<[number, number[]]> })),
];

/** The kind a mime has, or undefined for a mime Reins never makes. The plain text and unknown-binary mimes are files. */
export const kindOf = (mime: string): MediaKind | undefined =>
  SNIFF.find((r) => r.mime === mime)?.kind ?? (mime === TEXT || mime === OTHER ? 'file' : undefined);

/** The type of a file by its first bytes: a magic match; else bytes with no NUL that are UTF-8 are text; else unknown binary. */
export function sniff(head: Uint8Array): { mime: string; kind: MediaKind } {
  const hit = SNIFF.find((r) => r.magic.every(([at, m]) => m.every((b, i) => head[at + i] === b)));
  if (hit) return { mime: hit.mime, kind: hit.kind };
  // `stream` lets a head cut in the middle of a character pass.
  const text = !head.includes(0) && (() => {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
      return true;
    } catch {
      return false;
    }
  })();
  return { mime: text ? TEXT : OTHER, kind: 'file' };
}

const IMAGE_TOKENS = 1600;
const PDF_PAGE_TOKENS = 2000;
const PDF_PAGE = /\/Type\s*\/Page(?!s)/g;
/** The estimate of what a stored file costs a model, worked out once when the bytes are stored (all of them, not the head). */
// ponytail: flat image figure and a rough page count; read the header or parse the PDF if estimates matter.
export function mediaTokens(mime: string, bytes: Uint8Array): number {
  if (mime === 'application/pdf') return Math.max(1, new TextDecoder('latin1').decode(bytes).match(PDF_PAGE)?.length ?? 0) * PDF_PAGE_TOKENS;
  if (mime === TEXT) return Math.ceil(bytes.length / 4);
  return kindOf(mime) === 'image' ? IMAGE_TOKENS : 0;
}
