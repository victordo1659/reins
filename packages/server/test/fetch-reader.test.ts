// The long-page reader (W33 W2): a fake `ask` records what it was given.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { headingsOf, readLong } from '../src/mods/fetch/reader.js';
import type { ToolRunCtx } from '../src/mods/types.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function ctxOf(o: { ask?: (p: string) => Promise<{ text: string; model: string }>; settings?: Record<string, unknown>; redact?: (s: string) => string } = {}) {
  const outDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-rd-')), 'out');
  dirs.push(path.dirname(outDir));
  const prompts: string[] = [];
  const ctx = {
    outDir, signal: new AbortController().signal, redact: o.redact ?? ((s: string) => s), setting: (k: string) => o.settings?.[k],
    ask: async ({ prompt }: { prompt: string }) => { prompts.push(prompt); return (o.ask ?? (async () => ({ text: 'THE ANSWER', model: 'small-1' })))(prompt); },
  } as unknown as ToolRunCtx;
  return { ctx, prompts, outDir };
}
/** 60,000 chars with a heading every 100 lines. */
const page = () => Array.from({ length: 1500 }, (_, i) => (i % 100 === 0 ? `## Part ${i / 100}` : `line ${i} of the page, with a fact: ${i * 7}`)).join('\n').padEnd(60_000, '.');

describe('readLong', () => {
  it('a question: the fake gets all 60,000 chars, the file holds the text, the answer and the headings come back', async () => {
    const { ctx, prompts, outDir } = ctxOf();
    const text = page();
    const r = await readLong({ text, title: 'T', url: 'https://x.test/', question: 'what is line 7?', digest: true, ctx });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(text);
    expect(prompts[0]).toContain('what is line 7?');
    const file = path.join(outDir, 'fetch-1.md');
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
    expect(r.chars).toBe(text.length);
    expect(r.extra).toEqual(['Answered by small-1.']);
    expect(r.body).toContain('THE ANSWER');
    expect(r.body).toContain(`The whole page is in ${file} (${text.split('\n').length} lines).`);
    // the heading line numbers are lines of that file
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (const m of r.body.matchAll(/(\d+): (Part \d+)/g)) expect(lines[Number(m[1]) - 1]).toBe(`## ${m[2]}`);
    expect(r.body).toContain('1: Part 0, 101: Part 1');
  });

  it('a saved key on the page reaches neither the cheap model nor the file', async () => {
    const { ctx, prompts, outDir } = ctxOf({ redact: (s) => s.replaceAll('sk-saved-key', '[key]') });
    const r = await readLong({ text: `${page()}\nthe key is sk-saved-key`, title: '', url: 'u', digest: true, ctx });
    expect(prompts[0]).not.toContain('sk-saved-key');
    expect(prompts[0]).toContain('[key]');
    expect(fs.readFileSync(path.join(outDir, 'fetch-1.md'), 'utf8')).not.toContain('sk-saved-key');
    expect(r.body).not.toContain('sk-saved-key');
  });

  it('no question gives a digest prompt; a second page gets the next file name', async () => {
    const { ctx, prompts, outDir } = ctxOf();
    await readLong({ text: page(), title: '', url: 'u', digest: true, ctx });
    await readLong({ text: page(), title: '', url: 'u', digest: true, ctx });
    expect(prompts[0]).toContain('digest');
    expect(fs.existsSync(path.join(outDir, 'fetch-2.md'))).toBe(true);
  });

  it('a text over the model context goes in parts; every char is seen, then one more call joins the answers', async () => {
    // 11,000 tokens, 8,000 spare: 3,000 tokens = 9,000 chars a part
    const { ctx, prompts } = ctxOf({ settings: { 'fetch.askContext': 11_000 } });
    const text = page();
    const r = await readLong({ text, title: '', url: 'u', question: 'q', digest: true, ctx });
    expect(prompts).toHaveLength(Math.ceil(text.length / 9_000) + 1);
    const seen = prompts.slice(0, -1).map((p) => p.slice(p.indexOf('\n\n', p.indexOf('part ')) + 2)).join('');
    expect(seen).toBe(text);
    expect(prompts.at(-1)).toContain('Join them');
    expect(r.body).toContain('THE ANSWER');
  });

  it('an ask that throws gives the whole text and the reason, and the file is still written', async () => {
    const { ctx, outDir } = ctxOf({ ask: async () => { throw new Error('The chat is at its cap.'); } });
    const text = page();
    const r = await readLong({ text, title: '', url: 'u', question: 'q', digest: true, ctx });
    expect(r.body).toBe(text);
    expect(r.extra.join(' ')).toContain('The chat is at its cap.');
    expect(fs.existsSync(path.join(outDir, 'fetch-1.md'))).toBe(true);
  });

  it('headingsOf skips # lines inside a code fence and reads setext headings', () => {
    const t = ['# Top', '', '```', '# | | | | |', '# minute (0-59)', '```', '', 'Next part', '---------', '', '~~~sh', '# not one', '~~~', '## Last'].join('\n');
    expect(headingsOf(t)).toBe('1: Top, 8: Next part, 14: Last');
  });

  it('headingsOf keeps the first 40', () => {
    const t = Array.from({ length: 60 }, (_, i) => `# H${i}`).join('\n');
    expect(headingsOf(t).split(', ')).toHaveLength(40);
  });
});
