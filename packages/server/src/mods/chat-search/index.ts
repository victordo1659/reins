// The chat-search mod (W46): GET /api/search?q= finds words inside the chats (what you wrote, what the AI answered).
import type { ModApi, RouteHost, RouteReply } from '../types.js';

const BEFORE = 40;
const AFTER = 100;
const PER_CHAT = 3;
const TOTAL = 30;
const POOL = 300;

const one = (s: string) => s.replace(/\s+/g, ' ');
const bad = (error: string): RouteReply => ({ status: 400, body: { error } });

/** One line around the first match: 40 characters before and 100 after, "..." where it was cut. `at` is the match's place in it, found in the text itself. */
export function snippetOf(text: string, q: string): { snippet: string; at: number } {
  const m = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').exec(text);
  const i = m?.index ?? 0;
  const len = m ? m[0].length : 0;
  const from = Math.max(0, i - BEFORE);
  const to = i + len + AFTER;
  const head = (from > 0 ? '...' : '') + one(text.slice(from, i));
  return { snippet: head + one(text.slice(i, to)) + (to < text.length ? '...' : ''), at: head.length };
}

export default function activate(api: Pick<ModApi, 'registerRoute'>): void {
  api.registerRoute('search', (host: RouteHost) => (r) => {
    if (r.method !== 'GET' || r.sub !== '') return { status: 404, body: { error: 'Not found.' } };
    const q = (r.query.get('q') ?? '').trim();
    if (q.length < 2 || q.length > 200) return bad('Type at least 2 letters.');
    if (host.has(q)) return bad('That search holds a saved key.');
    const per = new Map<string, number>();
    const hits = [];
    for (const h of host.findText(q, POOL)) {
      const chat = host.chat(h.sessionId);
      if (!chat) continue;
      const n = per.get(h.sessionId) ?? 0;
      if (n >= PER_CHAT) continue;
      per.set(h.sessionId, n + 1);
      hits.push({ sessionId: h.sessionId, seq: h.seq, ts: h.ts, who: h.who, title: chat.title, ...snippetOf(h.text, q) });
      if (hits.length >= TOTAL) break;
    }
    return { status: 200, body: hits };
  });
}
