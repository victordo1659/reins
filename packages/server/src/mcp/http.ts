// An MCP connection over HTTP that looks like a child's pipes, so `openClient` stays as it is (W34 D3).
// Streamable HTTP (one POST per line) and legacy SSE (a GET stream, POSTs to the `endpoint` event).
import { EventEmitter } from 'node:events';
import type { Pipes } from './client.js';

export interface HttpOpts {
  url: string;
  /** Unset = Streamable HTTP, then SSE once when the first POST gets a 400, 404 or 405. */
  transport?: 'http' | 'sse';
  /** Headers with their `${VAR}` holes already filled. */
  headers: Record<string, string>;
  signal: AbortSignal;
  /** The longest line pushed whole; a longer event is pushed cut, so the client fails only that call. */
  maxLine: number;
  /** The server's name, for the words a user reads. */
  label?: string;
}

/** Server-sent events: lines end in CRLF, LF or a lone CR (never a Unicode break); `data:` lines of one event are joined with LF. */
async function readEvents(body: ReadableStream<Uint8Array>, on: (type: string, data: string) => void): Promise<void> {
  const dec = new TextDecoder();
  const reader = body.getReader();
  let buf = '';
  let type = '';
  let data: string[] = [];
  const line = (l: string) => {
    if (l === '') {
      if (data.length) on(type || 'message', data.join('\n'));
      type = '';
      data = [];
      return;
    }
    if (l.startsWith(':')) return;
    const c = l.indexOf(':');
    const field = c < 0 ? l : l.slice(0, c);
    const value = c < 0 ? '' : l.slice(c + 1).replace(/^ /, '');
    if (field === 'event') type = value;
    else if (field === 'data') data.push(value);
  };
  const drain = (final: boolean) => {
    const re = final ? /\r\n|\r|\n/ : /\r\n|\n|\r(?!$)/; // a CR at the end of a chunk may be half a CRLF
    let m: RegExpExecArray | null;
    while ((m = re.exec(buf))) {
      line(buf.slice(0, m.index));
      buf = buf.slice(m.index + m[0].length);
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    drain(false);
  }
  buf += dec.decode();
  drain(true);
  if (buf) line(buf);
  line('');
}

export function httpPipes(o: HttpOpts): Pipes & { kill(): void } {
  const label = o.label ?? 'server';
  const out = new EventEmitter();
  const err = new EventEmitter();
  const ee = new EventEmitter();
  const ac = new AbortController();
  let mode = o.transport;
  let sessionId: string | undefined;
  let version: string | undefined;
  let initId: unknown;
  let first = true;
  let closed = false;
  let postUrl = o.url;
  let sse: Promise<void> | undefined;

  const note = (words: string) => err.emit('data', words + '\n');
  const close = (words?: string) => {
    if (closed) return;
    closed = true;
    if (words) note(words);
    ac.abort();
    ee.emit('close');
  };
  const fail = (id: unknown, words: string) => {
    note(words);
    if (id !== undefined && id !== null) out.emit('data', JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: words } }) + '\n');
  };
  /** One failed status. Returns after it settled the request or closed the connection. */
  const refuse = (status: number, id: unknown) => {
    if (status === 401 || status === 403) close(`MCP server ${label} refused the sign-in (${status}). If it uses OAuth, Reins cannot sign in to it yet; give it a token in its headers if the server offers one.`);
    else if (status === 404 && sessionId) close(`MCP server ${label} ended the session (404).`);
    else fail(id, `MCP server ${label} answered ${status}.`);
  };
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...o.headers,
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    ...(version ? { 'MCP-Protocol-Version': version } : {}),
    ...extra,
  });
  const answered = new Set<unknown>();
  /** One message from the server, pushed as one line. */
  const push = (data: string) => {
    if (data.length > o.maxLine) { out.emit('data', data.slice(0, o.maxLine + 1) + '\n'); return; }
    let m: any;
    try { m = JSON.parse(data); } catch { return; }
    for (const one of Array.isArray(m) ? m : [m]) {
      if (!one || typeof one !== 'object') continue;
      if (one.id !== undefined && typeof one.method !== 'string') answered.add(one.id);
      if (initId !== undefined && one.id === initId && typeof one.result?.protocolVersion === 'string') version = one.result.protocolVersion;
      out.emit('data', JSON.stringify(one) + '\n');
    }
  };

  const postHttp = async (id: unknown, line: string): Promise<boolean> => {
    const res = await fetch(o.url, { method: 'POST', headers: headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }), body: line, redirect: 'error', signal: ac.signal });
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    if (!res.ok) {
      await res.body?.cancel();
      if (first && !o.transport && [400, 404, 405].includes(res.status)) return false;
      first = false;
      refuse(res.status, id);
      return true;
    }
    first = false;
    if (res.status === 202 || !res.body) { await res.body?.cancel(); return true; }
    if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) await readEvents(res.body, (t, d) => { if (t === 'message') push(d); });
    else push(await res.text());
    if (id !== undefined && id !== null && !answered.has(id)) fail(id, `MCP server ${label} sent no answer.`);
    return true;
  };

  const startSse = () => new Promise<void>((ok, no) => {
    fetch(o.url, { headers: headers({ Accept: 'text/event-stream' }), redirect: 'error', signal: ac.signal }).then(async (res) => {
      if (!res.ok || !res.body) { await res.body?.cancel(); no(res.status); return; }
      await readEvents(res.body, (t, d) => {
        if (t === 'endpoint') {
          const u = new URL(d.trim(), o.url);
          if (u.origin !== new URL(o.url).origin) { close(`MCP server ${label} sent an address on another host, so Reins did not use it.`); return; }
          postUrl = u.href;
          ok();
        } else if (t === 'message') push(d);
      });
      close(`MCP server ${label} closed its event stream.`);
    }).catch((e) => { close(`MCP server ${label} lost its event stream.`); no(e); });
  });

  const postSse = async (id: unknown, line: string): Promise<void> => {
    await (sse ??= startSse());
    const res = await fetch(postUrl, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: line, redirect: 'error', signal: ac.signal });
    await res.body?.cancel();
    if (!res.ok) refuse(res.status, id);
  };

  const send = async (line: string) => {
    let id: unknown;
    try {
      const m = JSON.parse(line);
      id = m.id;
      if (m.method === 'initialize') initId = m.id;
    } catch { return; }
    try {
      if (mode !== 'sse' && (await postHttp(id, line))) { mode ??= 'http'; return; }
      mode = 'sse';
      await postSse(id, line);
    } catch (e) {
      if (closed) return;
      if (typeof e === 'number') refuse(e, id);
      else fail(id, `MCP server ${label} could not be reached.`);
    }
  };

  const kill = () => {
    if (closed) return;
    if (mode !== 'sse' && sessionId) fetch(o.url, { method: 'DELETE', headers: headers(), redirect: 'error', signal: AbortSignal.timeout(2000) }).then((r) => r.body?.cancel(), () => {});
    close();
  };
  o.signal.addEventListener('abort', () => close(), { once: true });
  if (o.signal.aborted) close();

  return Object.assign(ee, {
    stdin: { write: (s: string) => { void send(s.trim()); return true; }, end: kill, on: () => undefined },
    stdout: Object.assign(out, { setEncoding: () => undefined }),
    stderr: Object.assign(err, { setEncoding: () => undefined }),
    kill,
  }) as unknown as Pipes & { kill(): void };
}
