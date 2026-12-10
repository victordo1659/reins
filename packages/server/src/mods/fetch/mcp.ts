// Keyless MCP search (W33 W1, spec D1): one JSON-RPC `tools/call` over HTTP, read from a JSON or an SSE body (after Hermes web/keyless_mcp.py).
import type { GetOpts, GetResult } from './net.js';

type Get = (url: string, o: Pick<GetOpts, 'method' | 'body' | 'headers'>) => Promise<Pick<GetResult, 'status' | 'bytes'>>;

/** The first text item of an MCP answer: a plain JSON body or SSE `data:` lines. A JSON-RPC error or an `isError` result throws. */
export function parseMcpBody(body: string): string {
  const one = (payload: string): string | undefined => {
    const p = payload.trim();
    if (!p.startsWith('{')) return undefined;
    const data = JSON.parse(p) as { error?: { message?: string }; result?: { isError?: boolean; content?: Array<{ text?: unknown }> } };
    if (data.error) throw new Error(String(data.error.message ?? JSON.stringify(data.error)));
    const texts = (data.result?.content ?? []).map((c) => (typeof c?.text === 'string' ? c.text : ''));
    if (data.result?.isError) throw new Error(texts.filter(Boolean).join(' ') || 'the MCP tool failed');
    return texts.find(Boolean) ?? '';
  };
  const lines = body.split(/\r\n|\r|\n/); // not split('\n') alone, and never a Unicode line break: U+2028 sits inside page text
  const candidates = [...(body.trim().startsWith('{') ? [body.trim()] : []), ...lines.filter((l) => l.startsWith('data: ')).map((l) => l.slice(6))];
  let seen = false;
  for (const c of candidates) {
    let text: string | undefined;
    try { text = one(c); } catch (e) { if (e instanceof SyntaxError) continue; throw e; }
    if (text) return text;
    seen = seen || text === '';
  }
  throw new Error(seen ? 'the MCP answer had no text' : 'the MCP answer was in a shape that is not known');
}

/** POST a `tools/call` and return the text of the answer. */
export async function mcpCall(get: Get, url: string, tool: string, args: unknown): Promise<string> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } });
  const res = await get(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'reins' } });
  const text = res.bytes.toString('utf8');
  if (res.status < 200 || res.status > 299) throw new Error(`it answered ${res.status}: ${text.slice(0, 200)}`);
  return parseMcpBody(text);
}

export interface TextHit { title: string; url: string; text: string }
const LABELS = ['Title:', 'URL:', 'Highlights:', 'Published:', 'Author:'];

/** Exa's `---` separated `Title:` / `URL:` / `Highlights:` blocks. */
export function parseExaText(text: string): TextHit[] {
  const out: TextHit[] = [];
  for (const block of text.split('\n---\n')) {
    let title = '', url = '', inHigh = false;
    const high: string[] = [];
    for (const raw of block.split(/\r\n|\r|\n/)) {
      const s = raw.trim();
      if (s.startsWith('Title:')) title = s.slice(6).trim();
      else if (s.startsWith('URL:')) url = s.slice(4).trim();
      else if (inHigh && s && !LABELS.some((l) => s.startsWith(l))) high.push(s);
      if (LABELS.some((l) => s.startsWith(l))) inHigh = s.startsWith('Highlights:');
    }
    if (/^https?:\/\//.test(url)) out.push({ title, url, text: high.join(' ') });
  }
  return out;
}
