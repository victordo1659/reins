// What the app shows under a link (W67): the page's own title, words and picture, from its Open Graph tags. Every read goes through `safeGet`, so a private
// address and an address that holds a saved key are refused. The picture is stored like other media: the app never asks the site itself.
import { Readable } from 'node:stream';
import { sniff, type Media } from '@reins/core';
import { put } from '../../media.js';
import type { RouteHost } from '../types.js';
import { safeGet } from './net.js';
import { decode } from './parse-worker.js';
import { decodeEntities } from './search.js';
import { headerCharset } from './sniff.js';

export interface LinkPreview { title?: string; site?: string; description?: string; image?: Media }
type Get = typeof safeGet;

const PAGE_MAX = 1024 * 1024;   // the tags stand in the head: a page cut here still has them
const IMAGE_MAX = 5 * 1024 * 1024;
const KEEP = 300;

const YOUTUBE = /^https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})(?![\w-])/i;

/** The page's tags by name, in lower case; the first of a name wins. */
export function metaOf(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,4000}>/gi)) {
    const attr = (n: string) => { const m = new RegExp(`\\s${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag); return m?.[1] ?? m?.[2] ?? m?.[3]; };
    const name = (attr('property') ?? attr('name'))?.toLowerCase(), content = attr('content');
    if (name && content?.trim() && !out.has(name)) out.set(name, decodeEntities(content).replace(/\s+/g, ' ').trim());
  }
  const title = /<title[^>]{0,500}>([^<]{1,2000})/i.exec(html)?.[1];
  if (title?.trim()) out.set('title', decodeEntities(title).replace(/\s+/g, ' ').trim());
  return out;
}

async function read(url: string, host: RouteHost, get: Get): Promise<LinkPreview> {
  const o = { timeoutMs: 10_000, allowHosts: [], allowPrivate: false, has: (s: string) => host.has(s) };
  const clip = (s: string | undefined, n: number) => (s ? host.redact(s).slice(0, n) : undefined);
  const stored = async (bytes: Buffer): Promise<Media | undefined> => (sniff(bytes.subarray(0, 8192)).kind === 'image' ? put(host.dir, Readable.from([bytes]), 'preview', (s) => host.redact(s)) : undefined);
  const picture = async (at: string | undefined, base: string): Promise<Media | undefined> => {
    if (!at) return undefined;
    try {
      const r = await get(new URL(at, base).href, { ...o, maxBytes: IMAGE_MAX });
      return r.status === 200 && !r.cut ? await stored(r.bytes) : undefined;
    } catch { return undefined; }   // the words are worth showing without it
  };
  const made = async (title: string | undefined, site: string | undefined, description: string | undefined, image: Media | undefined): Promise<LinkPreview> => {
    const p = { title: clip(title, 200), site: clip(site, 80), description: clip(description, 300), image };
    return Object.fromEntries(Object.entries(p).filter(([, v]) => v)) as LinkPreview;
  };

  // YouTube's page is over a megabyte and asks for consent in some countries; this small answer has all of it
  const video = YOUTUBE.exec(url)?.[1];
  if (video) {
    const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${video}`)}`, { ...o, maxBytes: PAGE_MAX });
    if (r.status !== 200) return {};
    const v = JSON.parse(r.bytes.toString('utf8')) as { title?: string; author_name?: string; thumbnail_url?: string };
    return made(v.title, 'YouTube', v.author_name, await picture(v.thumbnail_url, url));
  }
  const r = await get(url, { ...o, maxBytes: PAGE_MAX });
  if (r.status !== 200) return {};
  const site = new URL(r.finalUrl).hostname.replace(/^www\./, '');
  const type = String(r.headers['content-type'] ?? '');
  if (/^image\//i.test(type)) return made(undefined, site, undefined, r.cut ? await picture(r.finalUrl, r.finalUrl) : await stored(r.bytes));
  if (!/html/i.test(type)) return {};
  const m = metaOf(decode(r.bytes, headerCharset(type)));
  return made(m.get('og:title') ?? m.get('twitter:title') ?? m.get('title'), m.get('og:site_name') ?? site, m.get('og:description') ?? m.get('description'),
    await picture(m.get('og:image:secure_url') ?? m.get('og:image') ?? m.get('twitter:image'), r.finalUrl));
}

/** One reader for the server's life. A page that cannot be read is `{}`: the link stands without a card. */
export function previews(host: RouteHost, get: Get = safeGet): (url: string) => Promise<LinkPreview> {
  // ponytail: kept in memory, so a restart reads the pages again; store them when that is slow
  const kept = new Map<string, Promise<LinkPreview>>();
  return (url) => {
    const had = kept.get(url);
    if (had) return had;
    const p = read(url, host, get).catch(() => ({}));
    kept.set(url, p);
    if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
    return p;
  };
}
