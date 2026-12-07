// A PDF to text with unpdf (pdf.js). Only the parse worker loads this file (see parse-worker.ts).
import { getDocumentProxy } from 'unpdf';

const MAX_PAGES = 500;
const SCAN_BELOW = 200; // fewer non-space chars than this: the file is a scan, so its text says nothing

export async function pdfToText(bytes: Uint8Array): Promise<{ text: string; pages: number; scan: boolean }> {
  // isEvalSupported false: older pdf.js ran font programs through eval (CVE-2024-4367). The pdf.js inside unpdf 2.2.3 has no such option
  // and no eval path left, so the flag is belt and braces; it is passed through a variable because the types no longer know it.
  const options = { isEvalSupported: false };
  const pdf = await getDocumentProxy(new Uint8Array(bytes), options as never);
  const out: string[] = [];
  let solid = 0;
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
    const page = await pdf.getPage(n);
    const items = (await page.getTextContent()).items as { str?: string; hasEOL?: boolean }[];
    const text = items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('').trim();
    solid += text.replace(/\s/g, '').length;
    out.push(`--- page ${n} ---\n${text}`);
  }
  if (pdf.numPages > MAX_PAGES) out.push('Only the first 500 pages were read.');
  return { text: out.join('\n\n'), pages: pdf.numPages, scan: solid < SCAN_BELOW };
}