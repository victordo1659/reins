// The Discord bridge's two files (W39 D2, D11): links.json says which channel is which folder and which thread is which chat;
// state.json holds the message ids already taken and the sha of the registered commands. Files only: no network, no host.
// `folder` is <home>/<mod id>. Every throw carries the words for the status line.
import fs from 'node:fs';
import path from 'node:path';

/** `last`: up to this message, what mentioned the bot while it was off has been taken. `late`: those after it that a catch-up has started on. */
export type ChannelLink = { cwd: string; last?: string; late?: string[] };
/** `seq`: the last row of the chat mirrored to the thread; none until the thread has had its history. */
/** `name`: the thread's name as Discord last had it. `last`: the newest Discord message the bridge handled there. */
export type Binding = { chat: string; channel: string; gone?: true; seq?: number; name?: string; last?: string };
export type State = { v: 3; done: string[]; commands?: string };

/** How many taken message ids state.json keeps. */
export const KEEP_DONE = 500;

const LINKS_DAMAGED = 'links.json is damaged. Fix or remove it, then restart.';
const LINKS_UNWRITTEN = 'links.json could not be written. Check the Reins folder, then restart.';

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** What `write` left beside the file because it could not take its place (the file was locked, and Reins closed before a later try worked). One cut short is not JSON. */
function unplaced(file: string): unknown {
  try {
    const old = fs.statSync(file, { throwIfNoEntry: false });
    if (old && old.mtimeMs > fs.statSync(`${file}.new`).mtimeMs) return undefined; // written since, by hand or by an older Reins
    return JSON.parse(fs.readFileSync(`${file}.new`, 'utf8'));
  } catch { return undefined; }
}

/** The file's JSON, or undefined when there is no file. Anything else that goes wrong throws `words`. */
function read(file: string, words: string): unknown {
  const newer = unplaced(file);
  if (newer !== undefined) return newer;
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(words);
  }
  try { return JSON.parse(text); } catch { throw new Error(words); }
}

/** Temp file then rename, so a crash leaves the old file whole. When only the rename fails, the temp file stays and the next start reads it. */
function write(file: string, value: unknown, words: string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.new`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, file);
  } catch { throw new Error(words); }
}

/** links.json in memory. One chat is in at most one thread; a thread holds at most one chat. Changes reach the disk on `save`. */
export class Links {
  private constructor(
    private readonly file: string,
    private readonly chans: Map<string, ChannelLink>,
    private readonly thrs: Map<string, Binding>,
  ) {}

  /** No file: empty. A damaged file or another `v` throws; it is never reset. */
  static load(folder: string): Links {
    const file = path.join(folder, 'links.json');
    const links = new Links(file, new Map(), new Map());
    const j = read(file, LINKS_DAMAGED);
    if (j === undefined) return links;
    const bad = () => new Error(LINKS_DAMAGED);
    if (!obj(j) || j.v !== 1 || !obj(j.channels) || !obj(j.threads)) throw bad();
    for (const [id, c] of Object.entries(j.channels)) {
      if (!obj(c) || typeof c.cwd !== 'string') throw bad();
      if (c.last !== undefined && !(typeof c.last === 'string' && /^\d{1,20}$/.test(c.last))) throw bad();
      if (c.late !== undefined && !(Array.isArray(c.late) && c.late.every((x) => typeof x === 'string' && /^\d{1,20}$/.test(x)))) throw bad();
      links.link(id, c.cwd);
      if (c.last !== undefined) links.setSeen(id, c.last as string);
      for (const m of (c.late ?? []) as string[]) links.addLate(id, m);
    }
    for (const [id, t] of Object.entries(j.threads)) {
      if (!obj(t) || typeof t.chat !== 'string' || typeof t.channel !== 'string') throw bad();
      if (t.gone !== undefined && t.gone !== true) throw bad();
      if (t.seq !== undefined && !(Number.isSafeInteger(t.seq) && (t.seq as number) >= 0)) throw bad();
      if (t.name !== undefined && typeof t.name !== 'string') throw bad();
      if (t.last !== undefined && !(typeof t.last === 'string' && /^\d{1,20}$/.test(t.last))) throw bad();
      if (!links.bind(id, t.chat, t.channel)) throw bad();
      if (t.name !== undefined) links.setName(id, t.name as string);
      if (t.last !== undefined) links.setLast(id, t.last as string);
      if (t.seq !== undefined) links.setSeq(id, t.seq as number);
      if (t.gone) links.setGone(id);
    }
    return links;
  }

  /** Throws when the file cannot be written. */
  save(): void {
    write(this.file, { v: 1, channels: Object.fromEntries(this.chans), threads: Object.fromEntries(this.thrs) }, LINKS_UNWRITTEN);
  }

  /** Links a channel to a folder, or changes its folder; bound threads keep their chats. */
  link(channel: string, cwd: string): void {
    this.chans.set(channel, { ...this.chans.get(channel), cwd });
  }

  /** Only ever forward. */
  setSeen(channel: string, message: string): void {
    const c = this.chans.get(channel);
    if (c && (c.last === undefined || BigInt(message) > BigInt(c.last))) {
      c.last = message;
      delete c.late;
    }
  }

  addLate(channel: string, message: string): void {
    const c = this.chans.get(channel);
    if (c && !c.late?.includes(message)) (c.late ??= []).push(message);
  }

  lateOf(channel: string): string[] {
    return this.chans.get(channel)?.late ?? [];
  }

  seenOf(channel: string): string | undefined {
    return this.chans.get(channel)?.last;
  }

  /** Drops the channel and its threads; returns the dropped thread ids. */
  unlink(channel: string): string[] {
    this.chans.delete(channel);
    const gone = [...this.thrs].filter(([, b]) => b.channel === channel).map(([t]) => t);
    for (const t of gone) this.thrs.delete(t);
    return gone;
  }

  /** False, and nothing changes, when the thread holds another chat or the chat is in another thread. */
  bind(thread: string, chat: string, channel: string): boolean {
    const held = this.thrs.get(thread);
    if (held) return held.chat === chat;
    if (this.threadOf(chat) !== undefined) return false;
    this.thrs.set(thread, { chat, channel });
    return true;
  }

  unbind(thread: string): void {
    this.thrs.delete(thread);
  }

  setSeq(thread: string, seq: number): void {
    const b = this.thrs.get(thread);
    if (b) b.seq = seq;
  }

  setName(thread: string, name: string): void {
    const b = this.thrs.get(thread);
    if (b) b.name = name;
  }

  /** Only ever forward. */
  setLast(thread: string, message: string): void {
    const b = this.thrs.get(thread);
    if (b && (b.last === undefined || BigInt(message) > BigInt(b.last))) b.last = message;
  }

  /** The thread's chat is no longer in Reins. The binding is kept. */
  setGone(thread: string): void {
    const b = this.thrs.get(thread);
    if (b) b.gone = true;
  }

  cwdOf(channel: string): string | undefined {
    return this.chans.get(channel)?.cwd;
  }

  bindingOf(thread: string): Readonly<Binding> | undefined {
    return this.thrs.get(thread);
  }

  threadOf(chat: string): string | undefined {
    for (const [t, b] of this.thrs) if (b.chat === chat) return t;
    return undefined;
  }

  channels(): Array<[string, Readonly<ChannelLink>]> {
    return [...this.chans];
  }

  threads(): Array<[string, Readonly<Binding>]> {
    return [...this.thrs];
  }
}

const stateWords = (folder: string, what: string) => `${path.basename(folder)}/state.json ${what}`;
const newest = (done: string[]) =>
  [...done].sort((a, b) => { const x = BigInt(a), y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; }).slice(-KEEP_DONE);

/** No file, or a W36 `v: 2` file: a fresh `v: 3` with nothing carried over (D11). A damaged file throws. `done` comes oldest first. */
export function loadState(folder: string): State {
  const words = stateWords(folder, 'is damaged. Fix or remove it, then restart.');
  const j = read(path.join(folder, 'state.json'), words);
  if (j === undefined || (obj(j) && j.v === 2)) return { v: 3, done: [] };
  if (!obj(j) || j.v !== 3 || !Array.isArray(j.done) || j.done.some((x) => typeof x !== 'string' || !/^\d{1,20}$/.test(x))) throw new Error(words);
  if (j.commands !== undefined && typeof j.commands !== 'string') throw new Error(words);
  return { v: 3, done: newest(j.done as string[]), ...(j.commands === undefined ? {} : { commands: j.commands }) };
}

/** Throws when the file cannot be written. */
export function saveState(folder: string, state: State): void {
  write(path.join(folder, 'state.json'), { ...state, done: newest(state.done) }, stateWords(folder, 'could not be written. Check the Reins folder, then restart.'));
}

/** True when config.json is a W36 one that named a thread: the bridge then asks for /project (D11). */
export function legacyConfig(config: unknown): boolean {
  return obj(config) && !!config.thread;
}
