// W67: what the app shows under a link. The pages come from an injected `get`; the one real `safeGet` call is the refused private address.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { metaOf, previews } from '../src/mods/fetch/preview.js';
import type { RouteHost } from '../src/mods/types.js';
import { GREEN_PNG } from './media-fixtures.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-link-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const KEY = 'sk-test-0123456789abcdef';
const host = { dir: home, redact: (s: string) => s.split(KEY).join('[hidden]'), has: (s: string) => s.includes(KEY) } as unknown as RouteHost;

/** A web of fixed answers; `asked` is every address read. */
function web(pages: Record<string, { type?: string; body: string | Buffer; status?: number; cut?: boolean }>) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const p = pages[url];
    if (!p) throw new Error('not there');
    return { status: p.status ?? 200, finalUrl: url, headers: { 'content-type': p.type ?? 'text/html; charset=utf-8' }, bytes: Buffer.from(p.body as string), cut: !!p.cut, ip: '1.1.1.1' };
  };
  return { asked, read: previews(host, get as never) };
}

describe('the preview of a link', () => {
  it('takes the title, the words and the picture of the page, and reads it once', async () => {
    const w = web({
      'https://site.test/a': { body: `<title>Plain</title><meta property="og:title" content="A &amp; B ${KEY}"><meta content='Short words' name=description><meta property="og:image" content="/pic.png">` },
      'https://site.test/pic.png': { type: 'image/png', body: GREEN_PNG() },
    });
    const p = await w.read('https://site.test/a');
    expect(p).toMatchObject({ title: 'A & B [hidden]', site: 'site.test', description: 'Short words', image: { mime: 'image/png' } });
    expect(fs.existsSync(path.join(home, 'media', p.image!.sha))).toBe(true);
    await w.read('https://site.test/a');
    expect(w.asked).toHaveLength(2);
  });
  it('asks YouTube its small answer, for every form of a video address', async () => {
    const at = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}`;
    for (const url of ['https://youtu.be/dQw4w9WgXcQ?t=4', 'https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ']) {
      const w = web({ [at]: { type: 'application/json', body: JSON.stringify({ title: 'Song', author_name: 'Rick', thumbnail_url: 'https://i.test/t.png' }) }, 'https://i.test/t.png': { type: 'image/png', body: GREEN_PNG() } });
      expect(await w.read(url)).toMatchObject({ title: 'Song', site: 'YouTube', description: 'Rick', image: { mime: 'image/png' } });
    }
  });
  it('a picture that is not one, or is cut, is left out; a page that fails is {}', async () => {
    const page = (img: string) => ({ body: `<title>T</title><meta property="og:image" content="${img}">` });
    const w = web({ 'https://a.test/': page('https://a.test/x'), 'https://a.test/x': { body: '<html>' }, 'https://b.test/': page('https://b.test/x'), 'https://b.test/x': { body: GREEN_PNG(), cut: true }, 'https://c.test/': { status: 404, body: '<title>Not found</title>' }, 'https://d.test/f.zip': { type: 'application/zip', body: 'PK' } });
    expect(await w.read('https://a.test/')).toEqual({ title: 'T', site: 'a.test' });
    expect(await w.read('https://b.test/')).toEqual({ title: 'T', site: 'b.test' });
    for (const u of ['https://c.test/', 'https://d.test/f.zip', 'https://gone.test/']) expect(await w.read(u)).toEqual({});
  });
  it('the real reader opens no private address and none with a saved key', async () => {
    const read = previews(host);
    for (const u of ['http://127.0.0.1:1/', 'http://169.254.169.254/latest', `https://example.com/?k=${KEY}`, 'file:///etc/passwd']) expect(await read(u)).toEqual({});
  });
  it('the first tag of a name wins', () => {
    expect(metaOf('<META NAME="og:title" CONTENT="one"><meta name="og:title" content="two">').get('og:title')).toBe('one');
  });
});
