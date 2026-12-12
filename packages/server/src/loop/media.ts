// Send time (spec W25 2.4): the history holds media REFS; a request is built from a copy where each ref is what the model can take. Pure but for
// the reads. What a model takes is `Accepts` (data); nothing here names a provider, a protocol or a model.
import type { Accepts, Media } from '@reins/core';
import { cutText, type ToolCtx } from './tools.js';
import type { Block, Msg, WireMedia } from './types.js';

/** What `forWire` needs from its host: the bytes of a sha, the redaction, a base64 cache by sha (kept by the session), and the shas to send as notes. */
export interface WireIO {
  read: (sha: string) => Promise<Uint8Array>;
  red: ToolCtx['redact'];
  redAll: ToolCtx['redactAll'];
  cache?: Map<string, string>;
  /** Shas the provider refused: a note, even when the model takes the mime. */
  noted?: Set<string>;
}

const sizeWords = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const NOT_IN_PROJECT = 'It is not in the project folder. If you need it, ask the user to save it there.';

/** The words of a note, by media kind: what it is called, and what the model cannot do with it. One table, so a new kind is one row. */
const WORDS: Record<Media['kind'], { noun: string; user: string; result: string }> = {
  image: {
    noun: 'an image',
    user: 'This model cannot see images here. Ask the user what it shows if you need it.',
    result: 'This model cannot see images in tool results here.',
  },
  audio: {
    noun: 'a sound',
    user: 'You cannot hear it. Ask the user what it says if you need it.',
    result: 'You cannot hear it.',
  },
  file: {
    noun: 'a file',
    user: `This model cannot read it here. ${NOT_IN_PROJECT}`,
    result: `This model cannot read it here. ${NOT_IN_PROJECT}`,
  },
};

type Where = 'user' | 'result';
const note = (m: Media, where: Where): string => {
  const head = `[The ${where === 'user' ? 'user attached' : 'tool returned'} ${WORDS[m.kind].noun}, ${m.name} (${m.mime}, ${sizeWords(m.size)})`;
  // A sound the user attached carries its media id, so a transcribe tool can take it. Core names no tool.
  if (m.kind === 'audio' && where === 'user') return `${head}, media id ${m.sha}. You cannot hear it. Ask the user what it says, or transcribe it by its media id if you have a tool for that.]`;
  return `${head}. ${WORDS[m.kind][where]}]`;
};

/** Every media in the messages, in a request: how many go out as data, so the engine can tell what a provider took. */
export async function forWire(messages: Msg[], accepts: Accepts, io: WireIO): Promise<{ msgs: Msg[]; sent: Set<string> }> {
  const sent = new Set<string>();
  const has = (b: Block) => b.type === 'media' || (b.type === 'tool_result' && !!b.media?.length);
  if (!messages.some((m) => m.role === 'user' && m.blocks.some(has))) return { msgs: messages, sent };

  const cache = io.cache ?? new Map<string, string>();
  const bytes = async (sha: string): Promise<Uint8Array | undefined> => {
    try {
      return await io.read(sha);
    } catch {
      return undefined;
    }
  };
  const take = (m: Media, where: Where) => !io.noted?.has(m.sha) && !!accepts[where]?.includes(m.mime);
  /** The media as data the wire can send, or undefined when its bytes are gone. */
  const withData = async (m: Media): Promise<WireMedia | undefined> => {
    let data = cache.get(m.sha);
    if (data === undefined) {
      const b = await bytes(m.sha);
      if (!b) return undefined;
      data = Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');
      cache.set(m.sha, data);
    }
    sent.add(m.sha);
    return { ...m, data };
  };
  /** The text a media becomes when the model cannot take it: a text file is its (redacted, cut) text; anything else a plain note. */
  const asText = async (m: Media, where: Where): Promise<string> => {
    if (m.mime === 'text/plain') {
      const b = await bytes(m.sha);
      if (b) return `File ${m.name}:\n${cutText(io.red, io.redAll, Buffer.from(b).toString('utf8'))}`;
    }
    return note(m, where);
  };

  const out: Msg[] = [];
  for (const msg of messages) {
    if (msg.role !== 'user' || !msg.blocks.some(has)) {
      out.push(msg);
      continue;
    }
    const blocks: Block[] = [];
    // A tool image the result cannot take but the user message can goes after the last result, headed by where it came from.
    const after: Block[] = [];
    for (const b of msg.blocks) {
      if (b.type === 'media') {
        const d = take(b.media, 'user') ? await withData(b.media) : undefined;
        blocks.push(d ? { type: 'media', media: d } : { type: 'text', text: await asText(b.media, 'user') });
      } else if (b.type === 'tool_result' && b.media?.length) {
        const inResult: WireMedia[] = [];
        let content = b.content;
        for (const m of b.media) {
          const d = take(m, 'result') ? await withData(m) : undefined;
          const moved = !d && take(m, 'user') ? await withData(m) : undefined;
          if (d) inResult.push(d);
          else if (moved) after.push({ type: 'text', text: `[image from the tool call ${b.id}]` }, { type: 'media', media: moved });
          else content = `${content}${content ? '\n\n' : ''}${await asText(m, 'result')}`;
        }
        const { media: _drop, ...rest } = b;
        blocks.push({ ...rest, content, ...(inResult.length ? { media: inResult } : {}) });
      } else blocks.push(b);
    }
    if (after.length) {
      let at = blocks.length;
      while (at > 0 && blocks[at - 1]!.type !== 'tool_result') at--;
      blocks.splice(at, 0, ...after);
    }
    out.push({ ...msg, blocks });
  }
  return { msgs: out, sent };
}
