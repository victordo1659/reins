// The media store: one file per sha256 in `<home>/media/<sha>`, in the conversation store's modes (0600 files, 0700 folder). Rows and chats hold
// refs only. The server builds every ref itself: a client names a sha and a name, never a type or a size.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Readable } from 'node:stream';
import path from 'node:path';
import { mediaTokens, SHA_RULE, sniff, type Media } from '@reins/core';
import { APPEND_MODE, DIR_MODE } from './loop/store.js';

const HEAD = 8192;
const NAME_MAX = 200;
export const BAD_SHA = 'That is not a stored file.';

/** The mimes the app shows in place. Everything else (PDF, text, SVG, which sniffs as text) goes as a download. */
export const INLINE = /^(image\/(png|jpeg|gif|webp)|audio\/)/;

/** The file of a sha, or undefined when the sha breaks the rule (it is the only thing joined into the path). */
export const pathOf = (home: string, sha: string): string | undefined => (SHA_RULE.test(sha) ? path.join(home, 'media', sha) : undefined);

const nameOf = (name: string, redactAll: (s: string) => string) => redactAll(name).slice(0, NAME_MAX);

/** Reads the whole file only to count the tokens of a PDF or a text file; an image or sound never needs more than its head. */
async function refFrom(file: string, sha: string, name: string, redactAll: (s: string) => string): Promise<Media> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(Math.min(size, HEAD));
    await fh.read(head, 0, head.length, 0);
    const { mime, kind } = sniff(head);
    const tokens = mediaTokens(mime, size <= head.length ? head : await fs.promises.readFile(file));
    return { kind, mime, name: nameOf(name, redactAll), size, sha, tokens };
  } finally {
    await fh.close();
  }
}

/**
 * Streams the bytes to a temp file while hashing, then moves it to its sha. The same bytes are one file: when it exists the temp file goes and
 * nothing is renamed (on Windows a rename over a file being served fails with EPERM). A cut-off upload leaves no temp file.
 */
export async function put(home: string, stream: Readable, name: string, redactAll: (s: string) => string): Promise<Media> {
  const dir = path.join(home, 'media');
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  const tmp = path.join(dir, `.tmp-${crypto.randomUUID()}`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(tmp, { flags: 'wx', mode: APPEND_MODE });
  let ended = false;
  try {
    await new Promise<void>((resolve, reject) => {
      // A closed request before `end` is a cut-off upload.
      stream.on('end', () => { ended = true; });
      stream.on('close', () => { if (!ended) reject(new Error('The upload was cut off.')); });
      stream.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      stream.on('data', (d: Buffer) => hash.update(d));
      stream.pipe(out);
    });
    const sha = hash.digest('hex');
    const file = path.join(dir, sha);
    if (fs.existsSync(file)) fs.rmSync(tmp, { force: true });
    else fs.renameSync(tmp, file);
    return await refFrom(file, sha, name, redactAll);
  } catch (e) {
    // A cut-off upload can reject before the write stream has even opened the file.
    if (!out.closed) await new Promise<void>((resolve) => {
      out.once('close', resolve);
      out.destroy();
    });
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Rebuilds the ref of a stored file; undefined when the sha breaks the rule or has no file. Every ref a client names goes through here. */
export async function refOf(home: string, sha: string, name: string, redactAll: (s: string) => string): Promise<Media | undefined> {
  const file = pathOf(home, sha);
  if (!file) return undefined;
  try {
    return await refFrom(file, sha, name, redactAll);
  } catch {
    return undefined;
  }
}

/** The bytes of a stored file; the signal ends the read when Stop is pressed. */
export const read = (home: string, sha: string, signal?: AbortSignal): Promise<Buffer> => {
  const file = pathOf(home, sha);
  if (!file) return Promise.reject(new Error(BAD_SHA));
  return fs.promises.readFile(file, signal ? { signal } : undefined);
};
