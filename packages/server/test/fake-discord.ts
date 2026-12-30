// A scripted Discord on 127.0.0.1 for tests: a hand-made WebSocket gateway (no dependency) and REST under /api/v10.
// Nothing here reaches the network. The token is never checked; tests read it from the recorded frames and headers.
import http from 'node:http';
import crypto from 'node:crypto';
import type { Duplex } from 'node:stream';
import type { AddressInfo } from 'node:net';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export type GatewayFrame = { conn: number; raw: string; json: any; masked: boolean };
/** `body` of a multipart request is `{ payload, files: [{ name, size }] }`; `buf` is the request as it arrived. */
export type RestRequest = { method: string; path: string; headers: Record<string, string>; body: any; raw: string; buf: Buffer };
/** A Buffer `body` goes out as it is; `code` adds Discord's JSON error code to the body. */
export type RestReply = { status?: number; headers?: Record<string, string>; body?: unknown; code?: number; delayMs?: number };
export type FakeChannel = { type?: number; guild_id?: string; status?: number; delayMs?: number; parent_id?: string; permission_overwrites?: Array<{ id: string; type: number; allow?: string; deny?: string }> };
/** The `application.id` of every READY. */
export const APP_ID = '900000000000000001';
export type FakeUser = { id: string; bot?: boolean; username?: string };
type HistoryMessage = { id: string; channel_id: string } & Record<string, unknown>;

export type FakeDiscordOpts = {
  /** Send op 10 Hello on connect (default true). */
  autoHello?: boolean;
  heartbeatInterval?: number;
  /** Answer every op 1 with op 11 (default true). Turn off to script a dead link. */
  autoAck?: boolean;
  /** Answer Identify with READY for this user (default: no, the test sends it). */
  user?: FakeUser;
  /** Answer a Resume with the dispatches after `seq` and RESUMED (default true; false leaves it to the test). */
  autoResume?: boolean;
};

type Conn = { id: number; sock: Duplex; open: boolean };

export type FakeDiscord = Awaited<ReturnType<typeof startFakeDiscord>>;

export async function startFakeDiscord(opts: FakeDiscordOpts = {}) {
  const frames: GatewayFrame[] = [];
  const requests: RestRequest[] = [];
  const conns: Conn[] = [];
  const sent: Array<{ s: number; t: string; d: unknown }> = []; // every dispatch, for replay on Resume
  const channels = new Map<string, FakeChannel>();
  const history = new Map<string, HistoryMessage[]>();
  const clientCloses: Array<{ conn: number; code: number | undefined }> = [];
  const routes = new Map<string, RestReply[]>();
  const waiters: Array<() => void> = [];
  const upgrades: Array<{ url: string; headers: Record<string, string> }> = [];
  const o = { autoHello: true, heartbeatInterval: 45000, autoAck: true, autoResume: true, ...opts };
  let seq = 0;
  let nextConn = 0;
  let sessionId = 'fake-session';
  let nextId = 0;
  const snowflake = () => String(800000000000000000n + BigInt(++nextId));
  const files = new Map<string, Buffer>(); // the fake CDN

  const wake = () => { for (const w of waiters.splice(0)) w(); };
  const waitFor = <T>(find: () => T | undefined, ms = 3000, what = 'a fake-discord event'): Promise<T> =>
    new Promise((resolve, reject) => {
      const t0 = Date.now();
      const check = () => {
        const v = find();
        if (v !== undefined) return resolve(v);
        if (Date.now() - t0 > ms) return reject(new Error(`timed out waiting for ${what}`));
        waiters.push(check);
        setTimeout(wake, 25);
      };
      check();
    });

  // ---- WebSocket framing (server side: unmasked out, masked in) ----
  const frameOut = (opcode: number, payload: Buffer): Buffer => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | opcode, n])
      : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
      : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    return Buffer.concat([head, payload]);
  };
  const write = (c: Conn, buf: Buffer) => { if (c.open && !c.sock.destroyed) c.sock.write(buf); };
  const cur = (): Conn => {
    const c = [...conns].reverse().find((x) => x.open);
    if (!c) throw new Error('fake-discord: no open gateway connection');
    return c;
  };

  const onClientFrame = (c: Conn, opcode: number, payload: Buffer, masked: boolean) => {
    if (opcode === 8) { // close: echo it and end
      clientCloses.push({ conn: c.id, code: payload.length >= 2 ? payload.readUInt16BE(0) : undefined });
      write(c, frameOut(8, payload.subarray(0, 2)));
      c.open = false; c.sock.end();
      return;
    }
    if (opcode === 9) return write(c, frameOut(10, payload));
    if (opcode !== 1) return;
    const raw = payload.toString('utf8');
    let json: any; try { json = JSON.parse(raw); } catch { json = undefined; }
    frames.push({ conn: c.id, raw, json, masked });
    if (json?.op === 1 && o.autoAck) write(c, frameOut(1, Buffer.from(JSON.stringify({ op: 11 }))));
    if (json?.op === 2 && o.user) api.ready(o.user);
    if (json?.op === 6 && o.autoResume) {
      const from = Number(json.d?.seq ?? 0);
      for (const e of sent) if (e.s > from) write(c, frameOut(1, Buffer.from(JSON.stringify({ op: 0, s: e.s, t: e.t, d: e.d }))));
      api.dispatch('RESUMED', {});
    }
    wake();
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => void rest(req, res, Buffer.concat(chunks)));
  });

  server.on('upgrade', (req, sock: Duplex) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') return void sock.destroy();
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const c: Conn = { id: ++nextConn, sock, open: true };
    conns.push(c);
    upgrades.push({ url: req.url ?? '', headers: req.headers as Record<string, string> });
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const opcode = buf[0] & 15;
        const masked = (buf[1] & 128) !== 0;
        let len = buf[1] & 127;
        let at = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
        const mask = masked ? buf.subarray(at, at + 4) : undefined;
        if (masked) at += 4;
        if (buf.length < at + len) return;
        const payload = Buffer.from(buf.subarray(at, at + len));
        if (mask) for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
        buf = buf.subarray(at + len);
        onClientFrame(c, opcode, payload, masked);
      }
    });
    sock.on('close', () => { c.open = false; wake(); });
    sock.on('error', () => { c.open = false; });
    if (o.autoHello) api.hello(o.heartbeatInterval);
    wake();
  });

  // ---- REST ----
  async function multipart(buf: Buffer, type: string) {
    const form = await new Response(new Uint8Array(buf), { headers: { 'content-type': type } }).formData();
    const out: { payload: any; files: Array<{ name: string; size: number }> } = { payload: undefined, files: [] };
    for (const [k, v] of form) {
      if (typeof v !== 'string') out.files.push({ name: v.name, size: v.size });
      else if (k === 'payload_json') out.payload = JSON.parse(v);
    }
    return out;
  }

  /** The answer of an unscripted request. */
  function defaultReply(method: string, path: string, body: any, query: URLSearchParams): RestReply {
    let m: RegExpExecArray | null;
    if (method === 'GET' && (m = /^\/channels\/(\d+)$/.exec(path)) && channels.has(m[1])) {
      const ch = channels.get(m[1])!;
      return ch.status && ch.status !== 200
        ? { status: ch.status, body: { message: 'Missing Access', code: 50001 }, delayMs: ch.delayMs }
        : { status: 200, body: { id: m[1], type: ch.type ?? 12, guild_id: ch.guild_id, parent_id: ch.parent_id, permission_overwrites: ch.permission_overwrites }, delayMs: ch.delayMs };
    }
    if (method === 'POST' && /^\/channels\/\d+\/messages$/.test(path)) return { body: { id: String(1000 + requests.length), content: (body?.payload ?? body)?.content } };
    if (method === 'PATCH' && (m = /^\/channels\/\d+\/messages\/(\d+)$/.exec(path))) return { body: { id: m[1], content: body?.content } };
    if (method === 'POST' && (m = /^\/channels\/(\d+)(?:\/messages\/(\d+))?\/threads$/.exec(path))) {
      // a thread from a message has the message's id; without a message Discord's default type is private (12)
      const id = m[2] ?? snowflake();
      const thread = { type: m[2] ? 11 : body?.type ?? 12, parent_id: m[1], guild_id: channels.get(m[1])?.guild_id };
      channels.set(id, thread);
      return { status: 201, body: { id, name: body?.name, ...thread } };
    }
    if (method === 'GET' && (m = /^\/channels\/(\d+)\/messages$/.exec(path))) {
      const after = BigInt(query.get('after') ?? '0');
      const limit = Number(query.get('limit') ?? 50);
      const newer = (history.get(m[1]) ?? []).filter((message) => BigInt(message.id) > after);
      newer.sort((a, b) => (BigInt(a.id) > BigInt(b.id) ? -1 : 1));
      // newest first; with `after`, Discord gives the ones right after it, so that a client can page forward
      return { body: query.has('after') ? newer.slice(-limit) : newer.slice(0, limit) };
    }
    if (method === 'PUT' && /^\/channels\/\d+\/thread-members\/@me$/.test(path)) return { status: 204 };
    if (method === 'PUT' && /^\/applications\/\d+\/guilds\/\d+\/commands$/.test(path)) return { body };
    if (method === 'POST' && /^\/interactions\/[^/]+\/[^/]+\/callback$/.test(path)) return { status: 204 };
    if ((method === 'PATCH' || method === 'POST') && /^\/webhooks\/\d+\/[^/]+(\/messages\/[^/]+)?$/.test(path)) return { body: { id: snowflake(), content: body?.content } };
    if (method === 'GET' && files.has(path)) return { headers: { 'content-type': 'application/octet-stream' }, body: files.get(path) };
    return { status: 404, body: { message: 'Unknown', code: 0 } };
  }

  async function rest(req: http.IncomingMessage, res: http.ServerResponse, buf: Buffer) {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.startsWith('/api/v10') ? url.pathname.slice('/api/v10'.length) : url.pathname;
    const raw = buf.toString('utf8');
    const type = req.headers['content-type'] ?? '';
    let body: any = raw;
    try { body = type.startsWith('multipart/') ? await multipart(buf, type) : raw ? JSON.parse(raw) : undefined; } catch { /* keep raw */ }
    const rec: RestRequest = { method: req.method ?? 'GET', path: path + url.search, headers: req.headers as Record<string, string>, body, raw, buf };
    requests.push(rec);
    wake();
    let reply: RestReply | undefined;
    const q = routes.get(`${rec.method} ${path}`);
    if (q?.length) reply = q.length > 1 ? q.shift() : q[0]; // the last scripted reply sticks
    else reply = defaultReply(rec.method, path, body, url.searchParams);
    if (reply?.delayMs) await new Promise((r) => setTimeout(r, reply!.delayMs));
    const data = reply?.code === undefined ? reply?.body : { message: 'Error', ...(reply.body as object | undefined), code: reply.code };
    const payload = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data ?? {});
    res.writeHead(reply?.status ?? 200, { 'content-type': 'application/json', ...reply?.headers });
    res.end(payload);
  }

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;

  const api = {
    port,
    /** ws:// URL for the gateway and http:// base for REST; pass these to makeDiscord(host, overrides). */
    gatewayUrl: `ws://127.0.0.1:${port}/?v=10&encoding=json`,
    apiUrl: `http://127.0.0.1:${port}/api/v10`,
    frames, requests, upgrades, clientCloses,
    get connections() { return conns.length; },
    get openConnections() { return conns.filter((c) => c.open).length; },

    // -- gateway script --
    hello(interval = o.heartbeatInterval) { write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 10, d: { heartbeat_interval: interval } })))); },
    ready(user: FakeUser, extra: { session_id?: string; resume_gateway_url?: string } = {}) {
      sessionId = extra.session_id ?? sessionId;
      api.dispatch('READY', { v: 10, user: { bot: true, username: 'reins-test', ...user }, application: { id: APP_ID }, session_id: sessionId, resume_gateway_url: extra.resume_gateway_url ?? `ws://127.0.0.1:${port}` , guilds: [] });
    },
    resumed() { api.dispatch('RESUMED', {}); },
    /** INTERACTION_CREATE (2 command, 3 component, 4 autocomplete); `d` adds `data`, `guild_id`, `channel_id`, `member`. Returns what was sent. */
    interaction(type: number, d: Record<string, unknown> = {}) {
      const id = snowflake();
      const sentData = { id, application_id: APP_ID, type, token: `itok-${id}`, version: 1, ...d };
      api.dispatch('INTERACTION_CREATE', sentData);
      return sentData as { id: string; application_id: string; type: number; token: string } & Record<string, unknown>;
    },
    /** A dispatch with the next `s`; it is kept so a Resume can replay it. Returns its s. */
    dispatch(t: string, d: unknown) {
      const s = ++seq;
      if (t !== 'RESUMED') sent.push({ s, t, d });
      write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 0, s, t, d }))));
      return s;
    },
    /** Take a dispatch into the replay log without sending it (a message the client missed while down). */
    miss(t: string, d: unknown) { const s = ++seq; sent.push({ s, t, d }); return s; },
    op7() { write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 7, d: null })))); },
    op9(resumable: boolean) { write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 9, d: resumable })))); },
    /** An op 1 from the server: the client must beat at once. */
    heartbeatRequest() { write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 1, d: null })))); },
    ack() { write(cur(), frameOut(1, Buffer.from(JSON.stringify({ op: 11 })))); },
    sendRaw(text: string) { write(cur(), frameOut(1, Buffer.from(text))); },
    /** A close frame with a code and reason; the client answers and the socket ends. */
    close(code: number, reason = '') {
      const c = cur();
      const p = Buffer.alloc(2 + Buffer.byteLength(reason)); p.writeUInt16BE(code); p.write(reason, 2);
      write(c, frameOut(8, p));
    },
    /** Kill the TCP socket with no close frame (the client sees 1006). */
    drop() { const c = cur(); c.open = false; c.sock.destroy(); },

    // -- recorded client traffic --
    framesOp(op: number) { return frames.filter((f) => f.json?.op === op); },
    waitFrame(op: number, nth = 1, ms?: number) { return waitFor(() => api.framesOp(op)[nth - 1], ms, `gateway op ${op} #${nth}`); },
    waitConnection(n = 1, ms?: number) { return waitFor(() => (conns.length >= n ? conns[n - 1] : undefined), ms, `connection #${n}`); },
    waitRequest(match: (r: RestRequest) => boolean, ms?: number) { return waitFor(() => requests.find(match), ms, 'a REST request'); },
    requestsFor(method: string, pattern: RegExp) { return requests.filter((r) => r.method === method && pattern.test(r.path)); },

    // -- REST script --
    /** GET /channels/{id} answers this (default type 12). */
    channel(id: string, c: FakeChannel) { channels.set(id, c); },
    /** Put a message in REST history without delivering it over the gateway. */
    rememberMessage(message: HistoryMessage) {
      const messages = history.get(message.channel_id) ?? [];
      messages.push(message);
      history.set(message.channel_id, messages);
    },
    /** Queue replies for `METHOD /path` (without /api/v10); the last one sticks. */
    route(method: string, path: string, ...replies: RestReply[]) { routes.set(`${method} ${path}`, replies); },
    /** A file on the fake CDN, shaped like a message attachment. `route('GET', path, ...)` can script it (a redirect, say). */
    attachment(filename: string, bytes: Buffer) {
      const id = snowflake();
      const path = `/cdn/attachments/${id}/${encodeURIComponent(filename)}`;
      files.set(path, bytes);
      return { id, filename, size: bytes.length, url: `http://127.0.0.1:${port}${path}`, path };
    },

    async stop() {
      for (const c of conns) { c.open = false; c.sock.destroy(); }
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
  return api;
}
