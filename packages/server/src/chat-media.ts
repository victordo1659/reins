// A picture, video or sound the AI names in its reply by path (`![the look](jobs/a/look.jpg)`): read from the chat's own folder and put in the media store,
// so the app and a channel show it like any other media.
import { Readable } from 'node:stream';
import path from 'node:path';
import { sniff, type Media } from '@reins/core';
import { HOME_UNKNOWN_WORDS, homeGuard, readBounded } from './loop/fileio.js';
import { confine, HOME_WORDS } from './loop/paths.js';
import { put } from './media.js';

// ponytail: the file is held in memory while it is copied; stream it if videos over 200 MB come up
const MAX = 200 * 1024 * 1024;

/** Only what is a picture, sound or mp4 by its bytes is given out, so a file that holds keys never is, whatever its name. */
export async function chatMedia(home: string, cwd: string, raw: string, redact: (s: string) => string): Promise<Media | { error: string }> {
  const c = confine(raw.replace(/^file:\/\/\/(?=[a-z]:)/i, '').replace(/^file:\/\//i, ''), { cwd, home });
  if (!c.ok) return { error: c.reason };
  if (!c.inside) return { error: "This is outside the chat's folder." };
  try {
    const got = await readBounded(c.abs, MAX);
    if (got === 'notfile' || got === 'aborted') return { error: 'This is not a file.' };
    const guard = homeGuard(home)(got.st);
    if (guard !== 'ok') return { error: guard === 'home' ? HOME_WORDS : HOME_UNKNOWN_WORDS };
    if (got.over) return { error: 'This file is over 200 MB.' };
    const { mime, kind } = sniff(got.buf.subarray(0, 8192));
    if (kind !== 'image' && kind !== 'audio' && mime !== 'video/mp4') return { error: 'This is not a picture, a video or a sound.' };
    return await put(home, Readable.from([got.buf]), path.basename(c.abs), redact);
  } catch (e) {
    const code = (e as { code?: string }).code;
    return { error: code === 'ENOENT' ? 'This file is not there.' : `Reins cannot read this file (${code ?? 'error'}).` };
  }
}

/** The local paths a reply shows as media. Code and web addresses are left out. */
export function mediaPaths(text: string): string[] {
  const prose = text.replace(/(`{3,}|~{3,})[\s\S]*?(\1|$)/g, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))[^)\n]*\)/g)].map((m) => {
    const p = (m[1] ?? m[2])!;
    try { return decodeURI(p); } catch { return p; }
  }).filter((p) => !/^(https?|data|blob):/i.test(p));
}
