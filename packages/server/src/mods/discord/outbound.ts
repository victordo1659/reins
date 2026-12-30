// What the chats say back in their threads (W39 D7 to D10, D13): the mirror, the live message, cards, the model line, files,
// the typing indicator, the history of a newly bound thread and what was missed while the bridge was off.
// Every input is redacted before it is cut, and every body again as it goes out.
import { mediaPaths } from '../../chat-media.js';
import type { LogRow } from '../../store.js';
import type { ChannelHost } from '../types.js';
import type { Links } from './links.js';
import { answered, appLine, card, clip, clipBlock, failedLine, goalLine, labelOf, Live, modelLine, steerLine, wakeLine } from './render.js';
import { isFail, MAX_UPLOAD, type Result, type Sender } from './rest.js';

const EDIT_MS = 1500;
const STATUS_EMOJI = { reading: '👀', thinking: '🧠', tool: '🔧', waiting: '✋', succeeded: '✅', failed: '❌' } as const;
type ReactionState = keyof typeof STATUS_EMOJI;
type Reaction = {
  chat: string; channel: string; message: string; afterSeq: number; batched: boolean;
  state: ReactionState; last: number; attempted?: ReactionState; shown?: ReactionState;
  busy?: boolean; cancel?: () => void;
};
const ROLL_PARTS = 3;
const TYPING_MS = 8000;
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
  modelSent?: string;
  lastPost?: Promise<Result>;
  /** Files still being read. A card waits for them: what it asks about stands above it. */
  files?: Promise<unknown>;
  typing?: () => void;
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
  const reactions = new Map<string, Reaction>();
  const ours = new Set<string>(); // `<chat>:<seq>` of what Discord itself did
  const queue: LogRow[] = [];
  const newest = new Map<string, string>(); // thread -> the newest message in it that was posted here or taken from there
  const saw = (id: string, message: string) => { if (/^\d+$/.test(message) && BigInt(message) > BigInt(newest.get(id) ?? 0)) newest.set(id, message); };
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

  function send(t: Thread, body: Parameters<Sender['post']>[1]): Promise<Result> {
    t.lastPost = sender.post(t.id, body);
    void t.lastPost.then((r) => { if (!isFail(r)) saw(t.id, r.id); });
    return t.lastPost;
  }

  // ---- the live message ----
  const newStream = (): Stream => ({ live: new Live(), sent: [], last: -Infinity });
  /** Posts the parts not yet posted. A post is not an edit, so it never waits. */
  function flush(t: Thread, s: Stream = t.stream): boolean {
    const parts = s.live.take();
    const from = s.sent.length;
    for (const text of parts.slice(from)) s.sent.push({ text, msg: send(t, { content: host.redact(text) }) });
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
        if (isFail(e) && e.code === 10008) part.msg = send(t, { content: host.redact(part.text) });
      });
    });
    if (did) s.last = now();
  }
  const touch = (t: Thread) => {
    const s = t.stream;
    s.cancel ??= later(s.last + EDIT_MS - now(), () => tick(t, s));
  };
  const endStream = (t: Thread) => { flush(t); t.stream = newStream(); }; // its timer still makes the last edit

  /** The live message to add to. A long turn goes on in a new one: `Live` cuts at 10 parts, and the reply comes after hours of tool lines. */
  const live = (t: Thread): Live => {
    if (t.stream.live.take().length > ROLL_PARTS) endStream(t);
    return t.stream.live;
  };

  /** A message of its own, after everything the live message has so far; what comes next goes below it, not into the message above. */
  const post = (t: Thread, text: string): Promise<Result> => { endStream(t); return send(t, { content: fit(text) }); };

  /** `p` settles once its file is in the send queue, which keeps the order from there. It never rejects. */
  function hold(t: Thread, p: Promise<unknown>): void {
    const all: Promise<unknown> = Promise.all([t.files, p]).then(() => { if (t.files === all) t.files = undefined; });
    t.files = all;
  }
  function files(t: Thread, media: unknown): void { hold(t, putFiles(t, media)); }
  function putFiles(t: Thread, media: unknown): Promise<unknown> {
    const puts: Array<Promise<unknown>> = [];
    for (const m of Array.isArray(media) ? media : []) {
      const name = R(m?.name) || 'file';
      const size = Number(m?.size) || 0;
      if (size > MAX_UPLOAD) { void post(t, tooBig(name, size)); continue; }
      const failed = () => { if (!stopped) void post(t, `The file ${name} could not be sent.`); };
      // ponytail: the file is read first, so a line logged right after it can get there before it (a card waits, see `ask`)
      puts.push(host.readMedia(str(m?.sha)).then((bytes) => {
        if (stopped) return;
        void sender.upload(t.id, name, bytes, fit(name)).then((r) => {
          if (isFail(r) && r.status === 413) void post(t, tooBig(name, size || bytes.length));
        }).catch(failed);
      }).catch(failed));
    }
    return Promise.all(puts);
  }

  /** Words of the AI, then the pictures, videos and sounds it shows in them by path. */
  function reply(t: Thread, text: string): void {
    live(t).text(R(text));
    const paths = [...new Set(mediaPaths(text))];
    if (!paths.length) return touch(t);
    endStream(t);
    for (const p of paths) hold(t, host.fileMedia(t.chat, p).then((m) => {
      if (stopped) return;
      if ('error' in m) void post(t, `The file ${R(p)} could not be sent. ${m.error}`);
      else return putFiles(t, [m]);
    }).catch(() => { if (!stopped) void post(t, `The file ${R(p)} could not be sent.`); }));
  }

  // ---- cards ----
  function ask(t: Thread, id: string): void {
    if (t.cards.has(id)) return;
    const question = host.questions(t.chat).find((q) => q.id === id);
    if (!question) return; // already answered (auto-approve answers in the same call)
    const made = card(question, t.chat);
    const content = clipBlock(host.redact(typeof made === 'string' ? made : made.content), 1900);
    endStream(t);
    const put = () => send(t, { content, ...(typeof made === 'string' ? {} : { components: made.components }) });
    const msg = t.files ? t.files.then(put) : put();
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
    const content = fit(`${clipBlock(c.content, 1590)}\n${answered(how, label)}`);
    void c.msg.then((r) => { if (!isFail(r) && !stopped) void sender.edit(t.id, r.id, { content, components: [] }); });
  }

  /** Once per thread, at the chat's start: later switches have the server's own "Model set to" and "Reasoning set to" notes. */
  function announceModel(t: Thread): Promise<Result> | undefined {
    if (t.modelSent !== undefined || !bindingFor(t) || o.blocked?.(t.id)) return;
    const chat = host.chat(t.chat);
    if (!chat?.model) return;
    const line = fit(modelLine(chat));
    if (line === t.modelSent) return;
    t.modelSent = line;
    return post(t, line).then((result) => {
      if (isFail(result) && t.modelSent === line) t.modelSent = undefined;
      return result;
    });
  }

  // ---- status on the originating Discord message ----
  function react(id: string, r: Reaction, state: ReactionState): void {
    r.state = state;
    const permit = () => {
      const b = links.bindingOf(id);
      if (stopped || reactions.get(id) !== r || !b || b.chat !== r.chat || b.gone || o.blocked?.(id)
        || host.setting('discord.statusReactions') === false) return 'Status reaction skipped.';
      return undefined;
    };
    if (r.busy || r.cancel || state === r.attempted) return;
    const change = async () => {
      r.cancel = undefined;
      const next = r.state;
      if (next === r.attempted) return;
      r.busy = true;
      try {
        if (permit()) return;
        r.attempted = next;
        if (r.shown === next) return;
        if (r.shown) {
          const removed = await sender.unreact(r.channel, r.message, STATUS_EMOJI[r.shown], permit);
          if (isFail(removed)) return;
          r.shown = undefined;
        }
        const added = await sender.react(r.channel, r.message, STATUS_EMOJI[next], permit);
        if (!isFail(added)) r.shown = next;
      } finally {
        if (r.attempted === next) r.last = now();
        r.busy = false;
        if (reactions.get(id) === r) {
          if (next !== r.state) react(id, r, r.state);
          else if (next === 'succeeded' || next === 'failed') reactions.delete(id);
        }
      }
    };
    const delay = r.last + EDIT_MS - now();
    if (delay <= 0) void change();
    else r.cancel = later(delay, () => void change());
  }

  function reactionRow(id: string, row: LogRow, engineText: boolean): void {
    const r = reactions.get(id);
    if (!r || r.chat !== row.sessionId || row.seq <= r.afterSeq || r.state === 'succeeded' || r.state === 'failed') return;
    const d = data(row);
    if (row.type === 'turn_failed' || row.type === 'run_stopped' || (row.type === 'card_queued' && d.kind === 'stop')
      || (row.type === 'answer' && d.answer === 'stop')) return react(id, r, 'failed');
    if (row.type === 'turn_ended') return d.by !== undefined ? undefined : react(id, r, d.stopped === true ? 'failed' : 'succeeded');
    if (row.type === 'status' && (d.status === 'idle' || d.status === 'closed')) return react(id, r, 'failed');
    if (r.batched) return;
    if ((row.type === 'status' && d.status === 'waiting')
      || (row.type === 'question' && host.questions(r.chat).some((q) => q.id === d.id))) return react(id, r, 'waiting');
    if (row.type === 'engine' && d.type === 'tool_call') return react(id, r, 'tool');
    if ((row.type === 'engine' && d.type === 'thinking')
      || (row.type === 'status' && d.status === 'running' && (r.state === 'waiting' || !engineText))) return react(id, r, 'thinking');
  }

  // ---- typing ----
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
  // ---- one row (D7) ----
  /** What a row says about the turn, whether or not it is shown. */
  function note(t: Thread, row: LogRow): void {
    const d = data(row);
    if (row.type === 'card_queued') t.cardQueued = true;
    else if (row.type === 'message' && d.fromCards) t.cardQueued = false;
    else if (row.type === 'status' && (d.status === 'idle' || d.status === 'closed')) t.cardQueued = false;
    else if ((row.type === 'turn_ended' && d.by === undefined) || row.type === 'turn_failed') t.engineText = false;
    else if (row.type === 'engine' && d.type === 'text' && !d.step) t.engineText = true;
    else if (row.type === 'note') t.lastNote = str(d.text);
  }

  const showsThinking = (d: Record<string, unknown>) => d.type === 'thinking' && str(d.text).trim() !== '' && host.setting('discord.showReasoning') === true;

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
        if (mine(row)) endStream(t); // the answer goes below what the person wrote in Discord
        else void post(t, steerLine(R(d.card)));
        return;
      case 'engine':
        if (d.type === 'text') return reply(t, str(d.text));
        if (showsThinking(d)) live(t).thinking(R(d.text));
        else if (d.type === 'tool_call') live(t).tool(str(d.tool));
        else if (d.type === 'tool_result' && d.show) return files(t, d.media);
        else return;
        return touch(t);
      case 'say':
        live(t).say(R(d.text));
        return touch(t);
      case 'note':
        if (OWN_NOTE.test(str(d.text))) return;
        live(t).note(R(d.text));
        return touch(t);
      case 'turn_ended':
        // a compaction's words are a note already
        if (!d.text || spoke || d.text === t.lastNote) return;
        return reply(t, str(d.text));
      case 'turn_failed':
        void post(t, failedLine(R(d.error)));
        return;
      case 'btw_answer':
        void post(t, clip(d.error === undefined ? `Side answer: ${R(d.text)}` : `The side question was not answered: ${R(d.error)}`, 1900));
        return;
      case 'goal':
        void post(t, goalLine(R(d.text)));
        return;
      case 'question':
        return ask(t, str(d.id));
      case 'answer':
      case 'question_closed':
        return settle(t, row);
      case 'status':
        typing(t, d.status === 'running');
        if (d.status === 'idle' || d.status === 'closed') endStream(t);
        return;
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
    for (const content of out) void send(t, { content: fit(content) });
  }

  const shows = (row: LogRow) => {
    const d = data(row);
    switch (row.type) {
      case 'message': return d.role === 'user';
      case 'engine': return d.type === 'text' || showsThinking(d) || d.type === 'tool_call' || (d.type === 'tool_result' && !!d.show && !!d.media);
      case 'note': return !OWN_NOTE.test(str(d.text));
      case 'card_queued': case 'say': case 'goal': case 'turn_failed': return true;
      default: return false;
    }
  };
  function replay(t: Thread, rows: LogRow[]): void {
    const shown = rows.filter(shows);
    const from = shown.length > MAX_CATCH_UP ? shown[shown.length - MAX_CATCH_UP]!.seq : 0;
    if (from) void post(t, EARLIER);
    for (const row of rows) {
      if (row.seq >= from) handle(t, row);
      else note(t, row);
    }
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
      id, chat: b.chat, stream: newStream(), cardQueued: false, engineText: false, lastNote: '', behind: false,
      cards: old && old.chat === b.chat ? old.cards : new Map(),
      modelSent: old?.chat === b.chat ? old.modelSent : undefined,
    };
    threads.set(id, t);
    const fresh = b.seq === undefined;
    const rows = host.rows(t.chat, b.seq ?? 0);
    const last = rows.at(-1)?.seq ?? b.seq ?? 0;
    if (fresh) history(t, rows);
    else replay(t, rows);
    links.setSeq(id, last);
    o.save();
    // once, when the thread is first bound: a restart (seq saved) does not post it again
    if (fresh) void announceModel(t);
    openCards(t);
    typing(t, host.chat(t.chat)?.status === 'running');
    return t.lastPost;
  }

  function drain(): void {
    if (stopped) return;
    let moved = false;
    for (const row of queue.splice(0)) {
      try {
        const id = links.threadOf(row.sessionId);
        const t = id === undefined ? undefined : threads.get(id);
        if (id !== undefined) reactionRow(id, row, t?.engineText ?? false);
        const b = t && bindingFor(t);
        if (!t || !b || t.behind || row.seq <= (b.seq ?? 0)) continue;
        if (o.blocked?.(t.id)) { t.behind = true; typing(t, false); continue; }
        if (row.type === 'settings' && (data(row).model !== undefined || data(row).effort !== undefined)) {
          void announceModel(t);
        }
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
    received(id: string, chat: string, channel: string, message: string): () => void {
      if (channel === id) saw(id, message);
      const old = reactions.get(id);
      old?.cancel?.();
      const status = host.chat(chat)?.status;
      const afterSeq = queue.filter((row) => row.sessionId === chat).at(-1)?.seq ?? 0;
      const r: Reaction = { chat, channel, message, afterSeq, batched: status === 'running' || status === 'waiting', state: 'reading', last: -Infinity };
      reactions.set(id, r);
      react(id, r, 'reading');
      return () => { if (reactions.get(id) === r) react(id, r, 'failed'); };
    },
    /** The newest message of the thread that the bridge knows. */
    newestIn: (id: string): string | undefined => newest.get(id),
    fromDiscord(chat: string, seqs: number[]): void {
      for (const seq of seqs) ours.add(`${chat}:${seq}`);
      for (const k of ours) { if (ours.size <= 1000) break; ours.delete(k); }
    },
    /** A thread was bound, or its channel passed its check: history or missed rows, the model line, the open cards. */
    bound(id: string): void {
      const b = links.bindingOf(id);
      if (stopped || !b) return;
      const t = threads.get(id);
      if (t && t.chat === b.chat && !t.behind && b.seq !== undefined) {
        void announceModel(t);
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
