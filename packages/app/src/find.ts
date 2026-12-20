import { get } from './api.js';
import type { Cmd } from './commandBar.js';
import type { Feed, Knot } from './feed.js';

/** One line of GET /api/search: a row of a chat that holds the words. */
export interface Hit { sessionId: string; seq: number; ts: number; who: 'you' | 'ai'; title: string; snippet: string; at: number }

export const searchChats = (q: string) => get<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`);

/** The "In chats" lines of the command bar. `openAt` opens the chat and shows the row. */
export const hitCmds = (hits: Hit[], openAt: (id: string, seq: number) => void): Cmd[] =>
  hits.map((h) => ({ id: `h:${h.sessionId}:${h.seq}`, group: 'In chats', label: h.snippet, hint: `${h.title} . ${h.who === 'you' ? 'you' : 'AI'}`, run: () => openAt(h.sessionId, h.seq) }));

/** The knot whose beads hold row `seq`; undefined for a row that sits on the rein by itself. */
export function knotOf(f: Feed, seq: number): Knot | undefined {
  const has = (k: Knot) => k.beads.some((b) => b.seq === seq);
  for (const p of f.pieces) {
    if (p.type === 'turn') { if (has(p.knot)) return p.knot; }
    else if (p.type === 'run') for (const i of p.items) if ('knot' in i && has(i.knot)) return i.knot;
  }
  return undefined;
}
