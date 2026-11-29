// Shared by the W25 loop media tests: a wire that records each request it is given and plays a script, and bytes put in the media store.
import { Readable } from 'node:stream';
import type { Media } from '@reins/core';
import type { ModelRequest, Msg, WireEvent } from '../src/loop/types.js';
import { put } from '../src/media.js';
import type { Wire } from '../src/mods/types.js';
import type { Rig } from './loop-harness.js';

export const PNG = (n = 0) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 1, 2, 3]);
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n');
export const OGG = Buffer.from('OggS\0\u0002 sound');
export const ZIP = Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 1, 2]);

const USAGE = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
export const ok = (text = 'ok'): WireEvent[] => [{ type: 'text', text }, { type: 'usage', usage: USAGE }, { type: 'done' }];
export const call = (id: string, name: string, args: unknown = {}): WireEvent[] => [{ type: 'tool_call', id, name, args: JSON.stringify(args) }, { type: 'usage', usage: USAGE }, { type: 'done' }];

/** A wire that keeps a copy of every request and plays `steps` in order (an Error is thrown; once they are used up it says ok). */
export function scripted(...steps: Array<WireEvent[] | Error>): Wire & { reqs: ModelRequest[]; steps: Array<WireEvent[] | Error> } {
  const reqs: ModelRequest[] = [];
  return {
    reqs,
    steps,
    async *call(req) {
      reqs.push(structuredClone(req));
      const s = steps.shift() ?? ok();
      if (s instanceof Error) throw s;
      yield* s;
    },
  };
}

export const stash = (r: Rig, bytes: Buffer, name: string): Promise<Media> => put(r.host.home, Readable.from([bytes]), name, (t) => t);

/** The media blocks of a user message, as `[mime-or-text, ...]`: a quick look at what went out. */
export const shape = (m: Msg) => m.blocks.map((b) => (b.type === 'media' ? `media:${b.media.mime}${b.media.data ? ':data' : ''}` : b.type === 'text' ? b.text : b.type));
