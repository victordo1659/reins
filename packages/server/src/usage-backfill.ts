// W55 T4: the calls of old conversation files, read once into the usage table. A file is only ever added to, so a line's number names its call for
// good. A message's text is only hashed to find its row in a chat's log; it is never stored or logged.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { COST_MAX, COUNTER_MAX, ID_RULE, MAX_FILE } from './loop/store.js';
import type { LogRow, SessionRow } from './store.js';
import type { CallRow, Who } from './usage-types.js';

/** What the backfill needs of the store. */
export interface BackfillStore {
  listSessions(): SessionRow[];
  readLog(sessionId: string): LogRow[];
  /** False when the rows did not get in: the file is then read again next time. */
  addCalls(rows: CallRow[]): boolean;
  usageFile(conv: string): number | undefined;
  putUsageFile(conv: string, size: number): void;
}

export interface BackfillOptions {
  /** The Reins home. */
  dir: string;
  store: BackfillStore;
  redact: (text: string) => string;
  log: (message: string) => void;
}

interface Line {
  n: number; model: string; provider?: string; at?: number;
  input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: number;
  tools: string[]; text?: string;
}
/** A row of a chat's log that a line can be found by. */
interface Hit { chat: SessionRow; ts: number; step?: string }
interface Marks { tools: Map<string, Hit[]>; texts: Map<string, Hit[]>; learns: Hit[] }
interface Todo { conv: string; file: string; size: number; mtime: number }

const LEARN_GAP = 5000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCounter = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= COUNTER_MAX;
const add = (m: Map<string, Hit[]>, k: string, h: Hit) => { const list = m.get(k); if (list) list.push(h); else m.set(k, [h]); };
const gap = (mtime: number) => (a: Hit, b: Hit) => Math.abs(a.ts - mtime) - Math.abs(b.ts - mtime);
const whoOf = (step: string): Who => (step === 'review' ? 'review' : step.startsWith('helper-') ? 'helper' : 'step');
const ownWho = (s: SessionRow): Who => (s.title?.startsWith('Scheduled: ') ? 'scheduled' : 'chat');   // the test the app uses (Rail.tsx)

export function startBackfill({ dir, store, redact, log }: BackfillOptions) {
  let done = 0;
  let total = 0;
  let unread = 0;
  let stopped = false;

  const hash = (text: string) => createHash('sha1').update(redact(text)).digest('base64');

  const list = (): Todo[] => {
    const folder = path.join(dir, 'conversations');
    let names: string[];
    try {
      if (!fs.lstatSync(folder).isDirectory()) return [];   // a link is not followed
      names = fs.readdirSync(folder);
    } catch {
      return [];
    }
    const todo: Todo[] = [];
    for (const name of names) {
      const conv = name.slice(0, -'.jsonl'.length);
      if (!name.endsWith('.jsonl') || !ID_RULE.test(conv)) continue;
      const file = path.join(folder, name);
      try {
        const st = fs.lstatSync(file);
        // The size seen BEFORE the read is what is saved, so a file that grows while it is read is read again.
        if (st.isFile() && store.usageFile(conv) !== st.size) todo.push({ conv, file, size: st.size, mtime: Math.round(st.mtimeMs) });
      } catch {
        unread++;
      }
    }
    return todo.sort((a, b) => b.mtime - a.mtime);   // newest first: the last days are right soonest
  };

  /** One line's call, or none: not a usage line, damaged, or a copied reply (all zero with cost 0). */
  const parse = (bytes: Buffer, n: number): Line | undefined => {
    if (!bytes.includes('"usage"')) return undefined;
    let v: unknown;
    try {
      v = JSON.parse(new TextDecoder().decode(bytes));   // drops a byte order mark on the first line
    } catch {
      return undefined;   // torn or damaged
    }
    if (!isObj(v)) return undefined;
    const u = v.t === 'usage' ? v : v.t === 'msg' ? v.usage : undefined;
    if (!isObj(u) || typeof u.model !== 'string') return undefined;
    const { input, output, cacheRead, cacheWrite, cost, at } = u;
    if (!isCounter(input) || !isCounter(output) || !isCounter(cacheRead) || !isCounter(cacheWrite)) return undefined;
    if (cost !== undefined && !(typeof cost === 'number' && cost >= 0 && cost <= COST_MAX)) return undefined;
    const zero = !input && !output && !cacheRead && !cacheWrite;
    if (zero && cost === 0) return undefined;
    const blocks = v.t === 'msg' && Array.isArray(v.blocks) ? v.blocks.filter(isObj) : [];
    const text = blocks.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('');
    return {
      n, model: u.model,
      ...(typeof v.provider === 'string' ? { provider: v.provider } : {}),
      ...(typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? { at } : {}),   // a time in ms is past COUNTER_MAX
      // All zero with no cost is a call whose usage never came: unknown, not 0.
      ...(zero && cost === undefined ? {} : { input, output, cacheRead, cacheWrite }),
      ...(cost !== undefined ? { cost } : {}),
      tools: blocks.flatMap((b) => (b.type === 'tool_call' && typeof b.id === 'string' ? [b.id] : [])),
      ...(text !== '' ? { text: hash(text) } : {}),
    };
  };

  /** The calls of a file, or undefined when stopped. Lines are split on the byte 0x0a only: JSON leaves U+2028 and U+2029 raw. */
  const read = async (file: string): Promise<Line[] | undefined> => {
    const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      if ((await handle.stat()).size > MAX_FILE) throw new Error('too big');
      const lines: Line[] = [];
      let rest: Buffer[] = [];
      let n = 0;
      const take = (bytes: Buffer) => { const line = parse(bytes, ++n); if (line) lines.push(line); };
      for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
        let from = 0;
        for (let nl = chunk.indexOf(0x0a); nl >= 0; nl = chunk.indexOf(0x0a, from)) {
          take(Buffer.concat([...rest, chunk.subarray(from, nl)]));
          rest = [];
          from = nl + 1;
          if (n % 200 === 0) {
            await breathe();
            if (stopped) return undefined;
          }
        }
        rest.push(chunk.subarray(from));
      }
      take(Buffer.concat(rest));
      return lines;
    } finally {
      await handle.close();
    }
  };

  const marksOf = (chat: SessionRow): Marks => {
    const marks: Marks = { tools: new Map(), texts: new Map(), learns: [] };
    for (const row of store.readLog(chat.id)) {
      const d = row.data;
      if (!isObj(d)) continue;
      const hit: Hit = { chat, ts: row.ts, ...(typeof d.step === 'string' ? { step: d.step } : {}) };
      if (row.type === 'turn_ended' && d.by === 'learn') marks.learns.push(hit);
      else if (row.type !== 'engine') continue;
      else if (d.type === 'tool_call' && typeof d.id === 'string') add(marks.tools, d.id, hit);
      else if (d.type === 'text' && typeof d.text === 'string') add(marks.texts, hash(d.text), hit);
    }
    return marks;
  };

  /** What turns a file into its calls. The chats and their logs are read once per reader. */
  const reader = () => {
    const sessions = store.listSessions();
    const byConv = new Map(sessions.flatMap((s) => (s.engineSessionId ? [[s.engineSessionId, s] as const] : [])));
    const cache = new Map<string, Marks>();
    const marks = async (chat: SessionRow): Promise<Marks | undefined> => {
      let m = cache.get(chat.id);
      if (!m) {
        await breathe();
        if (stopped) return undefined;
        cache.set(chat.id, (m = marksOf(chat)));
      }
      return m;
    };

    return async ({ conv, file, mtime }: Todo): Promise<CallRow[] | undefined> => {
      const all = await read(file);
      if (!all || stopped) return undefined;
      // A file read before has its lines with no time in the table already (they were written before the calls carried one).
      const lines = store.usageFile(conv) === undefined ? all : all.filter((l) => l.at !== undefined);
      const own = byConv.get(conv);
      let chat = own;
      let who: Who = own ? ownWho(own) : 'other';
      let sure = true;   // whether a time found in the chat's log is sure
      const times = new Map<Line, number>();
      // The logs are read only when some line has no time of its own.
      const undated = lines.filter((l) => l.at === undefined);
      if (undated.length) {
        const all: Marks[] = [];
        for (const s of own ? [own] : sessions) {
          const m = await marks(s);
          if (!m) return undefined;
          all.push(m);
        }
        const hitsOf = (l: Line, kind: 'tools' | 'texts') => all.flatMap((m) => (kind === 'tools' ? l.tools.flatMap((id) => m.tools.get(id) ?? []) : (l.text && m.texts.get(l.text)) || []));
        let from = all;
        if (!own) {
          // Which chat made this file: its most telling tool id, else its most telling text; of several, the one nearest the file's time.
          for (const kind of ['tools', 'texts'] as const) {
            let best: Hit[] = [];
            for (const l of undated) {
              const hits = hitsOf(l, kind);
              if (hits.length && (!best.length || hits.length < best.length)) best = hits;
            }
            if (!best.length) continue;
            const hit = [...best].sort(gap(mtime))[0]!;
            chat = hit.chat;
            sure = kind === 'tools' && best.every((h) => h.chat === hit.chat);
            who = hit.step === undefined ? ownWho(hit.chat) : whoOf(hit.step);
            from = [cache.get(hit.chat.id)!];
            break;
          }
          if (!chat) {
            const learn = all.flatMap((m) => m.learns).filter((h) => Math.abs(h.ts - mtime) <= LEARN_GAP).sort(gap(mtime))[0];
            if (learn) { chat = learn.chat; who = 'learn'; }
            from = [];
          }
          all.splice(0, all.length, ...from);
        }
        // Each row of the log times one line. The chat's own file takes them in order; another file takes the one nearest its own time.
        const used = new Set<Hit>();
        for (const l of undated) {
          let free = hitsOf(l, 'tools').filter((h) => !used.has(h));
          if (!free.length) free = hitsOf(l, 'texts').filter((h) => !used.has(h));
          const hit = own ? free[0] : free.sort(gap(mtime))[0];
          if (hit) { used.add(hit); times.set(l, hit.ts); }
        }
      }
      const dated = lines.flatMap((l) => { const at = l.at ?? times.get(l); return at === undefined ? [] : [{ n: l.n, at }]; });
      const provider = all.find((l) => l.provider)?.provider ?? chat?.engine ?? 'unknown';
      return lines.map((l): CallRow => {
        const { n, at: ownAt, tools: _tools, text: _text, ...figures } = l;
        const found = ownAt ?? times.get(l);
        const near = found ?? dated.reduce<{ n: number; at: number } | undefined>((a, b) => (!a || Math.abs(b.n - n) < Math.abs(a.n - n) ? b : a), undefined)?.at;
        return {
          provider, ...figures,
          id: ownAt !== undefined ? `${conv}:${ownAt}` : `${conv}:L${n}`,
          at: near ?? mtime,
          sure: ownAt !== undefined || (found !== undefined && sure),
          who,
          ...(chat ? { chat: chat.id } : {}),
        };
      });
    };
  };

  const counted = new Set<string>();   // files `count` was asked for
  const unreadable = (conv: string, e: unknown) => log(`Usage: could not read the conversation file ${conv} (${(e as { code?: string }).code ?? 'error'}).`);   // the code only: an error's words can quote the file

  const run = async (): Promise<void> => {
    const todo = list();
    total = todo.length;
    if (!total) return;
    const rowsOf = reader();
    for (const t of todo) {
      await breathe();
      if (stopped) return;
      try {
        const rows = await rowsOf(t);
        if (!rows || stopped) return;
        if (rows.length && !store.addCalls(rows)) unread++;
        else store.putUsageFile(t.conv, t.size);
      } catch (e) {
        // Gone because its chat was deleted, which counted it first: nothing is missing.
        if (!counted.has(t.conv)) { unread++; unreadable(t.conv, e); }
      }
      done++;
    }
  };

  const finished = run().catch((e: unknown) => {
    // The page asks again while files are left, so the count has to end.
    unread += total - done;
    done = total;
    log(`Usage: could not count older chats (${(e as { code?: string }).code ?? 'error'}).`);
  });
  /** Reads one file into the table now, when it holds more than was read: its chat is about to be deleted, and the usage stays. */
  const count = async (conv: string): Promise<void> => {
    const file = path.join(dir, 'conversations', `${conv}.jsonl`);
    counted.add(conv);
    try {
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!st?.isFile() || store.usageFile(conv) === st.size) return;
      const rows = await reader()({ conv, file, size: st.size, mtime: Math.round(st.mtimeMs) });
      if (rows && (!rows.length || store.addCalls(rows))) store.putUsageFile(conv, st.size);
    } catch (e) {
      unreadable(conv, e);
    }
  };

  return {
    count,
    progress: () => ({ done, total, unread }),
    stop: () => { stopped = true; },
    done: finished,
  };
}
