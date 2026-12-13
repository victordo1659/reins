// What the chats say back in their threads (W39 D7 to D10, D13): the mirror, the live message, cards, the status line, files,
// the typing indicator, the thread's name, the history of a newly bound thread and what was missed while the bridge was off.
// Every input is redacted before it is cut, and every body again as it goes out.
import type { LogRow } from '../../store.js';
import type { ChannelHost } from '../types.js';
import type { Links } from './links.js';
import { answered, appLine, card, clip, failedLine, goalLine, labelOf, Live, statusLine, steerLine, wakeLine } from './render.js';
import { isFail, type Result, type Sender } from './rest.js';

const EDIT_MS = 1500;
const STATUS_MS = 10_000;
const RENAME_MS = 10_000;
const RENAME_RETRY_MS = 60_000;
const TYPING_MS = 8000;
const MAX_UPLOAD = 20 * 1024 * 1024; // Discord's per-file limit (w39-discord-facts.md)
const MAX_CATCH_UP = 30;
const MAX_HISTORY_PAIRS = 10;
const MAX_HISTORY_MESSAGES = 10;
const EARLIER = 'Earlier activity is in the Reins app.';
/** The bridge's own notes (rest.ts, bridge.ts). Mirrored, a failing post would note itself for ever. */
const OWN_NOTE = /^(A reply could not be sent to Discord|Some replies were not sent to Discord|Discord refused posts to this chat's thread)/;

type Part = { text: string; msg: Promise<Result> };
type Stream = { live: Live; sent: Part[]; last: number; cancel?: () => void };
type Card = { kind: string; content: string; msg: Promise<Result> };
type Thread = {
  id: string; chat: string; stream: Stream;
  /** A `card_queued` not yet merged into a turn, and whether this turn logged its own text. */
  cardQueued: boolean; engineText: boolean; lastNote: string;
  cards: Map<string, Card>;
  /** Rows were not mirrored (posts are shut here): the next `bound` reads them from the log. */
  behind: boolean;
  replaying: boolean;
  statusAt: number; statusSent: string; statusTimer?: () => void; writing: boolean; again: boolean;
  typing?: () => void;
  name: string; renameAt: number; renameTimer?: () => void;
};

export interface OutboundOpts {
  host: ChannelHost;
  sender: Sender;
  links: Links;
  /** Writes links.json. */
  save(): void;
  /** Posts to this thread are refused just now. */
  blocked?(thread: string): boolean;
  now?: () => number;
  /** Run `fn` after `ms`; returns the canceller. */
  after?: (ms: number, fn: () => void) => () => void;
}

const data = (row: LogRow) => (row.data ?? {}) as Record<string, any>;
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const tooBig = (name: string, size: number) => `The file ${name} (${(size / 1024 / 1024).toFixed(1)} MB) is too big for Discord. It is in the Reins app.`;

export function makeOutbound(o: OutboundOpts) {
  const { host, sender, links } = o;
  const now = o.now ?? (() => host.now());
  const timers = new Set<() => void>();
  const after = o.after ?? ((ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
  const threads = new Map<string, Thread>();
  const ours = new Set<string>(); // `<chat>:<seq>` of what Discord itself did
  const queue: LogRow[] = [];
  let catching: Promise<unknown> = Promise.resolve();
  let stopped = false;

  const R = (x: unknown) => host.redact(str(x));
  const fit = (s: string) => clip(host.redact(s), 1900);
  const later = (ms: number, fn: () => void): (() => void) => {
    let cancel = () => {};
    const off = () => { timers.delete(off); cancel(); };
    timers.add(off);
    cancel = after(Math.max(0, ms), () => { timers.delete(off); if (!stopped) fn(); });
    return off;
  };
  const mine = (row: LogRow) => ours.has(`${row.sessionId}:${row.seq}`);
  const bindingFor = (t: Thread) => { const b = links.bindingOf(t.id); return b && b.chat === t.chat && !b.gone ? b : undefined; };

  // ---- the live message ----
  const newStream = (): Stream => ({ live: new Live(), sent: [], last: -Infinity });
  /** Posts the parts not yet posted. A post is not an edit, so it never waits. */
  function flush(t: Thread, s: Stream = t.stream): boolean {
    const parts = s.live.take();
    const from = s.sent.length;
    for (const text of parts.slice(from)) s.sent.push({ text, msg: sender.post(t.id, { content: host.redact(text) }) });
    return parts.length > from;
  }
  function tick(t: Thread, s: Stream): void {
    s.cancel = undefined;
    let did = flush(t, s);
    s.live.take().forEach((text, i) => {
      const part = s.sent[i]!;
      if (part.text === text) return;
      did = true;
      part.text = text;
      void part.msg.then(async (r) => {
        if (isFail(r) || stopped) return;
        const e = await sender.edit(t.id, r.id, { content: host.redact(part.text) });
        // deleted in Discord: the rest goes in a new message
        if (isFail(e) && e.code === 10008) part.msg = sender.post(t.id, { content: host.redact(part.text) });
      });
    });
    if (did) s.last = now();
  }
  const touch = (t: Thread) => {
    const s = t.stream;
    s.cancel ??= later(s.last + EDIT_MS - now(), () => tick(t, s));
  };
  const endStream = (t: Thread) => { flush(t); t.stream = newStream(); }; // its timer still makes the last edit

  /** A message of its own, after everything the live message has so far. */
  const post = (t: Thread, text: string): Promise<Result> => { flush(t); return sender.post(t.id, { content: fit(text) }); };

  function files(t: Thread, media: unknown): void {
    for (const m of Array.isArray(media) ? media : []) {
      const name = R(m?.name) || 'file';
      const size = Number(m?.size) || 0;
      if (size > MAX_UPLOAD) { void post(t, tooBig(name, size)); continue; }
      // ponytail: the file is read first, so a line logged right after it can get there before it
      void host.readMedia(str(m?.sha)).then(async (bytes) => {
        if (stopped) return;
        const r = await sender.upload(t.id, name, bytes, fit(name));
        if (isFail(r) && r.status === 413) void post(t, tooBig(name, size || bytes.length));
      }).catch(() => undefined);
    }
  }

  // ---- cards ----
  function ask(t: Thread, id: string): void {
    if (t.cards.has(id)) return;
    const question = host.questions(t.chat).find((q) => q.id === id);
    if (!question) return; // already answered (auto-approve answers in the same call)
    const made = card(question, t.chat);
    const content = fit(typeof made === 'string' ? made : made.content);
    flush(t);
    const msg = sender.post(t.id, { content, ...(typeof made === 'string' ? {} : { components: made.components }) });
    t.cards.set(id, { kind: str(question.kind), content, msg });
  }
  function settle(t: Thread, row: LogRow): void {
    const d = data(row);
    const id = str(d.questionId);
    const c = t.cards.get(id);
    if (!c) return;
    t.cards.delete(id);
    const how = row.type === 'question_closed' ? 'closed' : mine(row) ? 'discord' : d.by === 'auto' || d.by === 'fence' ? 'auto' : 'app';
    const label = how === 'closed' ? R(d.why) : labelOf(c.kind, R(d.answer));
    const content = fit(`${clip(c.content, 1590)}\n${answered(how, label)}`);
    void c.msg.then((r) => { if (!isFail(r) && !stopped) void sender.edit(t.id, r.id, { content, components: [] }); });
  }

  // ---- the status line ----
  function status(t: Thread): void {
    if (t.replaying || t.statusTimer) return;
    const wait = t.statusAt + STATUS_MS - now();
    if (wait <= 0) void paint(t);
    else t.statusTimer = later(wait, () => { t.statusTimer = undefined; void paint(t); });
  }
  /** A status line that cannot be made costs only itself. */
  const paint = (t: Thread) => write(t).catch(() => { t.writing = false; });
  async function write(t: Thread): Promise<void> {
    if (t.writing) { t.again = true; return; }
    const b = bindingFor(t);
    const chat = b && host.chat(t.chat);
    if (!b || !chat || o.blocked?.(t.id)) return;
    const line = fit(statusLine({ ...chat, title: R(chat.title), goal: R(chat.goal) }, host.autoApprove()));
    if (line === t.statusSent) return;
    t.statusSent = line;
    t.statusAt = now();
    t.writing = true;
    let r: Result | undefined = b.status ? await sender.edit(t.id, b.status, { content: line }) : undefined;
    if (!r || (isFail(r) && r.code === 10008)) {
      r = await sender.post(t.id, { content: line });
      if (!isFail(r) && bindingFor(t)) { links.setStatusMessage(t.id, r.id); o.save(); }
    }
    if (isFail(r) && r.code !== 50083) t.statusSent = ''; // an archived thread is skipped with no retry
    t.writing = false;
    if (t.again) { t.again = false; status(t); }
  }

  // ---- typing and the thread's name ----
  function typing(t: Thread, on: boolean): void {
    if (!on) { t.typing?.(); t.typing = undefined; return; }
    if (t.typing) return;
    const beat = () => {
      t.typing = undefined;
      if (!bindingFor(t) || o.blocked?.(t.id) || host.chat(t.chat)?.status !== 'running') return;
      void sender.typing(t.id); // a failure is nothing
      t.typing = later(TYPING_MS, beat);
    };
    beat();
  }
  function renameSoon(t: Thread, wait: number): void {
    t.renameTimer ??= later(wait, () => {
      t.renameTimer = undefined;
      if (!bindingFor(t)) return;
      t.renameAt = now();
      void sender.rename(t.id, t.name).then((r) => { if (isFail(r) && r.status === 429 && !stopped) renameSoon(t, RENAME_RETRY_MS); });
    });
  }
  function rename(t: Thread, title: unknown): void {
    const name = clip(R(title).trim(), 100);
    if (!name) return;
    t.name = name; // the last one wins
    renameSoon(t, t.renameAt + RENAME_MS - now());
  }

  // ---- one row (D7) ----
  /** What a row says about the turn, whether or not it is shown. */
  function note(t: Thread, row: LogRow): void {
    const d = data(row);
    if (row.type === 'card_queued') t.cardQueued = true;
    else if (row.type === 'message' && d.fromCards) t.cardQueued = false;
    else if (row.type === 'status' && (d.status === 'idle' || d.status === 'closed')) t.cardQueued = false;
    else if (row.type === 'turn_ended' || row.type === 'turn_failed') t.engineText = false;
    else if (row.type === 'engine' && d.type === 'text' && !d.step) t.engineText = true;
    else if (row.type === 'note') t.lastNote = str(d.text);
  }

  function handle(t: Thread, row: LogRow): void {
    const d = data(row);
    const queued = t.cardQueued;
    const spoke = t.engineText;
    note(t, row);
    switch (row.type) {
      case 'message':
        if (d.role !== 'user') return;
        endStream(t);
        t.engineText = false;
        if (d.by) { if (d.by === 'reins') void post(t, wakeLine(R(d.text))); return; }
        if (mine(row) || (d.fromCards && queued)) return;
        if (d.text) void post(t, appLine(R(d.text)));
        return files(t, d.media);
      case 'card_queued':
        if (!mine(row)) void post(t, steerLine(R(d.card)));
        return;
      case 'engine':
        if (d.type === 'text') t.stream.live.text(R(d.text));
        else if (d.type === 'tool_call') t.stream.live.tool(R(d.plain) || R(d.tool));
        else if (d.type === 'tool_result' && d.show) return files(t, d.media);
        else return;
        return touch(t);
      case 'say':
        t.stream.live.say(R(d.text));
        return touch(t);
      case 'note':
        if (OWN_NOTE.test(str(d.text))) return;
        t.stream.live.note(R(d.text));
        return touch(t);
      case 'turn_ended':
        // a compaction's words are a note already
        if (!d.text || spoke || d.text === t.lastNote) return;
        t.stream.live.text(R(d.text));
        return touch(t);
      case 'turn_failed':
        void post(t, failedLine(R(d.error)));
        return;
      case 'goal':
        void post(t, goalLine(R(d.text)));
        return status(t);
      case 'settings':
        if (d.title !== undefined) rename(t, d.title);
        return status(t);
      case 'question':
        return ask(t, str(d.id));
      case 'answer':
      case 'question_closed':
        return settle(t, row);
      case 'status':
        typing(t, d.status === 'running');
        if (d.status === 'idle' || d.status === 'closed') endStream(t);
        return status(t);
    }
  }

  // ---- history, and what was missed ----
  /** The last user and agent message pairs of a chat that is new to its thread. No thinking, no tools. */
  function history(t: Thread, rows: LogRow[]): void {
    const pairs: Array<{ head: string; text: string; said: string[]; ended: string }> = [];
    for (const row of rows) {
      const d = data(row);
      if (row.type === 'message' && d.role === 'user') {
        const text = R(d.text);
        pairs.push({ head: d.by ? wakeLine(text) : appLine(text), text, said: [], ended: '' });
        continue;
      }
      const p = pairs.at(-1);
      if (!p) continue;
      if ((row.type === 'engine' && d.type === 'text') || row.type === 'say') p.said.push(R(d.text));
      else if (row.type === 'turn_ended' && d.text) p.ended = R(d.text);
    }
    const out: string[] = [];
    for (const p of pairs.slice(-MAX_HISTORY_PAIRS).reverse()) {
      const reply = new Live();
      for (const s of p.said.length ? p.said : [p.ended]) reply.text(s);
      const messages = [...(p.text ? [p.head] : []), ...reply.take()];
      // oldest pairs are left out first, so the send queue never drops the newest
      if (out.length && out.length + messages.length > MAX_HISTORY_MESSAGES) break;
      out.unshift(...messages.slice(0, MAX_HISTORY_MESSAGES));
    }
    for (const content of out) void sender.post(t.id, { content: fit(content) });
  }

  const shows = (row: LogRow) => {
    const d = data(row);
    switch (row.type) {
      case 'message': return d.role === 'user';
      case 'engine': return d.type === 'text' || d.type === 'tool_call' || (d.type === 'tool_result' && !!d.show && !!d.media);
      case 'note': return !OWN_NOTE.test(str(d.text));
      case 'card_queued': case 'say': case 'goal': case 'turn_failed': return true;
      default: return false;
    }
  };
  function replay(t: Thread, rows: LogRow[]): void {
    const shown = rows.filter(shows);
    const from = shown.length > MAX_CATCH_UP ? shown[shown.length - MAX_CATCH_UP]!.seq : 0;
    if (from) void post(t, EARLIER);
    t.replaying = true; // one status line, after the rows
    for (const row of rows) {
      if (row.seq >= from) handle(t, row);
      else { note(t, row); if (row.type === 'settings' && data(row).title !== undefined) rename(t, data(row).title); }
    }
    t.replaying = false;
    flush(t);
  }

  const openCards = (t: Thread) => { for (const q of host.questions(t.chat)) ask(t, str(q.id)); };

  /** Reads the log up to now, so the rows that follow are mirrored as they come. Returns when its posts have left the queue. */
  function sync(id: string): Promise<unknown> | void {
    const b = links.bindingOf(id);
    if (stopped || !b || b.gone || o.blocked?.(id)) return;
    const old = threads.get(id);
    if (old && old.chat === b.chat && !old.behind && b.seq !== undefined) return;
    const t: Thread = {
      id, chat: b.chat, stream: newStream(), cardQueued: false, engineText: false, lastNote: '', behind: false, replaying: false,
      cards: old && old.chat === b.chat ? old.cards : new Map(),
      statusAt: -Infinity, statusSent: '', writing: false, again: false, name: '', renameAt: -Infinity,
    };
    threads.set(id, t);
    const fresh = b.seq === undefined;
    const rows = host.rows(t.chat, b.seq ?? 0);
    const last = rows.at(-1)?.seq ?? b.seq ?? 0;
    if (fresh) history(t, rows);
    else replay(t, rows);
    links.setSeq(id, last);
    o.save();
    const done = paint(t); // queued after the rows above, so it settles when they are out
    openCards(t);
    typing(t, host.chat(t.chat)?.status === 'running');
    return done;
  }

  function drain(): void {
    if (stopped) return;
    let moved = false;
    for (const row of queue.splice(0)) {
      try {
        if (row.type === 'settings' && data(row).autoApprove !== undefined) for (const t of threads.values()) status(t); // one switch for every chat
        const id = links.threadOf(row.sessionId);
        const t = id === undefined ? undefined : threads.get(id);
        const b = t && bindingFor(t);
        if (!t || !b || t.behind || row.seq <= (b.seq ?? 0)) continue;
        if (o.blocked?.(t.id)) { t.behind = true; typing(t, false); continue; }
        handle(t, row);
        links.setSeq(t.id, row.seq); // ponytail: mirrored means handed to the send queue; a crash before it is sent loses it
        moved = true;
      } catch { /* one row never costs the others */ }
    }
    if (moved) o.save();
  }

  return {
    /** Every row of every chat. Handled a turn of the event loop later, so `fromDiscord` is known first. */
    onRow(row: LogRow): void {
      if (stopped) return;
      if (queue.push(row) === 1) setImmediate(drain);
    },
    fromDiscord(chat: string, seqs: number[]): void {
      for (const seq of seqs) ours.add(`${chat}:${seq}`);
      for (const k of ours) { if (ours.size <= 1000) break; ours.delete(k); }
    },
    /** A thread was bound, or its channel passed its check: history or missed rows, the status line, the open cards. */
    bound(id: string): void {
      const b = links.bindingOf(id);
      if (stopped || !b) return;
      const t = threads.get(id);
      if (t && t.chat === b.chat && !t.behind && b.seq !== undefined) {
        status(t);
        openCards(t);
        typing(t, host.chat(t.chat)?.status === 'running');
      } else if (b.seq === undefined) void sync(id); // at once: what Discord is about to do in it is not history
      else catching = catching.then(() => sync(id)).catch(() => undefined); // one thread at a time, so the send queue holds them
    },
    stop(): void {
      stopped = true;
      for (const off of [...timers]) off();
    },
  };
}
