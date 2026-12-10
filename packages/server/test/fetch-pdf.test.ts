// W32 F2: PDF to text. The PDFs are made in code (as media-fixtures.ts does), so no binary file is in the repo.
import { describe, expect, it, vi } from 'vitest';
import * as unpdf from 'unpdf';
import { pdfToText } from '../src/mods/fetch/pdf.js';
import { pdfSaying } from './media-fixtures.js';

vi.mock('unpdf', async (orig) => {
  const real = await orig<typeof import('unpdf')>();
  return { ...real, getDocumentProxy: vi.fn(real.getDocumentProxy) };
});

/** A PDF with one page per entry; each entry is the lines of text on that page (none: an image-only page). */
function pdfPages(pages: string[][]): Uint8Array {
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const stream = lines.length ? `BT /F1 12 Tf 72 700 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ')} ET` : '';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

const para = (word: string) => Array.from({ length: 6 }, (_, i) => `${word} line ${i + 1}: the quick brown fox jumps over the lazy dog again and again.`);

describe('pdfToText', () => {
  it('gives each page its text after a page marker', async () => {
    const r = await pdfToText(pdfPages([para('Alpha'), para('Bravo')]));
    expect(r.pages).toBe(2);
    expect(r.scan).toBe(false);
    expect(r.text).toMatch(/^--- page 1 ---\nAlpha line 1/);
    expect(r.text.indexOf('--- page 1 ---')).toBeLessThan(r.text.indexOf('Alpha line 6'));
    expect(r.text.indexOf('Alpha line 6')).toBeLessThan(r.text.indexOf('--- page 2 ---'));
    expect(r.text.indexOf('--- page 2 ---')).toBeLessThan(r.text.indexOf('Bravo line 1'));
  });

  it('reads the one-page PDF the media tests use', async () => {
    const r = await pdfToText(new Uint8Array(pdfSaying('Hello')));
    expect(r.pages).toBe(1);
    expect(r.text).toContain('Hello');
    expect(r.scan).toBe(true); // too little text to be a document
  });

  it('marks an image-only PDF as a scan', async () => {
    const r = await pdfToText(pdfPages([[], []]));
    expect(r.pages).toBe(2);
    expect(r.scan).toBe(true);
  });

  it('opens the file with isEvalSupported false', async () => {
    await pdfToText(pdfPages([para('Alpha')]));
    const call = vi.mocked(unpdf.getDocumentProxy).mock.calls.at(-1)!;
    expect(call[1]).toMatchObject({ isEvalSupported: false });
  });

  it('reads at most 500 pages and says so', async () => {
    const r = await pdfToText(pdfPages(Array.from({ length: 501 }, (_, i) => [`page number ${i + 1} has a short line of text`])));
    expect(r.pages).toBe(501);
    expect(r.text).toContain('--- page 500 ---');
    expect(r.text).not.toContain('--- page 501 ---');
    expect(r.text.trimEnd().endsWith('Only the first 500 pages were read.')).toBe(true);
  }, 60_000);
});
