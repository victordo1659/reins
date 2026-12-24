// What a fetched body is: the first bytes first (servers send the wrong type), then the content type. Core's `sniff` does the magic bytes.
import { sniff } from '@reins/core';
import { metaCharset } from './parse-worker.js';

export type Body = { kind: 'pdf' | 'html' | 'text' } | { kind: 'binary'; label: string };

const HTML = /^(text\/html|application\/xhtml)/;
const TEXTY = /^(text\/|application\/(json|xml|javascript|x-ndjson|yaml|x-yaml|octet-stream)$|.*[+/](json|xml)$)/;
const START_HTML = /^\s*(<!doctype html|<html|<head|<body)/i;

/** The charset the Content-Type header names. */
export const headerCharset = (contentType: string): string | undefined => /;\s*charset=["']?([\w-]+)/i.exec(contentType)?.[1];

/** Text in an older charset (iso-8859-1, windows-1252): not UTF-8, so `sniff` calls it binary. It starts as a page, or its text type names a charset that is not UTF-8. */
function oldText(bytes: Uint8Array, head: Uint8Array, contentType: string, type: string): boolean {
  if (head.includes(0)) return false;
  if (START_HTML.test(new TextDecoder('latin1').decode(head))) return true;
  const cs = headerCharset(contentType) ?? (HTML.test(type) ? metaCharset(bytes) : undefined);
  if (!cs || !(HTML.test(type) || TEXTY.test(type))) return false;
  try { return new TextDecoder(cs).encoding !== 'utf-8'; } catch { return false; }
}

export function sniffBody(bytes: Uint8Array, contentType: string): Body {
  const head = bytes.subarray(0, 512);
  const { mime } = sniff(head);
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  if (mime === 'application/pdf') return { kind: 'pdf' };
  if (mime.startsWith('image/') || mime.startsWith('audio/')) return { kind: 'binary', label: `${mime.startsWith('image') ? 'an image' : 'audio'} (${mime.slice(mime.indexOf('/') + 1)})` };
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return { kind: 'binary', label: 'a zip file' };
  if (head[0] === 0x1f && head[1] === 0x8b) return { kind: 'binary', label: 'a gzip file' };
  if (mime !== 'text/plain' && !oldText(bytes, head, contentType, type)) return { kind: 'binary', label: type ? `a file (${type})` : 'a binary file' }; // bytes that are not text
  if (HTML.test(type) || ((type === '' || type === 'text/plain') && START_HTML.test(new TextDecoder().decode(head)))) return { kind: 'html' };
  return type === '' || TEXTY.test(type) ? { kind: 'text' } : { kind: 'binary', label: `a file (${type})` };
}
