// The long-page reader (W33 W2, spec D2): the whole text goes to a file the agent can Read, a cheap model answers from it. Shared with the browser's `read`.
import fs from 'node:fs';
import path from 'node:path';
import type { ToolRunCtx } from '../types.js';

/** The engine's spill size (`loop/engine.ts` SPILL_AT): a longer page is read by the reader when `fetch.digest` is on. */
export const READER_AT = 20_000;
const CHARS_PER_TOKEN = 3;
const SPARE_TOKENS = 8_000;
const HEADINGS = 40;
const ANSWER_RULES = 'Answer this from the page only. Quote numbers, names and code exactly. Say what the page does not say.';
const DIGEST_RULES = 'Write a faithful digest of this page: what it is, its sections, the key facts, numbers, code and names, in under about 1,500 words. Leave out nothing a reader would need.';

export interface ReadIn {
  text: string;
  title: string;
  url: string;
  question?: string;
  /** `fetch.digest`: a long page with no question is digested; off, it comes back whole. */
  digest: boolean;
  ctx: ToolRunCtx;
}
/** `chars`: the count of the text in the file. `extra`: header lines. `body`: what follows the header. */
export interface ReadOut { chars: number; extra: string[]; body: string }

/** Whether the reader should take this page. */
export const wantsReader = (r: Pick<ReadIn, 'text' | 'question' | 'digest' | 'ctx'>): boolean =>
  typeof r.ctx.ask === 'function' && !!r.ctx.outDir && (!!r.question || (r.digest && r.text.length > READER_AT));

function saveText(dir: string, text: string): string {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, `fetch-${n}.md`);
    try { fs.writeFileSync(file, text, { flag: 'wx' }); return file; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
}

/** `<line>: <heading>` for the first headings of the text, with line numbers in the file. A `#` line inside a code fence is a comment, not a heading. */
export function headingsOf(text: string): string {
  const out: string[] = [];
  let fence = '';
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (f) { if (!fence) fence = f[1]![0]!; else if (f[1]![0] === fence && f[2]!.trim() === '') fence = ''; return; }
    if (fence || out.length >= HEADINGS) return;
    if (/^#{1,6}\s+\S/.test(l)) out.push(`${i + 1}: ${l.replace(/^#+\s+/, '').trim()}`);
    else if (/^(?:=+|-{2,})\s*$/.test(l) && i > 0 && /^[^\s#>|*+\-`]/.test(lines[i - 1]!) && (i < 2 || lines[i - 2]!.trim() === '')) out.push(`${i}: ${lines[i - 1]!.trim()}`);
  });
  return out.join(', ');
}

/** Cuts `text` into parts of about `size` chars, at a line end when there is one near. */
function partsOf(text: string, size: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + size);
    if (end < text.length) { const nl = text.lastIndexOf('\n', end); if (nl > at + size / 2) end = nl + 1; }
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** Reads a long page (or answers a question about one) through `ctx.ask`. A failed ask gives the full text and the reason. */
export async function readLong(r: ReadIn): Promise<ReadOut> {
  const { ctx } = r;
  const text = ctx.redact(r.text);   // a logged-in page may show a saved key: neither the file nor the cheap model gets it
  let file: string;
  try { file = saveText(ctx.outDir, text); } catch (e) { return { chars: text.length, extra: [`The reader could not save the page (${why(e)}).`], body: text }; }
  const lines = text.split('\n').length;
  const rule = r.question ? `${ANSWER_RULES}\n\nQuestion: ${r.question}` : DIGEST_RULES;
  const about = `Page: ${r.title ? `${r.title} ` : ''}(${r.url})`;
  try {
    const tokens = Number(ctx.setting('fetch.askContext'));
    const size = ((Number.isFinite(tokens) && tokens > SPARE_TOKENS ? tokens : 200_000) - SPARE_TOKENS) * CHARS_PER_TOKEN;
    const parts = partsOf(text, size);
    let got: { text: string; model: string };
    if (parts.length === 1) got = await ctx.ask({ prompt: `${rule}\n\n${about}\n\n${text}` });
    else {
      const answers: string[] = [];
      for (const [i, p] of parts.entries()) answers.push((await ctx.ask({ prompt: `${rule}\n\n${about}\nThis is part ${i + 1} of ${parts.length} of the page. Answer from this part only.\n\n${p}` })).text);
      got = await ctx.ask({ prompt: `${rule}\n\n${about}\nThe page was read in ${parts.length} parts. These are the answers, one per part. Join them into one answer.\n\n${answers.map((a, i) => `Part ${i + 1}:\n${a}`).join('\n\n')}` });
    }
    const heads = headingsOf(text);
    return {
      chars: text.length,
      extra: [`Answered by ${got.model}.`],
      body: `${got.text.trim()}\n\nThe whole page is in ${file} (${lines} lines).${heads ? ` Its headings: ${heads}` : ''}`,
    };
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    return { chars: text.length, extra: [`The reader could not run (${why(e)}), so this is the whole text. It is also in ${file}.`], body: text };
  }
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 200);
