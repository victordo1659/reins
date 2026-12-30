// Page and PDF parsing off the server's thread. linkedom and pdf.js are synchronous, so a hostile file on the main thread would
// freeze every chat and the scheduler. `parse` runs one Worker per call with a heap limit and a timer; the worker is this same file.
// The three deps load only inside the worker (html.ts and pdf.ts are imported there), never on the main thread.
// Keep this file free of enums and parameter properties: a test worker runs it as .ts through Node's own type stripping.
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

export type HtmlResult = { title: string; markdown: string; chars: number };
export type PdfResult = { text: string; pages: number; scan: boolean };
type Opts = { timeoutMs: number; heapMb?: number; charset?: string };

const TOO_LONG = 'Reading this page took too long.';
const TOO_BIG = 'This page is too big to read.';

export function parse(kind: 'html', bytes: Uint8Array, url: string, o: Opts): Promise<HtmlResult | { error: string }>;
export function parse(kind: 'pdf', bytes: Uint8Array, url: string, o: Opts): Promise<PdfResult | { error: string }>;
export function parse(kind: string, bytes: Uint8Array, url: string, o: Opts): Promise<unknown> {
  return new Promise((resolve) => {
    // ponytail: a new worker each call (about 30 ms); a pool if it shows in a profile
    const worker = new Worker(fileURLToPath(import.meta.url), {
      workerData: { reinsParse: { kind, bytes, url, charset: o.charset } },
      resourceLimits: { maxOldGenerationSizeMb: o.heapMb ?? 512 },
      execArgv: [], // the parent's flags (an --input-type, say) are not the worker's
    });
    let done = false;
    const end = (v: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(v);
    };
    const timer = setTimeout(() => end({ error: TOO_LONG }), o.timeoutMs);
    worker.once('message', end);
    worker.once('error', (e: Error & { code?: string }) => end({ error: e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? TOO_BIG : 'Could not read this page.' }));
    worker.once('exit', (code) => end({ error: code === 0 ? 'Could not read this page.' : TOO_BIG }));
  });
}

/** The charset a page names in its own `<meta>`. */
export const metaCharset = (bytes: Uint8Array): string | undefined =>
  /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 2048)))?.[1];

/**
 * windows-1252 (which `iso-8859-1` means too) as text. Some Node versions (24.13 is one) read bytes 80 to 9F as control characters, so the euro sign and curly quotes were lost.
 * A Node that reads them right never gives a character of this list, so nothing changes there. A space in the list: windows-1252 has no character for that byte.
 */
const W1252 = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–\u2014˜™š›œ žŸ';
const fix1252 = (text: string): string => text.replace(/[\x80-\x9f]/g, (c) => { const to = W1252[c.charCodeAt(0) - 0x80]!; return to === ' ' ? c : to; });

/** The bytes as text. `cs` is the charset of the Content-Type header, which beats the page's own `<meta charset>`; a wrong one falls back to UTF-8. */
export function decode(bytes: Uint8Array, cs = metaCharset(bytes)): string {
  if (cs && !/^utf-?8$/i.test(cs)) {
    try { const d = new TextDecoder(cs); return d.encoding === 'windows-1252' ? fix1252(d.decode(bytes)) : d.decode(bytes); } catch { /* an unknown label: read it as UTF-8 */ }
  }
  return new TextDecoder().decode(bytes);
}

async function run(job: { kind: string; bytes: Uint8Array; url: string; charset?: string }) {
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  try {
    if (job.kind === 'html') parentPort!.postMessage((await import(`./html.${ext}`)).htmlToText(decode(job.bytes, job.charset), job.url));
    else if (job.kind === 'pdf') parentPort!.postMessage(await (await import(`./pdf.${ext}`)).pdfToText(job.bytes));
    else if (process.env.REINS_PARSE_TEST === '1' && job.kind === 'spin') for (;;) { /* never ends: the timer must cut it */ }
    else if (process.env.REINS_PARSE_TEST === '1' && job.kind === 'heap') { const keep: number[][] = []; for (;;) keep.push(new Array(1e6).fill(1)); }
    else parentPort!.postMessage({ error: 'Cannot read this kind of file.' });
  } catch (e) {
    parentPort!.postMessage({ error: `Could not read this ${job.kind === 'pdf' ? 'PDF' : 'page'} (${(e as Error).message.slice(0, 200)}).` });
  }
}

if (workerData?.reinsParse) await run(workerData.reinsParse);
