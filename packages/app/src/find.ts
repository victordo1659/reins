import { get } from './api.js';
import type { FileReply } from './FileViewer.js';
import type { Cmd } from './commandBar.js';
import type { Feed, Knot } from './feed.js';

/** One line of GET /api/search: a row of a chat that holds the words. */
export interface Hit { sessionId: string; seq: number; ts: number; who: 'you' | 'ai'; title: string; snippet: string; at: number }

export const searchChats = (q: string) => get<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`);

/** Bold, code ticks and a table's ruler mean nothing in one line of text; a pipe or a `**` of a command stays. */
const flat = (s: string) => s.replace(/\*\*(?![\s/])([^*]+)\*\*/g, '$1').replace(/`+/g, '').replace(/\|[\s:|]*-[-\s:|]*\|/g, '|');
/** The "In chats" lines of the command bar. `openAt` opens the chat and shows the row; `nameOf` names a chat nobody gave a title. */
export const hitCmds = (hits: Hit[], openAt: (id: string, seq: number) => void, nameOf: (id: string) => string = () => ''): Cmd[] =>
  hits.map((h) => ({ id: `h:${h.sessionId}:${h.seq}`, group: 'In chats', label: flat(h.snippet), hint: `${h.title || nameOf(h.sessionId)} · ${h.who === 'you' ? 'you' : 'AI'}`, run: () => openAt(h.sessionId, h.seq), chat: h.sessionId }));

/** The knot whose beads hold row `seq`; undefined for a row that sits on the rein by itself. */
export function knotOf(f: Feed, seq: number): Knot | undefined {
  const has = (k: Knot) => k.beads.some((b) => b.seq === seq);
  for (const p of f.pieces) {
    if (p.type === 'turn') { if (has(p.knot)) return p.knot; }
    else if (p.type === 'run') for (const i of p.items) if ('knot' in i && has(i.knot)) return i.knot;
  }
  return undefined;
}

/** One line of GET /api/files/list. `secret`: the server will not open it; `link`: a symbolic link. */
export interface Entry { name: string; type: 'dir' | 'file' | 'link'; secret?: true }
export interface Listing { entries: Entry[]; more?: number }

/** The folder `dir` of a chat's folder ('' is the folder itself), 500 entries at most. */
export const listFiles = (session: string, dir: string) => get<Listing>(`/api/files/list?session=${encodeURIComponent(session)}&dir=${encodeURIComponent(dir || '.')}`);

/** One file of a chat's folder. A refusal or a failure rejects with the server's words. */
export const readFile = (session: string, path: string) => get<FileReply>(`/api/files/read?session=${encodeURIComponent(session)}&path=${encodeURIComponent(path)}`);