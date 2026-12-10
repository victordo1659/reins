// What a fetched body is: the first bytes first (servers send the wrong type), then the content type. Core's `sniff` does the magic bytes.
import { sniff } from '@reins/core';

export type Body = { kind: 'pdf' | 'html' | 'text' } | { kind: 'binary'; label: string };

const HTML = /^(text\/html|application\/xhtml)/;
const TEXTY = /^(text\/|application\/(json|xml|javascript|x-ndjson|yaml|x-yaml|octet-stream)$|.*[+/](json|xml)$)/;
const START_HTML = /^\s*(<!doctype html|<html|<head|<body)/i;

export function sniffBody(bytes: Uint8Array, contentType: string): Body {
  const head = bytes.subarray(0, 512);
  const { mime } = sniff(head);
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  if (mime === 'application/pdf') return { kind: 'pdf' };
  if (mime.startsWith('image/') || mime.startsWith('audio/')) return { kind: 'binary', label: `${mime.startsWith('image') ? 'an image' : 'audio'} (${mime.slice(mime.indexOf('/') + 1)})` };
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return { kind: 'binary', label: 'a zip file' };
  if (head[0] === 0x1f && head[1] === 0x8b) return { kind: 'binary', label: 'a gzip file' };
  if (mime !== 'text/plain') return { kind: 'binary', label: type ? `a file (${type})` : 'a binary file' }; // bytes that are not text
  if (HTML.test(type) || ((type === '' || type === 'text/plain') && START_HTML.test(new TextDecoder().decode(head)))) return { kind: 'html' };
  return type === '' || TEXTY.test(type) ? { kind: 'text' } : { kind: 'binary', label: `a file (${type})` };
}
