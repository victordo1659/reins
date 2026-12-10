// W32 F2: the parse worker. A hostile page or PDF must not freeze the server, run past its time, or take the heap.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '../src/mods/fetch/parse-worker.js';
import { pdfSaying } from './media-fixtures.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const nav = fs.readFileSync(path.join(here, 'fixtures', 'web', 'pages', 'nav-heavy.html'));
const bytesOf = (b: Buffer) => new Uint8Array(b);

describe('parse worker', () => {
  it('reads a page and a PDF off the main thread', async () => {
    const page = await parse('html', bytesOf(nav), 'https://docs.example.com/', { timeoutMs: 20_000 });
    expect(page).toMatchObject({ title: 'Widget Handbook' });
    expect('markdown' in page && page.markdown).toContain('## Install');
    const pdf = await parse('pdf', bytesOf(pdfSaying('Hello')), 'https://x.example/a.pdf', { timeoutMs: 20_000 });
    expect('text' in pdf && pdf.text).toContain('Hello');
  });

  it('a page that was sent in another charset is read in it', async () => {
    const latin = Buffer.from('<html><head><meta charset="iso-8859-1"><title>Caf\xe9</title></head><body><p>Caf\xe9 au lait is a drink that is made with strong coffee and hot milk, and it is served in a large cup. '.repeat(8) + '</p></body></html>', 'latin1');
    const r = await parse('html', bytesOf(latin), 'https://x.example/', { timeoutMs: 20_000 });
    expect('title' in r && r.title).toBe('Café');
  });

  it('a parse that never ends is cut at the timeout, and the main thread keeps running meanwhile', async () => {
    process.env.REINS_PARSE_TEST = '1';
    let ticks = 0;
    const t = setInterval(() => { ticks++; }, 20);
    const t0 = Date.now();
    const r = await parse('spin' as never, new Uint8Array(), 'https://x.example/', { timeoutMs: 600 });
    clearInterval(t);
    expect(r).toEqual({ error: 'Reading this page took too long.' });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(ticks).toBeGreaterThan(10); // a spinning parse on this thread would have left none
  });

  it('a worker that runs out of heap gives the too-big words', async () => {
    process.env.REINS_PARSE_TEST = '1';
    const t0 = Date.now();
    const r = await parse('heap' as never, new Uint8Array(), 'https://x.example/', { timeoutMs: 20_000, heapMb: 32 });
    expect(r).toEqual({ error: 'This page is too big to read.' });
    expect(Date.now() - t0).toBeLessThan(4_000); // the 32 MB limit, not Node's own default (about 9 s here)
  });

  it('a file that is not a PDF gives words, not a throw', async () => {
    const r = await parse('pdf', new Uint8Array(Buffer.from('this is not a pdf')), 'https://x.example/a.pdf', { timeoutMs: 20_000 });
    expect('error' in r && r.error).toMatch(/^Could not read this PDF/);
  });

  it('the main thread never imports the three packages (nor the files that do)', () => {
    const file = pathToFileURL(path.join(here, '..', 'src', 'mods', 'fetch', 'parse-worker.ts')).href;
    const script = `
      import { registerHooks } from 'node:module';
      const seen = [];
      registerHooks({ resolve(s, c, next) { seen.push(s); return next(s, c); } });
      await import(${JSON.stringify(file)});
      console.log(JSON.stringify(seen));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const seen: string[] = JSON.parse(r.stdout.trim().split('\n').at(-1)!);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((s) => /linkedom|readability|unpdf|pdfjs|\/html\.|\/pdf\./.test(s))).toEqual([]);
  });
});
