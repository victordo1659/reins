// A small Chrome DevTools Protocol client over Node's global WebSocket (W33 D4). No dependency; we use about 20 methods.
const CALL_MS = 30_000; // a technical guard: one call that never answers must not hang a turn

export interface Cdp {
  /** One call. `sessionId` aims it at an attached target. Rejects with the browser's own words, or at 30 s. */
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  /** Calls `fn` for every event of this method; answers what stops it. */
  on(method: string, fn: (params: Record<string, unknown>, sessionId?: string) => void): () => void;
  /** Attaches to a target (flat sessions, as Hermes does); answers the session id. */
  attach(targetId: string): Promise<string>;
  close(): void;
  /** Called once when the socket drops (the browser died or was closed), also after `close`. */
  onClose(fn: () => void): void;
}

export async function connect(wsUrl: string): Promise<Cdp> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((ok, no) => {
    ws.addEventListener('open', () => ok(), { once: true });
    ws.addEventListener('error', () => no(new Error('The browser did not accept the connection.')), { once: true });
  });
  let id = 0;
  const pending = new Map<number, { ok(v: never): void; no(e: Error): void; timer: NodeJS.Timeout }>();
  const handlers = new Map<string, Set<(p: Record<string, unknown>, s?: string) => void>>();
  const closers: Array<() => void> = [];
  let closed = false;
  ws.addEventListener('message', (m) => {
    let d: { id?: number; result?: never; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
    try { d = JSON.parse(String(m.data)); } catch { return; }
    if (d.id !== undefined) {
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.error) p.no(new Error(d.error.message)); else p.ok(d.result as never);
    } else if (d.method) for (const f of handlers.get(d.method) ?? []) f(d.params ?? {}, d.sessionId);
  });
  ws.addEventListener('close', () => {
    closed = true;
    for (const p of pending.values()) { clearTimeout(p.timer); p.no(new Error('The browser closed.')); }
    pending.clear();
    for (const f of closers) f();
  });
  const send: Cdp['send'] = (method, params = {}, sessionId) => new Promise((ok, no) => {
    if (closed) return no(new Error('The browser closed.'));
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); no(new Error(`The browser did not answer ${method} in ${CALL_MS / 1000} s.`)); }, CALL_MS);
    pending.set(n, { ok: ok as (v: never) => void, no, timer });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return {
    send,
    on(method, fn) {
      let s = handlers.get(method);
      if (!s) handlers.set(method, (s = new Set()));
      s.add(fn);
      return () => { s.delete(fn); };
    },
    attach: async (targetId) => (await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId,
    close: () => { try { ws.close(); } catch { /* already closed */ } },
    onClose: (fn) => { if (closed) fn(); else closers.push(fn); },
  };
}
